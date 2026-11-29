begin;

-- Extend V2 backups with photo metadata. Signed URLs are never stored.
create function public.restore_record_photo_references(
  p_list jsonb, p_owner uuid, p_record uuid, p_kind text, p_current jsonb
) returns jsonb
language sql stable security invoker set search_path = ''
as $$
  with incoming as (
    select case when jsonb_typeof(value) = 'string' then value #>> '{}' else value->>'url' end as url,
      value->>'path' as path, left(coalesce(value->>'caption', ''), 240) as caption, position
    from jsonb_array_elements(p_list) with ordinality i(value, position)
  ), available as (
    select i.*
    from incoming i
    where (i.path is null and i.url ~* '^https?://[^/[:space:]]+[^[:space:]]*$')
      or (public.record_photo_path_is_valid(i.path, p_owner, p_record)
        and exists (select 1 from storage.objects o where o.owner_id = p_owner::text and o.name = i.path
          and o.bucket_id = case p_kind when 'movie' then 'movie-images' else 'travel-images' end)
        and not exists (select 1 from public.record_photo_cleanup q where q.user_id = p_owner and q.path = i.path
          and q.bucket_id = case p_kind when 'movie' then 'movie-images' else 'travel-images' end))
  ), candidates as (
    select case when a.url ~* '^https?://[^/[:space:]]+[^[:space:]]*$' then a.url else '' end as url,
      a.path, a.caption, a.position
    from available a
    union all
    select p->>'url', p->>'path', p->>'caption', -position
    from jsonb_array_elements(coalesce(p_current, '[]')) with ordinality current_photo(p, position)
    where p->>'path' is not null
      and exists (select 1 from incoming i where i.path is not null
        and not exists (select 1 from available a where a.path = i.path))
      and not exists (select 1 from available a where a.path = p->>'path')
  ), unique_photos as (
    select distinct on (coalesce(path, url)) url, path, caption, position
    from candidates order by coalesce(path, url), position
  )
  select coalesce(jsonb_agg(jsonb_build_object('url', url, 'path', path, 'caption', caption) order by position), '[]')
  from (
    select * from unique_photos order by position
    limit greatest(case p_kind when 'movie' then 9 else 12 end, coalesce(jsonb_array_length(p_current), 0))
  ) kept;
$$;
revoke execute on function public.restore_record_photo_references(jsonb,uuid,uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.restore_record_photo_references(jsonb,uuid,uuid,text,jsonb) to authenticated;
create or replace function public.export_records_backup()
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  with parts as (
    select public.record_backup_module(kind) as module, jsonb_agg(
      jsonb_build_object(
        'id', id, 'kind', kind, 'title', title, 'record_date', record_date, 'end_date', end_date,
        'duration_sec', duration_sec, 'planned_sec', planned_sec, 'mode', mode,
        'is_completed', is_completed, 'end_reason', end_reason, 'is_archived', is_archived,
        'archived_at', archived_at, 'status', status, 'notes', notes, 'tags', tags,
        'parent_id', parent_id, 'created_at', created_at, 'updated_at', updated_at, 'payload', payload
      ) || case when kind in ('habit', 'checkin') then
        jsonb_build_object('check_window_start', check_window_start, 'check_window_end', check_window_end)
        || case when kind = 'checkin' then jsonb_build_object('check_time', check_time, 'is_on_time', is_on_time)
          else '{}'::jsonb end
        else '{}'::jsonb end
      || case when kind in ('movie', 'trip') then jsonb_build_object('images', images) else '{}'::jsonb end
      || case when kind = 'movie' then jsonb_build_object('poster_url', poster_url) else '{}'::jsonb end
      order by record_date, created_at, id
    ) as records
    from public.entries
    where user_id = (select auth.uid())
    group by kind
  )
  select jsonb_build_object(
    'version', 2, 'exportedAt', statement_timestamp(),
    'modules', jsonb_build_object(
      'study_record', '[]'::jsonb, 'task', '[]'::jsonb, 'habit', '[]'::jsonb,
      'habit_checkins', '[]'::jsonb, 'countdown', '[]'::jsonb, 'book', '[]'::jsonb,
      'sport', '[]'::jsonb, 'movie', '[]'::jsonb, 'travel', '[]'::jsonb
    ) || coalesce((select jsonb_object_agg(module, records) from parts), '{}'::jsonb)
  );
$$;

create or replace function public.import_records_backup(p_backup jsonb)
returns integer
language plpgsql security invoker
set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  version jsonb := p_backup->'version';
  staged jsonb;
  entry jsonb;
  incoming public.entries%rowtype;
  original_id uuid;
  destination public.entries%rowtype;
  matched_by_id boolean;
  habit_ids jsonb := '{}';
  archived_time timestamptz;
  created_time text;
  legacy_minutes jsonb;
  changed integer;
  imported integer := 0;
  has_habit_window boolean;
  has_checkin_details boolean;
  backup_images jsonb;
  includes_poster boolean;
  wall_time_pattern constant text := '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9](\.[0-9]{1,6})?)?$';
  date_pattern constant text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}$';
  time_pattern constant text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$';
