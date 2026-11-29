import { createClient } from 'npm:@supabase/supabase-js@2.99.2'
import { makeAdminArchive } from './admin-export.ts'

const server = createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  {auth:{persistSession:false,autoRefreshToken:false}})
const allowedOrigin = Deno.env.get('ADMIN_WEB_ORIGIN') ?? Deno.env.get('WEB_BACKUP_ORIGIN')
const cleanupSecret = Deno.env.get('ADMIN_CLEANUP_SECRET')
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const validity = /^\d{4}-\d{2}-\d{2}$/

class AdminError extends Error {
  constructor(readonly status: number,message: string) { super(message) }
}

function checked(result) {
  if (!result.error) return result.data
  if (result.error.code==='42501') throw new AdminError(403,'无权限访问。')
  console.error('admin database or storage operation failed',{code:result.error.code ?? result.error.status ?? 'unknown'})
  throw new AdminError(503,'操作暂时无法完成，请稍后重试。')
}

function actionResult(result) {
  const messages = {
    forbidden:[403,'无法对该账号执行此操作。'],missing:[404,'账号已不存在。'],
    export_required:[409,'请先生成有效的数据包。'],export_stale:[409,'导出后记录已有变化，请重新导出再清理。'],
    notice_recent:[409,'该用户在过去 24 小时内已收到同类提醒。'],
  }
  if (result?.error && Object.hasOwn(messages,result.error)) {
    const [status,message] = messages[result.error] as [number,string]
    throw new AdminError(status,message)
  }
  return result
}

async function userInput(request: Request) {
  if (Number(request.headers.get('content-length'))>4096) throw new AdminError(413,'请求过长。')
  const reader=request.body?.getReader()
  if (!reader) return {}
  const decoder=new TextDecoder()
  let size=0, text=''
  try {
    for (;;) {
      const chunk=await reader.read()
      if (chunk.done) break
      size+=chunk.value.length
      if(size>4096){await reader.cancel();throw new AdminError(413,'请求过长。')}
      text+=decoder.decode(chunk.value,{stream:true})
    }
    const body=JSON.parse(text+decoder.decode())
    if (!body || Array.isArray(body) || typeof body!=='object') throw Error('shape')
    return body
  } catch (error) {
    if (error instanceof AdminError) throw error
    throw new AdminError(400,'请求参数无效。')
  } finally { reader.releaseLock() }
}

function pageFrom(url: URL) {
  const page=Number(url.searchParams.get('page') ?? 1)
  if(!Number.isInteger(page)||page<1||page>100000) throw new AdminError(400,'页码无效。')
  return page
}

async function makeExport(actor: string, user: string, ip: string | null) {
  const source=checked(await server.rpc('admin_snapshot',{p_actor:actor,p_user:user}))
  if(!source) throw new AdminError(404,'账号已不存在。')
  let archive
  try { archive=await makeAdminArchive(server,user,source.tables) }
  catch(error) {
    throw new AdminError(409,error.message==='package too large'?'数据包超过 48 MB，未执行清理。':'有缩略图未能打包，请先检查照片同步。')
  }
  const id=crypto.randomUUID(), path=`${user}/${id}.zip`
  const bucket=server.storage.from('admin_exports')
  // Queue first so an interrupted request cannot leave a permanent orphan.
  const stagedExpiry=new Date(Date.now()+7*86400000).toISOString()
  checked(await server.from('admin_asset_jobs').insert({bucket_id:'admin_exports',path,target_user_id:user,bytes:archive.blob.size,available_at:stagedExpiry}))
  try {
    checked(await bucket.upload(path,await archive.blob.arrayBuffer(),{contentType:'application/zip',upsert:false}))
    return checked(await server.rpc('admin_register_export',{p_actor:actor,p_user:user,p_id:id,p_fingerprint:source.fingerprint,
      p_bytes:archive.blob.size,p_records:source.record_count,p_photos:archive.photoCount,p_ip:ip}))
  } catch(error) {
    await server.from('admin_asset_jobs').update({available_at:new Date().toISOString()}).eq('bucket_id','admin_exports').eq('path',path)
    throw error
  }
}

