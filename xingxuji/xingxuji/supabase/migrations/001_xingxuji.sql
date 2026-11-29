begin;

-- 共用表保留可索引的日期、状态与关系，每个模块的独有字段存于 payload。
create table if not exists public.entries (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  kind text not null check (kind in ('focus', 'task', 'habit', 'checkin', 'countdown', 'book', 'exercise', 'movie', 'trip')),
  title text not null check (char_length(btrim(title)) between 1 and 300),
  entry_date date not null default current_date,
  end_date date,
  duration numeric(12, 3) check (duration >= 0),
  status text,
  notes text not null default '',
  tags text[] not null default '{}',
  parent_id uuid,
  parent_kind text generated always as (case when kind = 'checkin' then 'habit'::text end) stored,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  payload jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object'),
  search_text text generated always as (title || ' ' || notes || ' ' || payload::text) stored,
  primary key (user_id, id),
  unique (user_id, id, kind),
  unique (user_id, parent_id, entry_date),
  foreign key (user_id, parent_id, parent_kind) references public.entries(user_id, id, kind) on delete cascade,
  check ((kind = 'checkin') = (parent_id is not null)),
  check (kind not in ('focus', 'exercise') or duration is not null),
  check (kind <> 'countdown' or end_date is not null),
  check (kind <> 'task' or (status is not null and status in ('pending', 'completed'))),
  check (kind <> 'book' or (status is not null and status in ('reading', 'finished', 'paused')))
);

-- 热区用于日常列表和动态，冷区用于单独翻阅，联合索引供跨区统计使用。
create index if not exists entries_active_kind_date_idx
  on public.entries(user_id, kind, entry_date desc, id desc) where archived_at is null;
create index if not exists entries_archived_kind_date_idx
  on public.entries(user_id, kind, entry_date desc, id desc) where archived_at is not null;
create index if not exists entries_active_created_idx
  on public.entries(user_id, created_at desc, id desc) where archived_at is null;
create index if not exists entries_owner_created_idx
  on public.entries(user_id, created_at desc);
create index if not exists entries_owner_kind_date_idx
  on public.entries(user_id, kind, entry_date desc, id desc) include (duration);
create index if not exists entries_owner_kind_status_idx
  on public.entries(user_id, kind, status, entry_date desc, id desc) where status is not null;
create index if not exists entries_owner_deadline_idx
  on public.entries(user_id, end_date, id) where end_date is not null;

create or replace function public.touch_entry_timestamp()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.updated_at is not distinct from old.updated_at then
    new.updated_at := statement_timestamp();
  end if;
  return new;
end;
$$;

drop trigger if exists entries_touch_timestamp on public.entries;
create trigger entries_touch_timestamp before update on public.entries
  for each row execute function public.touch_entry_timestamp();
revoke execute on function public.touch_entry_timestamp() from public, anon, authenticated;

-- auth.uid() 来自已验证的 JWT。读写更新及删除都约束在当前用户。
alter table public.entries enable row level security;
revoke all on public.entries from public, anon, authenticated;
grant select, insert, update, delete on public.entries to authenticated;

drop policy if exists entries_select_own on public.entries;
create policy entries_select_own on public.entries for select to authenticated
  using ((select auth.uid()) = user_id);
drop policy if exists entries_insert_own on public.entries;
create policy entries_insert_own on public.entries for insert to authenticated
  with check ((select auth.uid()) = user_id);
drop policy if exists entries_update_own on public.entries;
create policy entries_update_own on public.entries for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists entries_delete_own on public.entries;
create policy entries_delete_own on public.entries for delete to authenticated
  using ((select auth.uid()) = user_id);

create or replace function public.focus_totals(p_today date, p_week_start date, p_month_start date)
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'today', coalesce(sum(duration) filter (where entry_date = p_today), 0),
    'week', coalesce(sum(duration) filter (where entry_date between p_week_start and p_today), 0),
    'month', coalesce(sum(duration) filter (where entry_date between p_month_start and p_today), 0),
    'all', coalesce(sum(duration), 0)
  )
  from public.entries
  where user_id = (select auth.uid()) and kind = 'focus';
$$;

create or replace function public.dashboard_summary(p_today date, p_month_start date, p_time_zone text)
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  with daily_focus as (
    select entry_date, sum(duration) as minutes
    from public.entries
    where user_id = (select auth.uid()) and kind = 'focus'
      and entry_date between p_month_start and p_today
    group by entry_date
  ), day_ticks as (
    select p_month_start + day_offset as day
    from generate_series(0, least(30, p_today - p_month_start)) as day_offset
  ), recent as (
    select e.* from public.entries e
    where user_id = (select auth.uid()) and archived_at is null
    order by created_at desc, id desc limit 8
  )
  select jsonb_build_object(
    'focusMinutes', coalesce((select minutes from daily_focus where entry_date = p_today), 0),
    'checkinCount', (select count(*) from public.entries
      where user_id = (select auth.uid()) and kind = 'checkin' and entry_date = p_today),
    'newRecords', (select count(*) from public.entries
      where user_id = (select auth.uid()) and kind in ('book', 'exercise', 'movie', 'trip')
        and created_at >= (p_today::timestamp at time zone p_time_zone)
        and created_at < ((p_today + 1)::timestamp at time zone p_time_zone)),
    'trend', coalesce((select jsonb_agg(jsonb_build_object('date', t.day, 'minutes', coalesce(f.minutes, 0)) order by t.day)
      from day_ticks t left join daily_focus f on f.entry_date = t.day), '[]'::jsonb),
    'recent', coalesce((select jsonb_agg(to_jsonb(r) - 'user_id' - 'parent_kind' - 'search_text' order by r.created_at desc, r.id desc)
      from recent r), '[]'::jsonb)
  );