begin
  if owner_id is null then
    raise exception '请先登录';
  end if;
  if jsonb_typeof(p_backup) is distinct from 'object'
    or version is null or version not in ('1'::jsonb, '2'::jsonb) then
    raise exception '此文件不是支持的星序集备份版本';
  end if;

  if version = '1'::jsonb then
    staged := p_backup->'entries';
    if jsonb_typeof(staged) is distinct from 'array' then
      raise exception '旧版备份缺少记录列表';
    end if;
  else
    if jsonb_typeof(p_backup->'modules') is distinct from 'object' then
      raise exception '备份缺少模块';
    end if;
    if (select count(*) from jsonb_object_keys(p_backup->'modules')) <> 9
      or exists (
        select 1 from jsonb_each(p_backup->'modules') as part(name, records)
        where name not in ('study_record', 'task', 'habit', 'habit_checkins', 'countdown', 'book', 'sport', 'movie', 'travel')
          or jsonb_typeof(records) is distinct from 'array'
      ) then
      raise exception '备份缺少模块或存在无法识别的模块';
    end if;
    if exists (
      select 1 from jsonb_each(p_backup->'modules') as part(name, records)
      cross join lateral jsonb_array_elements(records) as row_data(value)
      where public.record_backup_module(value->>'kind') is distinct from name
    ) then
      raise exception '备份记录与模块不匹配';
    end if;
    select coalesce(jsonb_agg(value), '[]'::jsonb) into staged
    from jsonb_each(p_backup->'modules') as part(name, records)
    cross join lateral jsonb_array_elements(records) as row_data(value);
  end if;

  if (select count(*) - count(distinct lower(value->>'id')) from jsonb_array_elements(staged)) <> 0 then
    raise exception '备份内有重复或缺失的记录标识';
  end if;

  -- A second import for this account waits and observes the first one's restored rows.
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 25004));
  for entry in
    select value from jsonb_array_elements(staged)
    order by (value->>'kind' = 'checkin'), value->>'id'
  loop
    created_time := coalesce(entry->>'created_at',
      case when version = '1'::jsonb then entry->>'create_at' end);
    if jsonb_typeof(entry) is distinct from 'object'
      or public.record_backup_module(entry->>'kind') is null
      or jsonb_typeof(entry->'title') is distinct from 'string'
      or length(btrim(entry->>'title')) not between 1 and 300
      or coalesce(created_time, '') !~ time_pattern
      or coalesce(entry->>'updated_at', '') !~ time_pattern
      or (entry->>'end_date' is not null and entry->>'end_date' !~ date_pattern)
      or (entry->>'archived_at' is not null and entry->>'archived_at' !~ time_pattern)
      or (entry->>'payload' is not null and jsonb_typeof(entry->'payload') <> 'object')
      or (entry->>'notes' is not null and jsonb_typeof(entry->'notes') <> 'string')
      or (entry->>'status' is not null and jsonb_typeof(entry->'status') <> 'string')
      or (entry->>'tags' is not null and jsonb_typeof(entry->'tags') <> 'array') then
      raise exception '备份记录缺少有效的模块、名称、日期或时间';
    end if;
    if exists (
      select 1 from jsonb_array_elements(coalesce(nullif(entry->'tags', 'null'::jsonb), '[]'::jsonb)) tag
      where jsonb_typeof(tag) is distinct from 'string'
    ) then
      raise exception '备份记录的标签必须为文字';
    end if;

    original_id := (entry->>'id')::uuid;
    incoming.id := original_id;
    incoming.kind := entry->>'kind';
    incoming.title := btrim(entry->>'title');
    incoming.end_date := (entry->>'end_date')::date;
    incoming.created_at := created_time::timestamptz;
    incoming.updated_at := (entry->>'updated_at')::timestamptz;
    incoming.status := entry->>'status';
    incoming.notes := coalesce(entry->>'notes', '');
    incoming.payload := coalesce(nullif(entry->'payload', 'null'::jsonb), '{}'::jsonb);
    incoming.tags := array(select jsonb_array_elements_text(coalesce(nullif(entry->'tags', 'null'::jsonb), '[]'::jsonb)));
    archived_time := (entry->>'archived_at')::timestamptz;
    has_habit_window := incoming.kind = 'habit' and (entry ?| array['check_window_start', 'check_window_end']);
    has_checkin_details := incoming.kind = 'checkin' and (
      entry ?| array['check_window_start', 'check_window_end', 'check_time', 'is_on_time']
      or coalesce(incoming.status in ('on_time', 'late'), false)
    );
    incoming.check_window_start := null;
    incoming.check_window_end := null;
    incoming.check_time := null;
    incoming.is_on_time := null;
    if has_habit_window or has_checkin_details then
      if ((entry->>'check_window_start' is null) <> (entry->>'check_window_end' is null))
        or (entry->>'check_window_start' is not null and entry->>'check_window_start' !~ wall_time_pattern)
        or (entry->>'check_window_end' is not null and entry->>'check_window_end' !~ wall_time_pattern) then
        raise exception '备份记录的习惯打卡时间段无效';
      end if;
      incoming.check_window_start := (entry->>'check_window_start')::time;
      incoming.check_window_end := (entry->>'check_window_end')::time;
      if incoming.check_window_start > incoming.check_window_end then
        raise exception '备份记录的习惯打卡时间段无效';
      end if;
    end if;
    if has_checkin_details then
      if (entry->>'check_time' is not null and entry->>'check_time' !~ time_pattern)
        or (entry->>'is_on_time' is not null and jsonb_typeof(entry->'is_on_time') <> 'boolean') then
        raise exception '备份记录的打卡时间或准时状态无效';
      end if;
      incoming.check_time := (entry->>'check_time')::timestamptz;
      incoming.is_on_time := (entry->>'is_on_time')::boolean;
      if (incoming.check_window_start is null and (incoming.is_on_time is not null or incoming.status is not null))
        or (incoming.check_window_start is not null and (incoming.check_time is null or incoming.is_on_time is null
          or incoming.status is distinct from case when incoming.is_on_time then 'on_time' else 'late' end)) then
        raise exception '备份记录的打卡时间或准时状态无效';
      end if;
    elsif incoming.kind = 'checkin' then
      incoming.check_time := incoming.created_at;
      incoming.status := null;
    end if;

    if version = '1'::jsonb then
      legacy_minutes := coalesce(nullif(entry->'duration', 'null'::jsonb),
        nullif(entry->'duration_min', 'null'::jsonb), '0'::jsonb);
      if jsonb_typeof(legacy_minutes) <> 'number'
        or (incoming.kind <> 'focus' and coalesce(entry->>'entry_date', '') !~ date_pattern) then
        raise exception '旧版备份的日期或分钟数无效';
      end if;
      if legacy_minutes::numeric < 0 then
        raise exception '旧版备份的分钟数不能为负数';
      end if;
      if incoming.kind = 'focus' then
        incoming.record_date := (incoming.created_at at time zone 'Asia/Shanghai')::date;
      else
        incoming.record_date := (entry->>'entry_date')::date;
      end if;
      incoming.duration_sec := round(legacy_minutes::numeric * 60)::int;
      incoming.planned_sec := 0;
      incoming.mode := 'countdown';
      incoming.is_completed := incoming.kind = 'focus';
      incoming.end_reason := case when incoming.kind = 'focus' then 'auto' else 'manual' end;
      incoming.is_archived := archived_time is not null;
    else
      if coalesce(entry->>'record_date', '') !~ date_pattern
        or jsonb_typeof(entry->'duration_sec') is distinct from 'number'
        or jsonb_typeof(entry->'planned_sec') is distinct from 'number'
        or jsonb_typeof(entry->'is_completed') is distinct from 'boolean'
        or jsonb_typeof(entry->'is_archived') is distinct from 'boolean'
        or coalesce(entry->>'mode', '') not in ('countdown', 'countup')
        or coalesce(entry->>'end_reason', '') not in ('auto', 'manual', 'abandoned')
        or (entry->>'duration_sec')::numeric <> trunc((entry->>'duration_sec')::numeric)
        or (entry->>'planned_sec')::numeric <> trunc((entry->>'planned_sec')::numeric) then
        raise exception '备份记录的日期、秒数、计时方式或归档状态无效';
      end if;
      incoming.record_date := (entry->>'record_date')::date;
      incoming.duration_sec := ((entry->>'duration_sec')::numeric)::int;
      incoming.planned_sec := ((entry->>'planned_sec')::numeric)::int;
      incoming.mode := entry->>'mode';
      incoming.is_completed := (entry->>'is_completed')::boolean;
      incoming.end_reason := entry->>'end_reason';
      incoming.is_archived := (entry->>'is_archived')::boolean;
    end if;

    if incoming.duration_sec < 0 or incoming.planned_sec < 0
      or (not incoming.is_archived and archived_time is not null)
      or (incoming.kind = 'checkin') <> (entry->>'parent_id' is not null)
      or (incoming.kind = 'countdown' and incoming.end_date is null)
      or (incoming.kind = 'task' and coalesce(incoming.status, '') not in ('pending', 'completed'))
      or (incoming.kind = 'book' and coalesce(incoming.status, '') not in ('reading', 'finished', 'paused')) then
      raise exception '备份记录的模块字段或归档状态无效';
    end if;
    incoming.archived_at := case when incoming.is_archived then coalesce(archived_time, incoming.updated_at) end;
    incoming.parent_id := coalesce(habit_ids->>(entry->>'parent_id'), entry->>'parent_id')::uuid;
    if incoming.kind = 'checkin' and not exists (
      select 1 from public.entries parent
      where parent.user_id = owner_id and parent.kind = 'habit' and parent.id = incoming.parent_id
    ) then
      raise exception '备份内的打卡缺少同账户习惯';
    end if;

    select * into destination from public.entries
    where user_id = owner_id and id = original_id;
    matched_by_id := found;
    if matched_by_id and destination.kind <> incoming.kind then
      raise exception '记录标识与现有模块冲突';
    end if;
    if not matched_by_id then
      select candidate.* into destination
      from public.entries candidate
      where candidate.user_id = owner_id and candidate.kind = incoming.kind
        and candidate.record_date = incoming.record_date
        and case incoming.kind
          when 'checkin' then candidate.parent_id = incoming.parent_id
          when 'focus' then lower(btrim(candidate.title)) = lower(incoming.title)
            and candidate.created_at = incoming.created_at and candidate.mode = incoming.mode
          when 'exercise' then lower(btrim(candidate.title)) = lower(incoming.title)
            and candidate.created_at = incoming.created_at
          when 'book' then lower(btrim(candidate.title)) = lower(incoming.title)
            and lower(btrim(coalesce(candidate.payload->>'author', ''))) = lower(btrim(coalesce(incoming.payload->>'author', '')))
          when 'movie' then lower(btrim(candidate.title)) = lower(incoming.title)
            and candidate.created_at = incoming.created_at
            and lower(btrim(coalesce(candidate.payload->>'director', ''))) = lower(btrim(coalesce(incoming.payload->>'director', '')))
          when 'trip' then lower(btrim(candidate.title)) = lower(incoming.title)
            and candidate.end_date is not distinct from incoming.end_date
          when 'task' then lower(btrim(candidate.title)) = lower(incoming.title)
            and candidate.end_date is not distinct from incoming.end_date
          when 'countdown' then lower(btrim(candidate.title)) = lower(incoming.title)
            and candidate.end_date is not distinct from incoming.end_date
          else lower(btrim(candidate.title)) = lower(incoming.title)
        end
      order by candidate.id limit 1;
    end if;
    incoming.images := coalesce(destination.images, '[]'::jsonb);
    incoming.poster_url := destination.poster_url;
    if incoming.kind in ('movie', 'trip') then
      backup_images := entry->'images';
      if backup_images is null and incoming.images = '[]'::jsonb
        and jsonb_typeof(incoming.payload->'images') = 'array' then
        backup_images := incoming.payload->'images';
      end if;
      if backup_images is not null then
        if jsonb_typeof(backup_images) <> 'array' then raise exception '备份的照片列表格式无效'; end if;
        incoming.images := public.restore_record_photo_references(
          backup_images, owner_id, coalesce(destination.id, incoming.id), incoming.kind, destination.images);
      end if;
      incoming.payload := incoming.payload - 'images';
    end if;
    if incoming.kind = 'movie' then
      includes_poster := entry ? 'poster_url' or incoming.payload ?| array['poster_url', 'poster'];
      if includes_poster then
        incoming.poster_url := case when entry ? 'poster_url' then entry->>'poster_url'
          else coalesce(incoming.payload->>'poster_url', incoming.payload->>'poster') end;
        if incoming.poster_url is not null and incoming.poster_url !~* '^https?://[^/[:space:]]+[^[:space:]]*$' then
          incoming.poster_url := null;
        end if;
      end if;
      incoming.payload := incoming.payload - 'poster_url' - 'poster';
    end if;

    if destination.id is null then
      insert into public.entries (
        user_id, id, kind, title, record_date, end_date, duration_sec, planned_sec, mode,
        is_completed, end_reason, is_archived, archived_at, status, notes, tags, parent_id,
        created_at, updated_at, payload, check_window_start, check_window_end, check_time, is_on_time, images, poster_url
      ) values (
        owner_id, incoming.id, incoming.kind, incoming.title, incoming.record_date,
        incoming.end_date, incoming.duration_sec, incoming.planned_sec, incoming.mode,
        incoming.is_completed, incoming.end_reason, incoming.is_archived, incoming.archived_at,
        incoming.status, incoming.notes, incoming.tags, incoming.parent_id,
        incoming.created_at, incoming.updated_at, incoming.payload,
        incoming.check_window_start, incoming.check_window_end, incoming.check_time, incoming.is_on_time,
        incoming.images, incoming.poster_url
      ) on conflict do nothing;
      get diagnostics changed = row_count;
      imported := imported + changed;
      if incoming.kind = 'habit' then
        habit_ids := habit_ids || jsonb_build_object(original_id::text, original_id);
      end if;
      continue;
    end if;

    if incoming.kind = 'habit' then
      habit_ids := habit_ids || jsonb_build_object(original_id::text, destination.id);
    end if;
    if matched_by_id and incoming.kind = 'checkin' and exists (
      select 1 from public.entries other
      where other.user_id = owner_id and other.id <> destination.id
        and other.parent_id = incoming.parent_id and other.record_date = incoming.record_date
    ) then
      continue;
    end if;
    -- A newer pre-window backup can update a note/name without clearing fields it did not carry.
    if incoming.kind = 'habit' then
      incoming.payload := jsonb_strip_nulls(jsonb_build_object(
        'icon', destination.payload->'icon', 'reminder_enabled', destination.payload->'reminder_enabled'
      )) || incoming.payload;
    end if;
    update public.entries
    set title = incoming.title, record_date = incoming.record_date, end_date = incoming.end_date,
      duration_sec = incoming.duration_sec, planned_sec = incoming.planned_sec, mode = incoming.mode,
      is_completed = incoming.is_completed, end_reason = incoming.end_reason,
      is_archived = incoming.is_archived, archived_at = incoming.archived_at,
      status = case when incoming.kind = 'checkin' and not has_checkin_details then destination.status else incoming.status end,
      notes = incoming.notes, tags = incoming.tags, parent_id = incoming.parent_id,
      created_at = incoming.created_at, updated_at = incoming.updated_at, payload = incoming.payload,
      check_window_start = case when has_habit_window or has_checkin_details then incoming.check_window_start else destination.check_window_start end,
      check_window_end = case when has_habit_window or has_checkin_details then incoming.check_window_end else destination.check_window_end end,
      check_time = case when has_checkin_details then incoming.check_time else destination.check_time end,
      is_on_time = case when has_checkin_details then incoming.is_on_time else destination.is_on_time end,
      images = incoming.images, poster_url = incoming.poster_url
    where user_id = owner_id and id = destination.id and updated_at < incoming.updated_at;
    get diagnostics changed = row_count;
    imported := imported + changed;
  end loop;
  return imported;
end;
$$;

commit;
