begin;

-- 习惯与打卡继续存放于 entries，保留 UUID、关联、所有权策略和历史。
alter table public.entries
  add column check_window_start time,
  add column check_window_end time,
  add column check_time timestamptz,
  add column is_on_time boolean;

-- 旧打卡只有创建时间，不能凭后来设置的窗口给历史打卡补造准时标签。
alter table public.entries disable trigger entries_touch_timestamp;
update public.entries
  set check_time = created_at, status = null
  where kind = 'checkin';
alter table public.entries enable trigger entries_touch_timestamp;

alter table public.entries
  add constraint entries_check_window_valid check (
    (check_window_start is null and check_window_end is null)
    or (kind in ('habit', 'checkin') and check_window_start is not null and check_window_end is not null
      and check_window_start <= check_window_end and check_window_end < time '24:00')
  ),
  add constraint entries_checkin_fields_valid check (
    case when kind = 'checkin' then (
      (check_window_start is null and status is null and is_on_time is null)
      or (check_window_start is not null and check_time is not null
        and ((status is not distinct from 'on_time' and is_on_time is true)
          or (status is not distinct from 'late' and is_on_time is false)))
    ) else check_time is null and is_on_time is null end
  );

comment on column public.entries.check_window_start is '上海时间；习惯的窗口起点或打卡时的窗口起点快照（含边界）。';
comment on column public.entries.check_window_end is '上海时间；习惯的窗口终点或打卡时的窗口终点快照（含边界）。';
comment on column public.entries.check_time is '实际打卡时刻；旧打卡沿用原创建时刻。';
comment on column public.entries.is_on_time is '准时为 true、超时为 false；没有窗口或无法追溯的旧打卡为 null。';

-- 暴露新增字段，同时保留视图原有的调用方权限与过滤条件。
create or replace view public.habit with (security_invoker = true) as
  select * from public.entries where kind = 'habit' and is_archived = false;
create or replace view public.habit_checkins with (security_invoker = true) as
  select * from public.entries where kind = 'checkin' and is_archived = false;

create index idx_checkin_user_habit_date
  on public.entries (user_id, parent_id, record_date)
  include (is_on_time)
  where kind = 'checkin' and is_archived = false;

-- 服务器在打卡请求抵达时判定时间状态；后续改习惯配置或打卡备注均不重判。
create or replace function public.habit_checkin_v3(p_habit_id uuid, p_record_date date)
returns jsonb
language plpgsql security invoker
set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  checked_at timestamptz := statement_timestamp();
  shanghai_now timestamp := checked_at at time zone 'Asia/Shanghai';
  habit public.entries%rowtype;
  checkin public.entries%rowtype;
  on_time boolean;
begin
  -- 与编辑/归档/删除对同一习惯建立顺序，写入时使用同一版本的窗口。
  select * into habit from public.entries
    where user_id = owner_id and id = p_habit_id and kind = 'habit' and not is_archived
    for update;
  if not found then
    raise exception '习惯不存在或已归档' using errcode = 'P0002';
  end if;
  if p_record_date is null or p_record_date < habit.record_date or p_record_date > shanghai_now::date then
    raise exception '打卡日期须在习惯建立日和今日之间' using errcode = '22023';
  end if;
  if habit.check_window_start is not null then
    on_time := p_record_date = shanghai_now::date
      and shanghai_now::time between habit.check_window_start and habit.check_window_end;
  end if;

  insert into public.entries (user_id, kind, title, parent_id, record_date, check_time, is_on_time, status,
    check_window_start, check_window_end, created_at, updated_at)
  values (owner_id, 'checkin', habit.title, habit.id, p_record_date, checked_at, on_time,
    case on_time when true then 'on_time' when false then 'late' end,
    habit.check_window_start, habit.check_window_end, checked_at, checked_at)
  on conflict (user_id, parent_id, record_date) do nothing
  returning * into checkin;

  if not found then
    select * into checkin from public.entries
      where user_id = owner_id and parent_id = habit.id and record_date = p_record_date
        and kind = 'checkin' and not is_archived;
    if not found then
      raise exception '这一天已有归档打卡记录' using errcode = '23505';
    end if;
  end if;
  return to_jsonb(checkin) - 'user_id' - 'parent_kind' - 'search_text';
end;
$$;

-- 删除预览计入关联的所有打卡，包括单独归档的打卡。
create or replace function public.habit_checkin_count(p_habit_id uuid)
returns integer
language plpgsql stable security invoker
set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  checkin_count integer;
begin
  if not exists (select 1 from public.entries
    where user_id = owner_id and id = p_habit_id and kind = 'habit') then
    raise exception '习惯不存在或已删除' using errcode = 'P0002';
  end if;
  select count(*)::integer into checkin_count from public.entries
    where user_id = owner_id and parent_id = p_habit_id and kind = 'checkin';
  return checkin_count;
end;
$$;

create or replace function public.delete_habit(p_habit_id uuid, p_expected_count integer)
returns void
language plpgsql security invoker
set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  checkin_count integer;
begin
  -- 父锁防止确认后出现新打卡，子锁防止计数后另一处同时删除单条打卡。
  perform 1 from public.entries
    where user_id = owner_id and id = p_habit_id and kind = 'habit'
    for update;
  if not found then
    raise exception '习惯不存在或已删除' using errcode = 'P0002';
  end if;
  select count(*)::integer into checkin_count from (
    select id from public.entries
    where user_id = owner_id and parent_id = p_habit_id and kind = 'checkin'
    order by id for update
  ) c;
  if checkin_count is distinct from p_expected_count then
    raise exception '打卡数量已变化，请重新确认删除' using errcode = '40001';
  end if;
  -- 复合外键保证仅级联删除本账户下的该习惯打卡。
  delete from public.entries where user_id = owner_id and id = p_habit_id and kind = 'habit';
