begin;

-- Existing date columns remain the indexed Gregorian dates for their entities.
create function public.solar_calendar_fields(p_date date, p_repeat text default 'once')
returns jsonb language sql immutable strict set search_path = '' as $$
  select jsonb_build_object('date_type','solar','solar_date',to_char(p_date,'YYYY-MM-DD'),
    'lunar_year',null,'lunar_month',null,'lunar_day',null,'lunar_is_leap',0,'repeat_type',p_repeat);
$$;

alter table public.profiles add column birthday_calendar jsonb;
alter table public.tasks add column calendar_date jsonb,
  add column is_completed boolean generated always as (status = 'done') stored;
alter table public.tasks drop constraint tasks_status_check,
  add constraint tasks_status_check check (status in ('pending','done','abandoned'));
alter table public.social_record add column calendar_date jsonb;
alter table public.diary_entry add column calendar_date jsonb;
alter table public.wishlist add column target_calendar jsonb;
alter table public.entries drop constraint entries_important_day_type,
  add constraint entries_important_day_type check (type='other' or
    (kind='countdown' and type in ('exam','anniversary','birthday','friend_birthday','festival')));

alter table public.profiles disable trigger profiles_prepare;
alter table public.tasks disable trigger tasks_prepare;
alter table public.social_record disable trigger social_prepare;
alter table public.diary_entry disable trigger diary_prepare;
alter table public.entries disable trigger entries_touch_timestamp;

update public.profiles set birthday_calendar=public.solar_calendar_fields(birthday,'yearly') where birthday is not null;
update public.tasks set calendar_date=public.solar_calendar_fields(plan_date);
update public.social_record set calendar_date=public.solar_calendar_fields(record_date);
update public.diary_entry set calendar_date=public.solar_calendar_fields(entry_date);
update public.wishlist set target_calendar=public.solar_calendar_fields((target_month||'-01')::date) where target_month is not null;

update public.entries
set payload = payload || jsonb_build_object('calendar_date',
  public.solar_calendar_fields(case when kind='countdown' then end_date else record_date end,
    case when repeat_type='yearly' then 'yearly' else 'once' end)),
  updated_at=updated_at
where kind in ('countdown','book','movie','exercise','trip') and not (payload ? 'calendar_date');
update public.entries
set payload = payload || jsonb_build_object('end_calendar_date',public.solar_calendar_fields(end_date)),
  updated_at=updated_at
where kind in ('book','trip') and end_date is not null and not (payload ? 'end_calendar_date');

alter table public.profiles enable trigger profiles_prepare;
alter table public.tasks enable trigger tasks_prepare;
alter table public.social_record enable trigger social_prepare;
alter table public.diary_entry enable trigger diary_prepare;
alter table public.entries enable trigger entries_touch_timestamp;

create or replace function public.task_calendar_marks(p_from date, p_to date) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(m) order by date),'[]') from (
    select plan_date as date,count(*) as total,count(*) filter(where status='pending') as pending,
      count(*) filter(where is_completed) as done
    from public.tasks where user_id=(select auth.uid()) and not is_archived and plan_date between p_from and p_to
    group by plan_date
  ) m;
$$;

create function public.calendar_task_summary(p_day date) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('total',count(*),'done',count(*) filter(where is_completed),'focus',(
    select coalesce(sum(duration_sec),0) from public.entries
    where user_id=(select auth.uid()) and not is_archived and kind='focus' and record_date=p_day))
  from public.tasks where user_id=(select auth.uid()) and not is_archived and plan_date=p_day;
$$;

create function public.calendar_day_records(p_day date,p_page integer default 1) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with records as (
    select id,created_at,kind,to_jsonb(e)-'user_id'-'parent_kind'-'search_text' item
    from public.entries e where user_id=(select auth.uid()) and not is_archived and record_date=p_day
      and kind in ('checkin','book','exercise','movie','trip')
    union all
    select id,created_at,'social',to_jsonb(s)-'user_id'||jsonb_build_object('kind','social')
    from public.social_record s where user_id=(select auth.uid()) and not is_archived and record_date=p_day
  ), page as (
    select * from records order by (kind<>'checkin'),created_at,id
    limit 30 offset (greatest(coalesce(p_page,1),1)::bigint-1)*30
  )
  select jsonb_build_object('total',(select count(*) from records),'rows',
    coalesce((select jsonb_agg(item order by (kind<>'checkin'),created_at,id) from page),'[]'));
