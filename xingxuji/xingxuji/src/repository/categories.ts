import { activeArchiveId, archiveChanged, assertArchive, notifyMutation, reloadLocalArchive, runLocalWrite } from './local/index'
import { openArchiveDb } from './local/db'
import { supabase, user } from '../lib/supabase.js'
import { categoryFor, categoryId, categoryKey, categoryModules, legacyCategories } from '../lib/categories.js'

export const categoryTables = {
  book:'book_record', movie:'movie_record', exercise:'sport_record', trip:'travel_record',
  social:'social_record', essay:'essay_record', wish:'wishlist', diary:'diary_entry', contact:'contacts',
}
type Module = keyof typeof categoryTables
export type Category = { id:string; module:Module; name:string; name_key:string; sort:number; is_system:number; created_at:number }

export function scopeForCategories() { return activeArchiveId.value || user.value?.id || '' }
const selectFields = 'id,module,name,name_key,sort,is_system,created_at'
const presetRows = (module:Module): Category[] => categoryModules[module].map((name,sort)=>({
  id:categoryId(module,name),module,name,name_key:categoryKey(name),sort,is_system:1,created_at:Date.now(),
}))
export const insertCategory = `INSERT INTO categories(profile_id,${selectFields}) VALUES(?,?,?,?,?,?,?,?)
  ON CONFLICT(profile_id,id) DO UPDATE SET name=excluded.name,name_key=excluded.name_key,sort=excluded.sort`
export const categoryValues = (profile:string,row:Category) => [profile,row.id,row.module,row.name,row.name_key,row.sort,row.is_system,row.created_at]
const checked = ({data,error}) => {
  if (error) throw new Error(error.message)
  return data
}

export async function readCategories(module:Module,scope:string):Promise<Category[]> {
  if (!scope || !Object.hasOwn(categoryTables,module)) return []
  if (!activeArchiveId.value && supabase) {
    const client = supabase
    checked(await client.rpc('initialize_category_defaults',{p_module:module}))
    return checked(await client.from('categories').select(selectFields).eq('user_id',scope).eq('module',module)
      .order('sort').order('id'))
  }
  return runLocalWrite(async () => {
    assertArchive(scope)
    const db = await openArchiveDb()
    const table = categoryTables[module]
    const flag = ['category_defaults',scope,module].join(':')
    const query = `SELECT ${selectFields} FROM categories WHERE profile_id=? AND module=? ORDER BY sort,id`
    await db.transaction(async tx => {
      const [initialized] = await tx.select('SELECT value FROM archive_meta WHERE key=?',[flag])
      if (initialized) return
      const current = await tx.select<Category>(query,[scope,module])
      const legacy = ['movie','social','wish','contact'].includes(module) ? await tx.select<{uuid:string;data:string}>(
        `SELECT uuid,data FROM ${table} WHERE profile_id=? AND json_type(data,'$.category_id') IS NULL`,[scope]) : []
      const all = new Map(current.map(row=>[row.id,row]))
      for (const row of presetRows(module)) if (!all.has(row.id)) all.set(row.id,row)
      const migrations = []
      for (const record of legacy) {
        const data = JSON.parse(record.data)
        const id = categoryFor(module,data)
        for (const name of legacyCategories(module,data)) {
          const key = categoryId(module,name)
          if (!all.has(key)) all.set(key,{id:key,module,name,name_key:categoryKey(name),sort:all.size,is_system:1,created_at:Date.now()})
        }
        if (id) migrations.push({id,uuid:record.uuid})
      }
      for (const row of all.values()) await tx.execute(insertCategory,categoryValues(scope,row))
      for (const row of migrations) await tx.execute(
        `UPDATE ${table} SET data=json_set(data,'$.category_id',?) WHERE profile_id=? AND uuid=?`,[row.id,scope,row.uuid])
      await tx.execute('INSERT INTO archive_meta(key,value) VALUES(?,?)',[flag,'1'])
    })
    return db.select<Category>(query,[scope,module])
  })
}

export async function writeCategories(scope:string,rows:Category[]) {
  if (!rows.length) return
  if (!activeArchiveId.value && supabase) {
    checked(await supabase.from('categories').upsert(rows.map(row=>({...row,user_id:scope})),{onConflict:'user_id,id'}))
    return
  }
  await runLocalWrite(async () => {
    assertArchive(scope)
    await (await openArchiveDb()).transaction(async tx => {
      for (const row of rows) await tx.execute(insertCategory,categoryValues(scope,row))
    })
  })
}

export async function deleteCategory(scope:string,category:Category) {
  if (!activeArchiveId.value && supabase) {
    checked(await supabase.from('categories').delete().eq('user_id',scope).eq('id',category.id).select('id').single())
  } else {
    await runLocalWrite(async () => {
      assertArchive(scope)
      await (await openArchiveDb()).transaction(async tx => {
        await tx.execute(`UPDATE ${categoryTables[category.module]} SET data=json_set(data,'$.category_id',NULL)
          WHERE profile_id=? AND json_extract(data,'$.category_id')=?`,[scope,category.id])
        await tx.execute('DELETE FROM categories WHERE profile_id=? AND id=?',[scope,category.id])
      })
      await reloadLocalArchive(scope)
    })
  }
  archiveChanged(categoryTables[category.module])
  notifyMutation()
}