async function packageLink(row) {
  const seconds=Math.floor((Date.parse(row.expires_at)-Date.now())/1000)
  if (seconds<1) throw new AdminError(409,'数据包已到期，请重新导出。')
  const fileName=`xingxuji_export_${row.id}.zip`
  const signed=checked(await server.storage.from('admin_exports').createSignedUrl(row.path,seconds,{download:fileName}))
  return {id:row.id,file_name:fileName,bytes:row.bytes,record_count:row.record_count,photo_count:row.photo_count,
    expires_at:row.expires_at,created_at:row.created_at,download_url:signed.signedUrl}
}

async function cleanAssets(user?: string) {
  let query=server.from('admin_asset_jobs').select('bucket_id,path,target_user_id,attempts,bytes').lte('available_at',new Date().toISOString())
  if(user) query=query.eq('target_user_id',user).neq('bucket_id','admin_exports')
  const jobs=checked(await query.order('available_at').limit(120)) ?? []
  let completed=0, bytes=0, photos=0
  const buckets=new Map<string,typeof jobs>()
  for (const job of jobs) buckets.set(job.bucket_id,[...(buckets.get(job.bucket_id) ?? []),job])
  for (const [bucket,items] of buckets) {
    const paths=items.map(item=>item.path)
    const result=await server.storage.from(bucket).remove(paths)
    if (result.error) {
      for (const row of items) await server.from('admin_asset_jobs').update({attempts:row.attempts+1,
        available_at:new Date(Date.now()+Math.min(60,2**Math.min(row.attempts,6))*60_000).toISOString()})
        .eq('bucket_id',bucket).eq('path',row.path)
      continue
    }
    if(bucket==='admin_exports') checked(await server.from('admin_exports').delete().in('path',paths))
    checked(await server.from('admin_asset_jobs').delete().eq('bucket_id',bucket).in('path',paths))
    completed+=items.length
    bytes+=items.reduce((sum,item)=>sum+Number(item.bytes || 0),0)
    if(bucket!=='backups' && bucket!=='admin_exports') photos+=items.length
  }
  let pending=server.from('admin_asset_jobs').select('path',{count:'exact',head:true})
  pending=user ? pending.eq('target_user_id',user).neq('bucket_id','admin_exports') : pending.lte('available_at',new Date().toISOString())
  const status=await pending
  checked(status)
  return {completed,released_bytes:bytes,released_files:photos,pending:status.count ?? 0}
}

type Endpoint = 'list'|'detail'|'export'|'notify'|'purge'|'delete'|'audit'|'cleanup'
const methods = {list:'GET',detail:'GET',export:'POST',notify:'POST',purge:'POST',delete:'DELETE',audit:'GET',cleanup:'POST'}

