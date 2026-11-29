begin;

-- 月历与日详情共享记录投影，沿用既有任务、目标和结束日期标记。
create or replace function public.calendar_points_v3(p_from date, p_to date)
returns table (point_day date, row_id uuid, calendar_kind text)
language sql stable security invoker
set search_path = ''
as $$
  select p.point_day, p.row_id, p.calendar_kind
  from public.calendar_points_v2(p_from, p_to) p
  union all
  select e.record_date, e.id, 'habit'
  from public.entries e
  where e.user_id = (select auth.uid()) and not e.is_archived and e.kind = 'habit'
    and e.record_date between p_from and p_to;
$$;

create or replace function public.calendar_stats_v3(p_from date, p_to date)
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  with clock as (
    select (select auth.uid()) as owner_id, statement_timestamp() at time zone 'Asia/Shanghai' as shanghai_now
  ), event_counts as (
    select p.point_day,
      count(*) as total,
      count(*) filter (where c.status = 'on_time') as on_time,
      count(*) filter (where c.status = 'late') as late,
      count(*) filter (where c.id is not null and c.status is null) as ordinary
    from public.calendar_points_v3(p_from, p_to) p
    left join public.entries c on p.calendar_kind = 'checkin'
      and c.user_id = (select owner_id from clock) and c.id = p.row_id
      and c.kind = 'checkin' and not c.is_archived
    group by p.point_day
  ), missed_counts as (
    -- 只提示当天逾期未打卡的习惯。归档的打卡占用当天记录，不能重新补打一条。
    select n.shanghai_now::date as point_day, count(*) as missed
    from clock n
    join public.entries h on h.user_id = n.owner_id and h.kind = 'habit' and not h.is_archived
    where n.shanghai_now::date between p_from and p_to
      and h.record_date <= n.shanghai_now::date
      and h.check_window_end < n.shanghai_now::time
      and not exists (
        select 1 from public.entries c
        where c.user_id = n.owner_id and c.kind = 'checkin'
          and c.parent_id = h.id and c.record_date = n.shanghai_now::date
      )
    group by n.shanghai_now::date
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'date', point_day, 'count', coalesce(e.total, 0),
    'checkins', jsonb_build_object(
      'onTime', coalesce(e.on_time, 0), 'late', coalesce(e.late, 0),
      'ordinary', coalesce(e.ordinary, 0), 'missed', coalesce(m.missed, 0)
    )
  ) order by point_day), '[]'::jsonb)
  from event_counts e full join missed_counts m using (point_day);
$$;

create or replace function public.calendar_day_v3(p_day date, p_page integer default 1)
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  with points as (
    select * from public.calendar_points_v3(p_day, p_day)
  ), page_rows as (
    select e.*, p.point_day as "calendarDate", p.calendar_kind as "calendarKind"
    from points p
    join public.entries e on e.user_id = (select auth.uid()) and e.id = p.row_id and not e.is_archived
    order by e.created_at desc, e.id desc, p.calendar_kind
    limit 30 offset ((greatest(coalesce(p_page, 1), 1)::bigint - 1) * 30)
  )
  select jsonb_build_object(
    'total', (select count(*) from points),
    'rows', coalesce((select jsonb_agg(to_jsonb(r) - 'user_id' - 'parent_kind' - 'search_text'
      order by r.created_at desc, r.id desc, r."calendarKind") from page_rows r), '[]'::jsonb)
  );
$$;

revoke execute on function public.calendar_points_v3(date,date), public.calendar_stats_v3(date,date),
  public.calendar_day_v3(date,integer) from public, anon, authenticated;
grant execute on function public.calendar_points_v3(date,date), public.calendar_stats_v3(date,date),
  public.calendar_day_v3(date,integer) to authenticated;

commit;
