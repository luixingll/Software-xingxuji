import { supabase, user } from '../lib/supabase.js'
import { privacy } from '../lib/privacy.js'
import { activeArchiveId } from './local/activeArchive.ts'

// Only request presence. Neither titles nor record identifiers go into the home feed or its cache.
export async function privacyActivity(day) {
  const { diaryFeed, wishFeed } = privacy.value
  if (!diaryFeed && !wishFeed) return []
  const profile = activeArchiveId.value
  if (profile) {
    const { openArchiveDb } = await import('./local/db')
    const db = await openArchiveDb()
    const present = (table, date) => db.select(
      'SELECT 1 FROM ' + table + ' WHERE profile_id=? AND deleted_at IS NULL AND is_archived=0 AND ' + date + '=? LIMIT 1',
      [profile, day])
    const [diary, wish] = await Promise.all([
      diaryFeed && present('diary_entry', 'record_date'),
      wishFeed && present('wishlist', "date(created_at,'+8 hours')"),
    ])
    return [diary?.length && 'diary', wish?.length && 'wish'].filter(Boolean)
  }
  if (!supabase || !user.value) return []
  const count = table => supabase.from(table).select('id',{ count:'exact', head:true })
    .eq('user_id',user.value.id).eq('is_archived',false)
  const start = day + 'T00:00:00+08:00'
  const end = new Date(Date.parse(start) + 86400000).toISOString()
  const [diary, wish] = await Promise.all([
    diaryFeed && count('diary_entry').eq('entry_date',day),
    wishFeed && count('wishlist').gte('created_at',start).lt('created_at',end),
  ])
  return [diary?.count && 'diary', wish?.count && 'wish'].filter(Boolean)
}
