import { supabase } from '../../lib/supabase.js'

export async function webBackupNotice() {
  const { data, error } = await supabase.from('web_backup_notices').select('day').eq('dismissed',false)
    .order('day',{ascending:false}).limit(1).maybeSingle()
  if (error) throw error
  return data
}

export async function dismissWebBackupNotice(day) {
  const { error } = await supabase.from('web_backup_notices').update({dismissed:true}).eq('day',day)
  if (error) throw error
}
