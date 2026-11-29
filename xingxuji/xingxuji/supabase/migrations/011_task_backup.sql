begin;

-- Keep the existing V1/V2 format and other module merge rules.
alter function public.export_records_backup() rename to export_non_task_records_backup;
alter function public.import_records_backup(jsonb) rename to import_non_task_records_backup;

create function public.task_backup_row(t public.tasks) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select (to_jsonb(t) - 'user_id') || jsonb_build_object(
    'kind', 'task', 'record_date', t.plan_date, 'end_date', null, 'duration_sec', 0,
    'planned_sec', 0, 'mode', 'countdown', 'is_completed', false, 'end_reason', 'manual',
    'archived_at', null, 'status', case t.status when 'done' then 'completed' else 'pending' end,
    'notes', coalesce(t.note, ''), 'tags', case when coalesce(t.subject, '') = '' then '[]'::jsonb else jsonb_build_array(t.subject) end,
    'parent_id', null, 'payload', '{}'::jsonb
  );
$$;

create function public.export_records_backup() returns jsonb
language sql stable security invoker set search_path = '' as $$
  with backup as (select public.export_non_task_records_backup() as data),
  with_tasks as (
    select jsonb_set(data, '{modules,task}', coalesce((
      select jsonb_agg(public.task_backup_row(t) order by plan_date, created_at, id)
      from public.tasks t where t.user_id = (select auth.uid())
    ), '[]')) data from backup
  )
  select jsonb_set(data, '{modules,study_record}', coalesce((
    select jsonb_agg(r.value || case when e.task_id is null then '{}'::jsonb else jsonb_build_object('task_id', e.task_id) end order by r.position)
    from jsonb_array_elements(data #> '{modules,study_record}') with ordinality r(value, position)
    join public.entries e on e.user_id = (select auth.uid()) and e.id = (r.value->>'id')::uuid
  ), '[]')) from with_tasks;
$$;

create function public.import_records_backup(p_backup jsonb) returns integer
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
      or coalesce(item->>'status', '') not in ('pending', 'done', 'completed') then
      raise exception '备份的任务字段格式无效';
    end if;
    import_id := (item->>'id')::uuid;
    if mapped_tasks ? import_id::text then raise exception '备份内有重复的任务标识'; end if;
    title_value := btrim(item->>'title');
    plan_value := coalesce(item->>'plan_date', item->>'end_date', item->>'record_date', item->>'entry_date')::date;
    status_value := case when item->>'status' = 'pending' then 'pending' else 'done' end;
    priority_value := coalesce(item->>'priority', item #>> '{payload,priority}', 'normal');
    created_value := coalesce(item->>'created_at', item->>'create_at')::timestamptz;
    updated_value := (item->>'updated_at')::timestamptz;

    select t.id into target_id from public.tasks t where t.user_id = owner_id and
      (t.id = import_id or (t.plan_date = plan_value and lower(btrim(t.title)) = lower(title_value)))
    order by (t.id = import_id) desc, t.id limit 1;
    if target_id is null then
      insert into public.tasks (id, user_id, title, subject, plan_date, status, priority, note, completed_at, is_archived, created_at, updated_at)
      values (import_id, owner_id, title_value, coalesce(item->>'subject', item #>> '{payload,subject}',
        (select string_agg(tag, '、') from jsonb_array_elements_text(coalesce(nullif(item->'tags', 'null'), '[]')) tag)),
        plan_value, status_value, priority_value, coalesce(item->>'note', item->>'notes'),
        case when status_value = 'done' then coalesce((item->>'completed_at')::timestamptz, updated_value) end,
        coalesce((item->>'is_archived')::boolean, item->>'archived_at' is not null), created_value, updated_value)
      on conflict (id) do nothing returning id into target_id;
      if target_id is null then
        insert into public.tasks (user_id, title, subject, plan_date, status, priority, note, completed_at, is_archived, created_at, updated_at)
        values (owner_id, title_value, item->>'subject', plan_value, status_value, priority_value, coalesce(item->>'note', item->>'notes'),
          case when status_value = 'done' then coalesce((item->>'completed_at')::timestamptz, updated_value) end,
          coalesce((item->>'is_archived')::boolean, item->>'archived_at' is not null), created_value, updated_value)
        returning id into target_id;
      end if;
      count_changed := count_changed + 1;
    else
      update public.tasks t set title = title_value, plan_date = plan_value, status = status_value,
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

create or replace function public.import_entries(p_backup jsonb) returns integer
language sql security invoker set search_path = '' as $$ select public.import_records_backup(p_backup); $$;

create or replace function public.archive_older_entries(p_before date) returns integer
language plpgsql security invoker set search_path = '' as $$
declare records_changed integer; tasks_changed integer;
begin
  update public.entries set is_archived = true
  where user_id = (select auth.uid()) and not is_archived and record_date < p_before
    and (kind in ('focus', 'exercise', 'movie', 'trip') or (kind = 'book' and status = 'finished'));
  get diagnostics records_changed = row_count;
  update public.tasks set is_archived = true
  where user_id = (select auth.uid()) and not is_archived and status = 'done' and plan_date < p_before;
  get diagnostics tasks_changed = row_count;
  return records_changed + tasks_changed;
end;
$$;

create or replace function public.dashboard_stats_v2(p_page integer default 1) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with day as (select (statement_timestamp() at time zone 'Asia/Shanghai')::date as today),
  events as (
    select e.id, e.kind, e.created_at, to_jsonb(e) - 'user_id' - 'parent_kind' - 'search_text' as item
    from public.entries e cross join day where e.user_id = (select auth.uid()) and not e.is_archived and e.created_record_date = day.today
    union all
    select t.id, 'task', t.created_at, public.task_backup_row(t)
    from public.tasks t cross join day where t.user_id = (select auth.uid()) and not t.is_archived
      and t.created_at >= (day.today::timestamp at time zone 'Asia/Shanghai')
      and t.created_at < ((day.today + 1)::timestamp at time zone 'Asia/Shanghai')
  ), page as (
    select * from events order by created_at desc, id desc
    limit 30 offset ((greatest(coalesce(p_page, 1), 1)::bigint - 1) * 30)
  )
  select jsonb_build_object(
    'focus', public.focus_stats_v2(),
    'checkinCount', (select count(*) from public.entries e cross join day
      where e.user_id = (select auth.uid()) and e.kind = 'checkin' and not e.is_archived and e.record_date = day.today),
    'newRecords', (select count(*) from events where kind in ('book', 'exercise', 'movie', 'trip')),
    'recentTotal', (select count(*) from events),
    'recent', coalesce((select jsonb_agg(item order by created_at desc, id desc) from page), '[]')
  );
$$;

revoke execute on function public.task_backup_row(public.tasks), public.export_records_backup(), public.import_records_backup(jsonb)
  from public, anon, authenticated;
grant execute on function public.task_backup_row(public.tasks), public.export_records_backup(), public.import_records_backup(jsonb) to authenticated;

commit;