end;
$$;

create or replace function public.habit_stats_v3(p_month date, p_selected date, p_habit_ids uuid[])
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  with bounds as (
    select (statement_timestamp() at time zone 'Asia/Shanghai')::date as today,
      date_trunc('month', p_month::timestamp)::date as month_first,
      (date_trunc('month', p_month::timestamp) + interval '1 month')::date as month_next
  ), habits as (
    select e.id, e.record_date,
      case when (e.payload->>'frequency') ~ '^[1-7]$' then (e.payload->>'frequency')::integer else 7 end as frequency
    from public.entries e
    where e.user_id = (select auth.uid()) and e.is_archived = false and e.kind = 'habit'
      and e.id = any(p_habit_ids)
  ), checkins as (
    select e.id, e.parent_id, e.record_date, e.notes, e.check_time, e.is_on_time, e.status,
      e.check_window_start, e.check_window_end
    from habits h join public.entries e on e.parent_id = h.id
    where e.user_id = (select auth.uid()) and e.is_archived = false and e.kind = 'checkin'
  ), ranked as (
    select c.parent_id, c.record_date,
      c.record_date - row_number() over (partition by c.parent_id order by c.record_date)::integer as island
    from checkins c cross join bounds b where c.record_date <= b.today
  ), runs as (
    select parent_id, island, count(*) as days, max(record_date) as last_day
    from ranked group by parent_id, island
  ), streaks as (
    select r.parent_id, max(r.days) as longest,
      max(r.days) filter (where r.last_day >= b.today - 1) as current
    from runs r cross join bounds b group by r.parent_id
  ), counts as (
    select c.parent_id, count(*) as total_days,
      count(*) filter (where c.is_on_time is true) as total_on_time,
      count(*) filter (where c.is_on_time is false) as total_late,
      count(*) filter (where c.record_date >= b.month_first and c.record_date < b.month_next) as month_days,
      count(*) filter (where c.record_date >= b.month_first and c.record_date < b.month_next
        and c.is_on_time is true) as month_on_time,
      count(*) filter (where c.record_date >= b.month_first and c.record_date < b.month_next
        and c.is_on_time is false) as month_late
    from checkins c cross join bounds b group by c.parent_id
  ), goal_ranges as (
    select h.id, h.frequency, greatest(h.record_date, b.month_first) as first_day, b.month_next - 1 as last_day
    from habits h cross join bounds b where h.record_date < b.month_next
  ), goal_weeks as (
    select r.id, r.frequency, greatest(r.first_day, w.start_day) as first_day,
      least(r.last_day, w.start_day + 6) as last_day
    from goal_ranges r
    cross join lateral (
      select r.first_day - (extract(isodow from r.first_day)::integer - 1) as monday
    ) start_week
    cross join lateral (
      select start_week.monday + n.delta as start_day
      from generate_series(0, r.last_day - start_week.monday, 7) n(delta)
    ) w
  ), goals as (
    select w.id, sum(ceil(w.frequency * (w.last_day - w.first_day + 1) / 7.0)) as expected
    from goal_weeks w group by w.id
  )
  select coalesce(jsonb_object_agg(h.id, jsonb_build_object(
    'frequency', h.frequency, 'streak', coalesce(s.current, 0), 'longestStreak', coalesce(s.longest, 0),
    'onTimeRate', coalesce(round(n.total_on_time * 100.0 / nullif(n.total_days, 0)), 0),
    'punctuality', jsonb_build_object(
      'onTime', coalesce(n.total_on_time, 0), 'late', coalesce(n.total_late, 0), 'total', coalesce(n.total_days, 0)),
    'checkinId', c.id,
    'checkin', case when c.id is not null then jsonb_build_object(
      'id', c.id, 'notes', c.notes, 'check_time', c.check_time, 'is_on_time', c.is_on_time,
      'status', c.status, 'check_window_start', c.check_window_start, 'check_window_end', c.check_window_end) end,
    'progress', jsonb_build_object(
      'completed', coalesce(n.month_days, 0), 'days', coalesce(n.month_days, 0),
      'goal', coalesce(g.expected, 0), 'expected', coalesce(g.expected, 0),
      'ontimeDays', coalesce(n.month_on_time, 0), 'lateDays', coalesce(n.month_late, 0),
      'percent', coalesce(round(coalesce(n.month_days, 0) * 100.0 / nullif(g.expected, 0)), 0))
  )), '{}'::jsonb)
  from habits h left join streaks s on s.parent_id = h.id
  left join counts n on n.parent_id = h.id left join goals g on g.id = h.id
  left join checkins c on c.parent_id = h.id and c.record_date = p_selected;
$$;

revoke execute on function public.habit_checkin_v3(uuid,date), public.habit_checkin_count(uuid),
  public.delete_habit(uuid,integer), public.habit_stats_v3(date,date,uuid[]) from public, anon, authenticated;
grant execute on function public.habit_checkin_v3(uuid,date), public.habit_checkin_count(uuid),
  public.delete_habit(uuid,integer), public.habit_stats_v3(date,date,uuid[]) to authenticated;

commit;