$$;

grant update(birthday_calendar) on public.profiles to authenticated;
revoke execute on function public.calendar_task_summary(date),public.calendar_day_records(date,integer) from public,anon;
grant execute on function public.calendar_task_summary(date),public.calendar_day_records(date,integer) to authenticated;

create or replace function public.task_page(p_group text, p_date date, p_page integer default 1) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with matching as (
    select * from public.tasks t where t.user_id = (select auth.uid()) and case p_group
      when 'day' then not t.is_archived and t.plan_date = p_date
      when 'today' then not t.is_archived and t.status = 'pending' and t.plan_date = p_date
      when 'overdue' then not t.is_archived and t.status = 'pending' and t.plan_date < p_date
      when 'future' then not t.is_archived and t.status = 'pending' and t.plan_date > p_date
      when 'archived' then t.is_archived
      else false end
  ), page_rows as (
    select m.* from matching m
    order by m.plan_date, (m.status = 'done'), case when p_group = 'day' then 0 else case m.priority when 'high' then 0 when 'normal' then 1 else 2 end end, m.created_at, m.id
    limit 30 offset ((greatest(coalesce(p_page, 1), 1)::bigint - 1) * 30)
  )
  select jsonb_build_object('total', (select count(*) from matching), 'rows', coalesce((
    select jsonb_agg(to_jsonb(t) - 'user_id' || jsonb_build_object('focus_sec', (
      select coalesce(sum(e.duration_sec), 0) from public.entries e
      where e.user_id = t.user_id and e.task_id = t.id and e.kind = 'focus' and not e.is_archived
    )) order by t.plan_date, (t.status = 'done'), case when p_group = 'day' then 0 else case t.priority when 'high' then 0 when 'normal' then 1 else 2 end end, t.created_at, t.id)
    from page_rows t
  ), '[]'));
$$;

create or replace function public.task_backup_row(t public.tasks) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select (to_jsonb(t) - 'user_id') || jsonb_build_object(
    'kind', 'task', 'record_date', t.plan_date, 'end_date', null, 'duration_sec', 0,
    'planned_sec', 0, 'mode', 'countdown', 'is_completed', false, 'end_reason', 'manual',
    'archived_at', null, 'status', case t.status when 'done' then 'completed' else t.status end,
    'notes', coalesce(t.note, ''), 'tags', case when coalesce(t.subject, '') = '' then '[]'::jsonb else jsonb_build_array(t.subject) end,
    'parent_id', null, 'payload', '{}'::jsonb
  );
$$;

create or replace function public.import_without_important_day_fields(p_backup jsonb) returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  legacy boolean := p_backup->'version' = '1'::jsonb;
  non_task jsonb := p_backup;
  task_rows jsonb;
  focus_rows jsonb;
  item jsonb;
  import_id uuid;
  target_id uuid;
  focus_id uuid;
  mapped_tasks jsonb := '{}';
  title_value text;
  plan_value date;
  status_value text;
  priority_value text;
  created_value timestamptz;
  updated_value timestamptz;
  count_changed integer := 0;
  non_task_changed integer;
  changed integer;
