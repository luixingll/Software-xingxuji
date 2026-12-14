import { isLocked, lockMask } from '../lib/privacy.js'
import { supabase, user } from '../lib/supabase.js'
import { activeArchiveId } from './local/activeArchive'
import { openArchiveDb } from './local/db'
import { entryTables } from './types'
import { recordColumns } from './cloud/columns.js'
import { atlasVisibility, buildAtlas } from '../components/atlas/catalog.js'

const tables = { ...entryTables, diary: 'diary_entry', wish: 'wishlist', log: 'wishlist_logs' }
const separate = {
  task: 'tasks',
  social: 'social_record',
  contact: 'contacts',
  essay: 'essay_record',
  diary: 'diary_entry',
  wish: 'wishlist',
  log: 'wishlist_logs',
}
// Keep protected text, tags, media and wish status out of the request.
const dateColumns: Record<string, string> = {
  diary: 'id,entry_date,created_at',
  wish: 'id,created_at',
  log: 'id,wish_id,created_at',
}
const columns = {
  ...recordColumns,
  contacts: 'id,name,category_id,tags,images,is_archived,created_at',
  essay_record: 'id,title,category_id,content,tags,images,record_date,is_archived,created_at',
  categories: 'id,name',
}
export const atlasOwner = () =>
  activeArchiveId.value ? 'local:' + activeArchiveId.value : 'cloud:' + user.value?.id

// The legacy per-entry feed flag does not control atlas visibility. Locked queries select dates only.
export async function readAtlas(signal: AbortSignal) {
  const owner = atlasOwner(),
    mask = lockMask.value,
    profile = activeArchiveId.value
  const rows = [],
    categories = []
  function check() {
    if (signal.aborted || atlasOwner() !== owner || mask !== lockMask.value) throw new Error('档案已切换')
  }
  if (profile) {
    const db = await openArchiveDb()
    categories.push(...(await db.select('select id,name from categories where profile_id=?', [profile])))
    // Walk the profile's UUIDs once, without re-sorting all tables for every page.
    for (const [kind, table] of Object.entries(tables)) {
      const datesOnly = isLocked(kind)
      let after = ''
      while (true) {
        check()
        const batch = await db.select(
          `select uuid,created_at,record_date,${datesOnly ? 'parent_uuid' : 'data,is_archived'} from ${table}
          where profile_id=? and deleted_at is null and uuid>?
          order by uuid limit 300`,
          [profile, after],
        )
        for (const r of batch)
          rows.push({
            ...(datesOnly ? { parent_id: r.parent_uuid } : JSON.parse(String(r.data))),
            kind,
            id: r.uuid,
            created_at: r.created_at,
            is_archived: !!r.is_archived,
            record_date: r.record_date,
          })
        if (batch.length < 300) break
        after = String(batch[batch.length - 1].uuid)
      }
    }
  } else {
    const account = user.value?.id
    if (!supabase || !account) throw new Error('未连接档案')
    await Promise.all(
      Object.entries({ entries: 'entries', categories: 'categories', ...separate }).map(async ([kind, table]) => {
        const select = isLocked(kind) ? dateColumns[kind] : columns[table]
        for (let offset = 0; ; offset += 300) {
          check()
          let query = supabase.from(table).select(select).eq('user_id', account)
          if (kind === 'essay') query = query.is('deleted_at', null)
          if (kind === 'entries')
            query = query.in(
              'kind',
              Object.keys(entryTables).filter((k) => !(k in separate)),
            )
          const { data, error } = await query
            .order('id')
            .range(offset, offset + 299)
            .abortSignal(signal)
          if (error) throw error
          if (kind === 'categories') categories.push(...data)
          else for (const r of data) rows.push(kind === 'entries' ? r : { ...r, kind })
          if (data.length < 300) break
        }
      }),
    )
  }
  check()
  return atlasVisibility(buildAtlas(rows, categories), isLocked)
}
