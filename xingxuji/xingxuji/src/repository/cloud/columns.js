export const recordColumns = {
  entries: 'id,category_id,user_id,kind,title,record_date,end_date,duration_sec,mode,planned_sec,is_completed,end_reason,is_archived,created_record_date,status,notes,tags,parent_id,archived_at,created_at,updated_at,payload,check_window_start,check_window_end,check_time,is_on_time,images,poster_url,task_id,type,repeat_type',
  profiles: 'id,nickname,avatar_url,bio,motto,birthday,birthday_calendar,location,theme,duration_mode,created_at,updated_at',
  tasks: 'id,user_id,title,subject,plan_date,calendar_date,status,is_completed,priority,note,linked_study_id,completed_at,is_archived,created_at,updated_at,remind_time',
  social_record: 'id,category_id,user_id,title,type,custom_type,people,contact_ids,record_date,calendar_date,location,cost,feeling,content,images,tags,is_archived,created_at,updated_at',
  contacts: 'id,category_id,user_id,name,nickname,relation,birthday,birthday_calendar,birthday_event_id,birthday_sync,phone,address,images,note,tags,is_archived,created_at,updated_at',
  diary_entry: 'id,category_id,user_id,entry_date,calendar_date,title,content,mood,weather,images,tags,is_private,is_archived,word_count,created_at,updated_at',
  wishlist: 'id,category_id,user_id,title,category,description,time_type,target_month,target_calendar,cover_url,cover_path,cover_file_id,priority,status,fulfilled_at,fulfilled_note,is_archived,created_at,updated_at',
  wishlist_logs: 'id,user_id,wish_id,content,image_urls,kind,created_at,updated_at',
}