begin
  if owner_id is null then raise exception '请先登录'; end if;
  if legacy and jsonb_typeof(p_backup->'entries') = 'array' then
    select coalesce(jsonb_agg(e) filter (where e->>'kind' = 'task'), '[]'),
      coalesce(jsonb_agg(e) filter (where e->>'kind' = 'focus'), '[]'),
      jsonb_set(p_backup, '{entries}', coalesce(jsonb_agg(e) filter (where e->>'kind' is distinct from 'task'), '[]'))
    into task_rows, focus_rows, non_task from jsonb_array_elements(p_backup->'entries') e;
  elsif p_backup->'version' = '2'::jsonb and jsonb_typeof(p_backup #> '{modules,task}') = 'array' then
    task_rows := p_backup #> '{modules,task}';
    focus_rows := p_backup #> '{modules,study_record}';
    non_task := jsonb_set(p_backup, '{modules,task}', '[]');
  end if;

  -- The existing importer also serializes backup writes per account for the whole transaction.
  non_task_changed := public.import_non_task_records_backup(non_task);
  for item in select value from jsonb_array_elements(coalesce(task_rows, '[]')) loop
    if jsonb_typeof(item) is distinct from 'object' or item->>'kind' is distinct from 'task'
      or coalesce(item->>'id','') = '' or coalesce(item->>'title','') = ''
      or coalesce(item->>'status', '') not in ('pending', 'done', 'completed', 'abandoned') then
      raise exception '备份的任务字段格式无效';
    end if;
    import_id := (item->>'id')::uuid;
    if mapped_tasks ? import_id::text then raise exception '备份内有重复的任务标识'; end if;
    title_value := btrim(item->>'title');
    plan_value := coalesce(item->>'plan_date', item->>'end_date', item->>'record_date', item->>'entry_date')::date;
    status_value := case when item->>'status' in ('done','completed') then 'done' else item->>'status' end;
    priority_value := coalesce(item->>'priority', item #>> '{payload,priority}', 'normal');
    created_value := coalesce(item->>'created_at', item->>'create_at')::timestamptz;
    updated_value := (item->>'updated_at')::timestamptz;

    select t.id into target_id from public.tasks t where t.user_id = owner_id and
      (t.id = import_id or (t.plan_date = plan_value and lower(btrim(t.title)) = lower(title_value)))
    order by (t.id = import_id) desc, t.id limit 1;
    if target_id is null then
      insert into public.tasks (id, user_id, title, subject, plan_date, status, priority, note, completed_at, is_archived, created_at, updated_at, calendar_date)
      values (import_id, owner_id, title_value, coalesce(item->>'subject', item #>> '{payload,subject}',
        (select string_agg(tag, '、') from jsonb_array_elements_text(coalesce(nullif(item->'tags', 'null'), '[]')) tag)),
        plan_value, status_value, priority_value, coalesce(item->>'note', item->>'notes'),
        case when status_value = 'done' then coalesce((item->>'completed_at')::timestamptz, updated_value) end,
        coalesce((item->>'is_archived')::boolean, item->>'archived_at' is not null), created_value, updated_value, coalesce(nullif(item->'calendar_date','null'),public.solar_calendar_fields(plan_value)))
      on conflict (id) do nothing returning id into target_id;
      if target_id is null then
        insert into public.tasks (user_id, title, subject, plan_date, status, priority, note, completed_at, is_archived, created_at, updated_at, calendar_date)
        values (owner_id, title_value, item->>'subject', plan_value, status_value, priority_value, coalesce(item->>'note', item->>'notes'),
          case when status_value = 'done' then coalesce((item->>'completed_at')::timestamptz, updated_value) end,
          coalesce((item->>'is_archived')::boolean, item->>'archived_at' is not null), created_value, updated_value, coalesce(nullif(item->'calendar_date','null'),public.solar_calendar_fields(plan_value)))
        returning id into target_id;
      end if;
      count_changed := count_changed + 1;
    else
      update public.tasks t set title = title_value, plan_date = plan_value, status = status_value,
        calendar_date = coalesce(nullif(item->'calendar_date','null'),case when t.plan_date=plan_value then t.calendar_date end,public.solar_calendar_fields(plan_value)),
        subject = coalesce(item->>'subject', item #>> '{payload,subject}',
          (select string_agg(tag, '、') from jsonb_array_elements_text(coalesce(nullif(item->'tags', 'null'), '[]')) tag)),
        priority = priority_value, note = coalesce(item->>'note', item->>'notes'),
        completed_at = case when status_value = 'done' then coalesce((item->>'completed_at')::timestamptz, updated_value) end,
        is_archived = coalesce((item->>'is_archived')::boolean, item->>'archived_at' is not null), updated_at = updated_value
      where t.user_id = owner_id and t.id = target_id and t.updated_at < updated_value;
      get diagnostics changed = row_count;
      count_changed := count_changed + changed;
    end if;
    mapped_tasks := mapped_tasks || jsonb_build_object(import_id::text, target_id);
  end loop;

  for item in select value from jsonb_array_elements(coalesce(focus_rows, '[]')) where value->>'task_id' is not null loop
    target_id := coalesce(mapped_tasks->>(item->>'task_id'), item->>'task_id')::uuid;
    if not exists (select 1 from public.tasks t where t.user_id = owner_id and t.id = target_id) then continue; end if;
    select e.id into focus_id from public.entries e where e.user_id = owner_id and e.kind = 'focus' and
      (e.id = (item->>'id')::uuid or (not legacy and e.record_date = (item->>'record_date')::date
        and e.created_at = (item->>'created_at')::timestamptz and e.mode = item->>'mode'
        and lower(btrim(e.title)) = lower(btrim(item->>'title'))))
    order by (e.id = (item->>'id')::uuid) desc, e.id limit 1;
    update public.entries e set task_id = target_id, updated_at = e.updated_at + interval '1 microsecond'
      where e.user_id = owner_id and e.id = focus_id and e.task_id is null;
  end loop;
  return non_task_changed + count_changed;
end;
$$;

create or replace function public.import_records_backup(p_backup jsonb) returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  groups jsonb;
  life jsonb;
  social_rows jsonb := '[]';
  item jsonb;
  incoming public.social_record;
  target public.social_record;
  kept_images jsonb;
  seen uuid[] := '{}';
  changed integer;
begin
  if owner_id is null then raise exception '请先登录'; end if;
  if p_backup->'version' = '2'::jsonb and jsonb_typeof(p_backup->'modules') = 'object' then
    groups := p_backup->'modules';
    if groups ?| array['wanxiang','liuyin'] then
      life := coalesce(groups->'wanxiang', groups->'liuyin');
      if (groups ? 'wanxiang' and groups ? 'liuyin') or jsonb_typeof(life) is distinct from 'object'
        or (life - array['book','sport','movie','travel','social']) <> '{}'::jsonb
        or groups ?| array['book','sport','movie','travel','social'] then
        raise exception '备份中的留痕分组无效';
      end if;
      groups := (groups - array['wanxiang','liuyin']) || life;
    end if;
    social_rows := coalesce(groups->'social', '[]');
    p_backup := jsonb_set(p_backup, '{modules}', groups - 'social');
  elsif p_backup->'version' = '1'::jsonb and jsonb_typeof(p_backup->'entries') = 'array' then
    select coalesce(jsonb_agg(value order by position) filter (where value->>'kind' = 'social'), '[]'),
      jsonb_set(p_backup, '{entries}', coalesce(jsonb_agg(value order by position)
        filter (where value->>'kind' is distinct from 'social'), '[]'))
    into social_rows, p_backup
    from jsonb_array_elements(p_backup->'entries') with ordinality r(value, position);
  end if;
  if jsonb_typeof(social_rows) is distinct from 'array' then raise exception '情谊备份格式无效'; end if;
  changed := public.import_without_social_records(p_backup);

  for item in select value from jsonb_array_elements(social_rows) loop
    if jsonb_typeof(item) is distinct from 'object' or item->>'kind' is distinct from 'social'
      or jsonb_typeof(item->'id') is distinct from 'string'
      or jsonb_typeof(item->'title') is distinct from 'string'
      or jsonb_typeof(item->'record_date') is distinct from 'string'
      or jsonb_typeof(item->'created_at') is distinct from 'string'
      or jsonb_typeof(item->'updated_at') is distinct from 'string'
      or jsonb_typeof(item->'type') is distinct from 'string'
      or coalesce(jsonb_typeof(item->'custom_type'), 'null') not in ('null','string')
      or jsonb_typeof(item->'is_archived') is distinct from 'boolean'
      or coalesce(jsonb_typeof(item->'cost'), 'null') not in ('null','number')
      or exists (select 1 from unnest(array['location','feeling','content']) k
        where coalesce(jsonb_typeof(item->k), 'string') <> 'string')
      or coalesce(jsonb_typeof(item->'people'), 'array') <> 'array'
      or coalesce(jsonb_typeof(item->'tags'), 'array') <> 'array'
      or coalesce(jsonb_typeof(item->'images'), 'array') <> 'array' then
      raise exception '情谊备份字段格式无效';
    end if;
    if exists (select 1 from jsonb_array_elements(coalesce(item->'people','[]') || coalesce(item->'tags','[]'))
        where jsonb_typeof(value) <> 'string')
      or jsonb_array_length(coalesce(item->'images','[]')) > 9 then
      raise exception '情谊备份的参与人、标签或照片格式无效';
    end if;
    select * into incoming from jsonb_populate_record(null::public.social_record, item - 'user_id');
    if incoming.id = any(seen) then raise exception '备份内有重复的情谊记录标识'; end if;
    seen := array_append(seen, incoming.id);
    select s.* into target from public.social_record s where s.user_id = owner_id and (
      s.id = incoming.id or (s.record_date = incoming.record_date and s.created_at = incoming.created_at
        and s.type = incoming.type and lower(s.title) = lower(btrim(incoming.title)))
    ) order by (s.id = incoming.id) desc, s.id limit 1 for update;
    if target.id is not null and target.updated_at >= incoming.updated_at then continue; end if;
    kept_images := case when incoming.images is null then coalesce(target.images, '[]'::jsonb)
      else public.restore_record_photo_references(incoming.images, owner_id, coalesce(target.id, incoming.id), 'social', target.images) end;
    if target.id is null then
      insert into public.social_record
        (id,user_id,title,type,custom_type,people,record_date,location,cost,feeling,content,images,tags,is_archived,created_at,updated_at,calendar_date)
      values (incoming.id,owner_id,incoming.title,incoming.type,incoming.custom_type,coalesce(incoming.people,'{}'),incoming.record_date,
        coalesce(incoming.location,''),incoming.cost,coalesce(incoming.feeling,''),coalesce(incoming.content,''),
        kept_images,coalesce(incoming.tags,'{}'),incoming.is_archived,incoming.created_at,incoming.updated_at,
          coalesce(nullif(incoming.calendar_date,'null'),public.solar_calendar_fields(incoming.record_date)))
      on conflict (id) do nothing returning id into target.id;
      if target.id is null then
        insert into public.social_record
          (user_id,title,type,custom_type,people,record_date,location,cost,feeling,content,images,tags,is_archived,created_at,updated_at,calendar_date)
        values (owner_id,incoming.title,incoming.type,incoming.custom_type,coalesce(incoming.people,'{}'),incoming.record_date,
          coalesce(incoming.location,''),incoming.cost,coalesce(incoming.feeling,''),coalesce(incoming.content,''),
          public.restore_record_photo_references(coalesce(incoming.images, '[]'),owner_id,null,'social','[]'),
          coalesce(incoming.tags,'{}'),incoming.is_archived,incoming.created_at,incoming.updated_at,
          coalesce(nullif(incoming.calendar_date,'null'),public.solar_calendar_fields(incoming.record_date)));
      end if;
    else
      update public.social_record set title = incoming.title, type = incoming.type,
        custom_type = case when item ? 'custom_type' then incoming.custom_type else target.custom_type end,
        people = coalesce(incoming.people,'{}'),
        record_date = incoming.record_date,
        calendar_date = coalesce(nullif(incoming.calendar_date,'null'),case when target.record_date=incoming.record_date then target.calendar_date end,
          public.solar_calendar_fields(incoming.record_date)), location = coalesce(incoming.location,''), cost = incoming.cost,
        feeling = coalesce(incoming.feeling,''), content = coalesce(incoming.content,''), images = kept_images,
        tags = coalesce(incoming.tags,'{}'), is_archived = incoming.is_archived, updated_at = incoming.updated_at
      where id = target.id and user_id = owner_id;
    end if;
    changed := changed + 1;
  end loop;
  return changed;
end;
$$;

commit;