export function serveAdmin(endpoint: Endpoint) {
  Deno.serve(async request=>{
    const origin=request.headers.get('origin')
    const cors=origin && origin===allowedOrigin ? {'Access-Control-Allow-Origin':origin,
      'Access-Control-Allow-Headers':'authorization, apikey, x-client-info, content-type, x-supabase-api-version',
      'Access-Control-Allow-Methods':methods[endpoint]+', OPTIONS', Vary:'Origin'} : {}
    const json=(data: unknown,status=200)=>Response.json(data,{status,headers:{...cors,'Cache-Control':'no-store'}})
    if(request.method==='OPTIONS') return origin===allowedOrigin ? new Response(null,{status:204,headers:cors}) : json({message:'无权限访问。'},403)
    let actor: string | null = null
    let target: string | null = null
    const ipValue=request.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? ''
    const ip=/^[0-9a-f:.]{3,60}$/i.test(ipValue) ? ipValue : null
    try {
      if(endpoint==='cleanup') {
        if(request.method!=='POST' || !cleanupSecret || request.headers.get('x-admin-cleanup')!==cleanupSecret)
          throw new AdminError(403,'无权限访问。')
        return json(await cleanAssets())
      }
      const token=request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
      const identity=token && await server.auth.getUser(token)
      if(!identity || identity.error || !identity.data.user) throw new AdminError(403,'无权限访问。')
      actor=identity.data.user.id
      const url=new URL(request.url), raw=url.searchParams.get('user_id')
      target=raw && uuid.test(raw) ? raw : null
      if(origin && origin!==allowedOrigin) throw new AdminError(403,'无权限访问。')
      checked(await server.rpc('admin_assert',{p_actor:actor}))
      if(request.method!==methods[endpoint]) throw new AdminError(405,'请求方式无效。')

      if(endpoint==='list' || endpoint==='audit') {
        const page=pageFrom(url)
        if(endpoint==='audit') {
          const result=await server.from('admin_audit_logs').select('*',{count:'exact'}).order('created_at',{ascending:false})
            .order('id').range((page-1)*20,page*20-1)
          return json({rows:checked(result),total:result.count ?? 0})
        }
        const start=url.searchParams.get('start'), end=url.searchParams.get('end'), status=url.searchParams.get('status') ?? ''
        const validDate=(value:string|null)=>!value || validity.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10)===value
        if(!validDate(start)||!validDate(end)||start && end && start>end || !['','active','unconfirmed','banned'].includes(status))
          throw new AdminError(400,'筛选条件无效。')
        return json(checked(await server.rpc('admin_list_users',{p_actor:actor,p_page:page,p_search:(url.searchParams.get('q') ?? '').trim().slice(0,120),
          p_start:start||null,p_end:end||null,p_status:status})))
      }
      if(!target) throw new AdminError(400,'请选择有效的目标账号。')
      const params={p_actor:actor,p_user:target,p_ip:ip}
      if(endpoint==='detail') {
        const detail=checked(await server.rpc('admin_user_detail',params))
        if(!detail) throw new AdminError(404,'账号已不存在。')
        return json(detail)
      }
      if(endpoint==='export') return json(await packageLink(await makeExport(actor,target,ip)))
      const body=await userInput(request)
      if(endpoint==='delete') {
        if(actor===target) throw new AdminError(403,'管理员不能删除自己。')
        if(body.confirmed!==true) throw new AdminError(400,'请先勾选永久删除确认。')
        const archive=await makeExport(actor,target,ip)
        const link=await packageLink(archive)
        const result=actionResult(checked(await server.rpc('admin_remove',{...params,p_mode:'delete_account',p_export:archive.id})))
        const cleanup=await cleanAssets(target).catch(()=>({pending:result.photo_count||1,released_files:0,released_bytes:0}))
        return json({...result,cleanup,package:link})
      }
      const id=body.export_id
      if(typeof id!=='string' || !uuid.test(id)) throw new AdminError(409,'请先生成有效的数据包。')
      if(endpoint==='purge') {
        if(body.confirmed!==true) throw new AdminError(400,'请先确认历史数据清理。')
        const scope=body.scope ?? 'older'
        if(scope!=='older' && scope!=='all') throw new AdminError(400,'清理范围无效。')
        if(scope==='all' && body.confirmation_text!=='清除全部历史记录') throw new AdminError(400,'请输入「清除全部历史记录」以确认。')
        const mode=scope==='all'?'purge_all':'purge_old'
        const result=actionResult(checked(await server.rpc('admin_remove',{...params,p_mode:mode,p_export:id})))
        return json({...result,cleanup:await cleanAssets(target).catch(()=>({pending:result.photo_count||1,released_files:0,released_bytes:0}))})
      }
      const archive=checked(await server.from('admin_exports').select('*').eq('target_user_id',target).eq('id',id).maybeSingle())
      if(!archive) throw new AdminError(409,'请先生成有效的数据包。')
      const link=await packageLink(archive)
      return json(actionResult(checked(await server.rpc('admin_notice',{...params,p_export:id,p_url:link.download_url}))))
    } catch(error) {
      const status=error instanceof AdminError ? error.status : 503
      if(status===403) await server.from('admin_audit_logs').insert({actor_id:actor,target_user_id:target,
        action:'access_denied',ip,after_data:{endpoint}}).then(({error})=>{if(error) console.error('admin audit insert failed')})
      else if(!(error instanceof AdminError)) console.error('admin operation failed',{endpoint})
      return json({message:error instanceof AdminError ? error.message : '操作暂时无法完成，请稍后重试。'},status)
    }
  })
}