$$;

create or replace function public.archive_older_entries(p_before date)
returns integer
language plpgsql security invoker
set search_path = ''
as $$
declare
  changed integer;
begin
  update public.entries
  set archived_at = statement_timestamp()
  where user_id = (select auth.uid()) and archived_at is null
    and coalesce(end_date, entry_date) < p_before
    and (kind in ('focus', 'exercise', 'movie', 'trip')
      or (kind = 'task' and status = 'completed')
      or (kind = 'book' and status = 'finished'));
  get diagnostics changed = row_count;
  return changed;
end;
$$;

create or replace function public.export_entries()
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'version', 1,
    'exportedAt', statement_timestamp(),
    'entries', coalesce(jsonb_agg(to_jsonb(e) - 'user_id' - 'parent_kind' - 'search_text' order by created_at, id), '[]'::jsonb)
  )
  from public.entries e
  where user_id = (select auth.uid());
$$;

-- 单次事务导入。先处理习惯，再处理其打卡；同 UUID 保留较新的版本。
-- 所有者始终使用当前 JWT，对其他用户的同 UUID 行没有影响。
create or replace function public.import_entries(p_backup jsonb)
returns integer
language plpgsql security invoker
set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  source record;
  changed integer;
  imported integer := 0;
begin
  if owner_id is null then
    raise exception '请先登录';
  end if;
  if p_backup->'version' is distinct from '1'::jsonb
    or jsonb_typeof(p_backup->'entries') is distinct from 'array' then
    raise exception '备份文件格式无效';
  end if;

  for source in
    select * from jsonb_to_recordset(p_backup->'entries') as x(
      id uuid, kind text, title text, entry_date date, end_date date, duration numeric,
      status text, notes text, tags text[], parent_id uuid, archived_at timestamptz,
      created_at timestamptz, updated_at timestamptz, payload jsonb
    )
    order by (x.kind = 'checkin'), x.id
  loop
    if source.kind = 'checkin' then
      insert into public.entries (
        user_id, id, kind, title, entry_date, end_date, duration, status, notes,
        tags, parent_id, archived_at, created_at, updated_at, payload
      ) values (
        owner_id, source.id, source.kind, source.title, source.entry_date, source.end_date,
        source.duration, source.status, coalesce(source.notes, ''), coalesce(source.tags, '{}'),
        source.parent_id, source.archived_at, source.created_at, source.updated_at, coalesce(source.payload, '{}'::jsonb)
      ) on conflict do nothing;
    else
      insert into public.entries as e (
        user_id, id, kind, title, entry_date, end_date, duration, status, notes,
        tags, parent_id, archived_at, created_at, updated_at, payload
      ) values (
        owner_id, source.id, source.kind, source.title, source.entry_date, source.end_date,
        source.duration, source.status, coalesce(source.notes, ''), coalesce(source.tags, '{}'),
        source.parent_id, source.archived_at, source.created_at, source.updated_at, coalesce(source.payload, '{}'::jsonb)
      ) on conflict (user_id, id) do update set
        title = excluded.title, entry_date = excluded.entry_date, end_date = excluded.end_date,
        duration = excluded.duration, status = excluded.status, notes = excluded.notes, tags = excluded.tags,
        archived_at = excluded.archived_at, created_at = excluded.created_at,
        updated_at = excluded.updated_at, payload = excluded.payload
      where e.kind = excluded.kind and e.updated_at < excluded.updated_at;
    end if;
    get diagnostics changed = row_count;
    imported := imported + changed;
  end loop;

  return imported;
end;
$$;

revoke execute on function public.focus_totals(date, date, date) from public, anon, authenticated;
revoke execute on function public.dashboard_summary(date, date, text) from public, anon, authenticated;
revoke execute on function public.archive_older_entries(date) from public, anon, authenticated;
revoke execute on function public.export_entries() from public, anon, authenticated;
revoke execute on function public.import_entries(jsonb) from public, anon, authenticated;
grant execute on function public.focus_totals(date, date, date) to authenticated;
grant execute on function public.dashboard_summary(date, date, text) to authenticated;
grant execute on function public.archive_older_entries(date) to authenticated;
grant execute on function public.export_entries() to authenticated;
grant execute on function public.import_entries(jsonb) to authenticated;

commit;
