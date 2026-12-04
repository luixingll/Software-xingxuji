begin;

alter table public.tasks add column remind_time text check (remind_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');

create table public.notify_settings (
  user_id uuid primary key references auth.users(id) on delete cascade default auth.uid(),
  enabled boolean not null default false,
  wechat_enabled boolean not null default false,
  webhook_key text,
  key_tail text check (key_tail ~ '^[a-f0-9]{6}$'),
  key_hash text,
  notify_todo boolean not null default true,
  notify_habit boolean not null default true,
  default_time text not null default '07:00' check (default_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  advance_min int not null default 30 check (advance_min in (5,10,15,30,60)),
  quiet_start text not null default '23:00' check (quiet_start ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  quiet_end text not null default '07:00' check (quiet_end ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  local_fallback boolean not null default true,
  failures int not null default 0,
  paused boolean not null default false,
  last_test_at timestamptz,
  updated_at timestamptz not null default now(),
  check (not wechat_enabled or webhook_key is not null)
);

create table public.notify_deliveries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  key_hash text not null,
  mode text not null check (mode in ('test','items','digest','bulk')),
  state text not null default 'sending' check (state in ('sending','sent','failed','skipped')),
  items jsonb not null default '[]',
  retryable boolean not null default false,
  retry_at timestamptz,
  created_at timestamptz not null default now()
);
create index notify_deliveries_key_recent on public.notify_deliveries(key_hash,created_at desc);
create index notify_deliveries_user_recent on public.notify_deliveries(user_id,created_at desc);
create index notify_enabled_users on public.notify_settings(user_id) where enabled and wechat_enabled;

create table public.notify_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  delivery_id uuid references public.notify_deliveries(id) on delete set null,
  notify_type text not null check (notify_type in ('todo','habit','digest','local','test')),
  ref_id text not null,
  title text not null,
  plan_time timestamptz,
  send_date date not null,
  status text not null check (status in ('sent','failed','skipped')),
  errcode integer,
  error_msg text,
  deferred_reason text,
  retry_at timestamptz,
  retryable boolean not null default false,
  created_at timestamptz not null default now(),
  unique(user_id,notify_type,ref_id,send_date)
);
create index notify_logs_user_recent on public.notify_logs(user_id,created_at desc);

alter table public.notify_settings enable row level security;
alter table public.notify_deliveries enable row level security;
alter table public.notify_logs enable row level security;
revoke all on public.notify_settings,public.notify_deliveries,public.notify_logs from public,anon,authenticated;
grant all on public.notify_settings,public.notify_deliveries,public.notify_logs to service_role;
grant select on public.tasks,public.entries to service_role;
-- Session writes run through the authenticated Edge endpoint. Ciphertext and key fingerprint stay server-only.
grant select(user_id, enabled, wechat_enabled, key_tail, notify_todo, notify_habit, default_time,
  advance_min, quiet_start, quiet_end, local_fallback, paused, last_test_at, updated_at) on public.notify_settings to authenticated;
grant select on public.notify_logs to authenticated;
create policy notify_settings_own on public.notify_settings for select to authenticated using (user_id=(select auth.uid()));
create policy notify_logs_own on public.notify_logs for select to authenticated using (user_id=(select auth.uid()));

create function public.notify_targets(p_owner uuid,p_first date,p_last date) returns jsonb
language sql stable security invoker set search_path='' as $$
  select jsonb_build_object(
    'tasks',coalesce((select jsonb_agg(jsonb_build_object('id',id,'title',title,'plan_date',plan_date,'status',status,'remind_time',remind_time))
      from public.tasks where user_id=p_owner and status='pending' and not is_archived and plan_date between p_first and p_last),'[]'),
    'habits',coalesce((select jsonb_agg(jsonb_build_object('id',id,'title',title,'record_date',record_date,'payload',payload,
      'check_window_start',check_window_start,'check_window_end',check_window_end))
      from public.entries where user_id=p_owner and kind='habit' and not is_archived and record_date<=p_last),'[]'),
    'checkins',coalesce((select jsonb_agg(jsonb_build_object('parent_id',parent_id,'record_date',record_date))
      from public.entries where user_id=p_owner and kind='checkin' and not is_archived and record_date between p_first-6 and p_last),'[]'))
$$;

create function public.notify_claim(p_owner uuid,p_hash text,p_mode text,p_items jsonb,p_retry uuid default null) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  now_at timestamptz := clock_timestamp();
  day_at date := (now_at at time zone 'Asia/Shanghai')::date;
  day_start timestamptz := day_at::timestamp at time zone 'Asia/Shanghai';
  settings public.notify_settings;
  delivery uuid;
  fresh jsonb;
  total int;
begin
  perform pg_advisory_xact_lock(hashtextextended('notify-owner:'||p_owner::text,0));
  perform pg_advisory_xact_lock(hashtextextended('notify-robot:'||p_hash,0));
  select * into settings from public.notify_settings where user_id=p_owner for update;
  if settings.key_hash is distinct from p_hash or (p_mode<>'test' and not (settings.enabled and settings.wechat_enabled)) then
    return jsonb_build_object('state','disabled');
  end if;
  if exists(select 1 from public.notify_deliveries where user_id=p_owner and state='sending' and created_at>now_at-interval '2 minutes') then
    return jsonb_build_object('state','busy');
  end if;
  if exists(select 1 from public.notify_deliveries where key_hash=p_hash and retry_at>now_at) or
      (select count(*) from public.notify_deliveries where key_hash=p_hash and created_at>now_at-interval '1 minute')>=3 then
    return jsonb_build_object('state','rate');
  end if;
  if p_mode='test' then
    if exists(select 1 from public.notify_deliveries where user_id=p_owner and mode='test' and created_at>now_at-interval '1 minute')
      or (select count(*) from public.notify_deliveries where user_id=p_owner and mode='test' and created_at>=day_start)>=10 then
      return jsonb_build_object('state','test_limit');
    end if;
  else
    select count(*) into total from public.notify_deliveries where user_id=p_owner and mode<>'test'
      and created_at>=day_start and (state in ('sending','sent') or state='failed' and not retryable);
    if total>=8 or (total>=7 and p_mode<>'bulk') then return jsonb_build_object('state','daily'); end if;
  end if;
  select coalesce(jsonb_agg(i.value order by i.n),'[]') into fresh
  from jsonb_array_elements(p_items) with ordinality i(value,n)
  where not exists(select 1 from public.notify_logs l where l.user_id=p_owner and l.notify_type=i.value->>'type'
    and l.ref_id=i.value->>'id' and l.send_date=(i.value->>'day')::date
    and not ((l.status='skipped' and coalesce(l.retry_at<=now_at,false))
      or (p_retry is not null and l.status='failed' and l.retryable and l.delivery_id=p_retry)));
  if fresh='[]'::jsonb then return jsonb_build_object('state','duplicate'); end if;
  if p_mode='digest' and ((fresh->0->>'type')<>'digest' or jsonb_array_length(fresh)<2) then
    return jsonb_build_object('state','duplicate');
  end if;
  insert into public.notify_deliveries(user_id,key_hash,mode,items,created_at) values(p_owner,p_hash,p_mode,fresh,now_at) returning id into delivery;
  insert into public.notify_logs(user_id,delivery_id,notify_type,ref_id,title,plan_time,send_date,status,error_msg,deferred_reason,created_at)
    select p_owner,delivery,i->>'type',i->>'id',left(i->>'title',300),to_timestamp((i->>'at')::double precision / 1000),
      (i->>'day')::date,'skipped','发送处理中',nullif(i->>'reason',''),now_at from jsonb_array_elements(fresh) i
    on conflict(user_id,notify_type,ref_id,send_date) do update set delivery_id=excluded.delivery_id,status='skipped',
      errcode=null,error_msg='发送处理中',retry_at=null,retryable=false,created_at=now_at;
  return jsonb_build_object('state','claimed','id',delivery,'items',fresh);
end;
$$;

create function public.notify_finish(p_id uuid,p_state text,p_code integer,p_message text,p_retryable boolean,p_retry_at timestamptz default null)
returns void language plpgsql security invoker set search_path='' as $$
declare d public.notify_deliveries;
begin
  update public.notify_deliveries set state=p_state,retry_at=p_retry_at,retryable=p_retryable
  where id=p_id and state='sending' returning * into d;
  if not found then return; end if;
  update public.notify_logs set status=p_state,errcode=p_code,error_msg=p_message,retry_at=p_retry_at,retryable=p_retryable
    where delivery_id=p_id;
  if p_state='sent' then
    update public.notify_settings set failures=0,last_test_at=case when d.mode='test' then now() else last_test_at end
    where user_id=d.user_id and key_hash=d.key_hash;
  elsif p_state='failed' then
    update public.notify_settings set failures=failures+1,paused=paused or failures>=2,
      wechat_enabled=wechat_enabled and failures<2,updated_at=now()
    where user_id=d.user_id and key_hash=d.key_hash;
  end if;
end;
$$;

create function public.notify_expire() returns void language sql security invoker set search_path='' as $$
  with stale as (update public.notify_deliveries set state='failed' where state='sending' and created_at<now()-interval '2 minutes'
    returning id,user_id,key_hash), logs as (
    update public.notify_logs set status='failed',error_msg='送达结果未知，未重复发送' where delivery_id in (select id from stale)
  ), counts as (select user_id,key_hash,count(*)::int as attempts from stale group by user_id,key_hash)
  update public.notify_settings s set failures=s.failures+c.attempts,paused=s.paused or s.failures+c.attempts>=3,
    wechat_enabled=s.wechat_enabled and s.failures+c.attempts<3,updated_at=now()
  from counts c where c.user_id=s.user_id and c.key_hash=s.key_hash
$$;

revoke execute on function public.notify_targets(uuid,date,date),public.notify_claim(uuid,text,text,jsonb,uuid),
  public.notify_finish(uuid,text,integer,text,boolean,timestamptz),public.notify_expire() from public,anon,authenticated;
grant execute on function public.notify_targets(uuid,date,date),public.notify_claim(uuid,text,text,jsonb,uuid),
  public.notify_finish(uuid,text,integer,text,boolean,timestamptz),public.notify_expire() to service_role;

-- Retain reminder time in portable JSON; older backups omit the field.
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
      insert into public.tasks (id, user_id, title, subject, plan_date, status, priority, note, completed_at, is_archived, created_at, updated_at, calendar_date, remind_time)
      values (import_id, owner_id, title_value, coalesce(item->>'subject', item #>> '{payload,subject}',
        (select string_agg(tag, '、') from jsonb_array_elements_text(coalesce(nullif(item->'tags', 'null'), '[]')) tag)),
        plan_value, status_value, priority_value, coalesce(item->>'note', item->>'notes'),
        case when status_value = 'done' then coalesce((item->>'completed_at')::timestamptz, updated_value) end,
        coalesce((item->>'is_archived')::boolean, item->>'archived_at' is not null), created_value, updated_value, coalesce(nullif(item->'calendar_date','null'),public.solar_calendar_fields(plan_value)), nullif(item->>'remind_time',''))
      on conflict (id) do nothing returning id into target_id;
      if target_id is null then
        insert into public.tasks (user_id, title, subject, plan_date, status, priority, note, completed_at, is_archived, created_at, updated_at, calendar_date, remind_time)
        values (owner_id, title_value, item->>'subject', plan_value, status_value, priority_value, coalesce(item->>'note', item->>'notes'),
          case when status_value = 'done' then coalesce((item->>'completed_at')::timestamptz, updated_value) end,
          coalesce((item->>'is_archived')::boolean, item->>'archived_at' is not null), created_value, updated_value, coalesce(nullif(item->'calendar_date','null'),public.solar_calendar_fields(plan_value)), nullif(item->>'remind_time',''))
        returning id into target_id;
      end if;
      count_changed := count_changed + 1;
    else
      update public.tasks t set title = title_value, plan_date = plan_value, status = status_value,
        calendar_date = coalesce(nullif(item->'calendar_date','null'),case when t.plan_date=plan_value then t.calendar_date end,public.solar_calendar_fields(plan_value)),
        subject = coalesce(item->>'subject', item #>> '{payload,subject}',
          (select string_agg(tag, '、') from jsonb_array_elements_text(coalesce(nullif(item->'tags', 'null'), '[]')) tag)),
        priority = priority_value, note = coalesce(item->>'note', item->>'notes'),
        remind_time = case when item ? 'remind_time' then nullif(item->>'remind_time','') else t.remind_time end,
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

commit;
