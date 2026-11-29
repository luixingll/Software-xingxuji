begin;

-- All report dates are Shanghai calendar dates. Queries below use date columns.
create or replace function public.focus_stats_v2()
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  with local_day as (
    select (statement_timestamp() at time zone 'Asia/Shanghai')::date as today
  ), bounds as (
    select today, today - (extract(isodow from today)::integer - 1) as monday,
      today - (extract(day from today)::integer - 1) as month_start
    from local_day
  ), daily as (
    select e.record_date, sum(e.duration_sec) as total_sec,
      sum(e.duration_sec) filter (where e.mode = 'countup') as countup_sec,
      sum(e.duration_sec) filter (where e.mode = 'countdown') as countdown_sec,
      count(*) filter (where e.planned_sec > 0) as planned,
      count(*) filter (where e.planned_sec > 0 and e.is_completed) as completed
    from public.entries e
    where e.user_id = (select auth.uid()) and e.kind = 'focus' and e.is_archived = false
    group by e.record_date
  ), periods as (
    select requested.name,
      coalesce(sum(d.total_sec), 0) as total_sec,
      coalesce(sum(d.countup_sec), 0) as countup_sec,
      coalesce(sum(d.countdown_sec), 0) as countdown_sec
    from bounds b
    cross join lateral (values ('today', b.today), ('week', b.monday),
      ('month', b.month_start), ('all', null::date)) as requested(name, first_day)
    left join daily d on requested.first_day is null
      or d.record_date between requested.first_day and b.today
    group by requested.name
  ), series as (
    select b.today, b.today - tick.days_ago as day, b.month_start,
      coalesce(d.total_sec, 0) as total_sec
    from bounds b
    cross join lateral generate_series(0, greatest(6, b.today - b.month_start)) as tick(days_ago)
    left join daily d on d.record_date = b.today - tick.days_ago
  ), pomodoro as (
    select coalesce(sum(d.completed), 0) as completed, coalesce(sum(d.planned), 0) as planned
    from daily d
  )
  select jsonb_build_object(
    'today', b.today,
    'periods', (select jsonb_object_agg(p.name, jsonb_build_object(
      'totalSec', p.total_sec, 'countupSec', p.countup_sec, 'countdownSec', p.countdown_sec
    )) from periods p),
    'pomodoro', (select jsonb_build_object('completed', p.completed, 'planned', p.planned,
      'rate', coalesce(p.completed / nullif(p.planned, 0), 0)
    ) from pomodoro p),
    'weekTrend', (select jsonb_agg(jsonb_build_object('date', s.day, 'durationSec', s.total_sec) order by s.day)
      from series s where s.day >= s.today - 6),
    'monthTrend', (select jsonb_agg(jsonb_build_object('date', s.day, 'durationSec', s.total_sec) order by s.day)
      from series s where s.day >= s.month_start)
  ) from bounds b;
$$;

create or replace function public.dashboard_stats_v2(p_page integer default 1)
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  with focus as (select public.focus_stats_v2() as report),
  local_day as (select (report->>'today')::date as today from focus),
  today_events as (
    select e.*
    from public.entries e cross join local_day d
    where e.user_id = (select auth.uid()) and e.is_archived = false and e.created_record_date = d.today
  ), recent as (
    select * from today_events order by created_at desc, id desc
    limit 30 offset ((greatest(coalesce(p_page, 1), 1)::bigint - 1) * 30)
  ), checkins as (
    select count(*) as total
    from public.entries e cross join local_day d
    where e.user_id = (select auth.uid()) and e.is_archived = false
      and e.kind = 'checkin' and e.record_date = d.today
  )
  select jsonb_build_object(
    'focus', (select report from focus),
    'checkinCount', (select total from checkins),
    'newRecords', (select count(*) from today_events where kind in ('book', 'exercise', 'movie', 'trip')),
    'recentTotal', (select count(*) from today_events),
    'recent', coalesce((select jsonb_agg(to_jsonb(r) - 'user_id' - 'parent_kind' - 'search_text'
      order by r.created_at desc, r.id desc) from recent r), '[]'::jsonb)
  );
$$;

create or replace function public.book_stats_v2()
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  select jsonb_build_object('finishedCount', count(*))
  from public.entries e
  where e.user_id = (select auth.uid()) and e.is_archived = false and e.kind = 'book' and e.status = 'finished';
$$;

create or replace function public.exercise_stats_v2(p_month date)
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  with month_start as (
    select p_month - (extract(day from p_month)::integer - 1) as first_day
  ), bounds as (
    select first_day, (first_day + interval '1 month')::date - 1 as last_day from month_start
  ), data as (
    select e.record_date, e.duration_sec,
      case when (e.payload->>'distance') ~ '^[0-9]{1,20}(\.[0-9]{1,12})?$'
        then (e.payload->>'distance')::numeric else 0 end as distance,
      case when (e.payload->>'calories') ~ '^[0-9]{1,20}(\.[0-9]{1,12})?$'
        then (e.payload->>'calories')::numeric else 0 end as calories
    from public.entries e cross join bounds b
    where e.user_id = (select auth.uid()) and e.is_archived = false and e.kind = 'exercise'
      and e.record_date between b.first_day and b.last_day
  ), time_buckets as (
    select b.first_day + days.delta as first_day,
      least(b.last_day, b.first_day + days.delta + 6) as last_day
    from bounds b cross join lateral generate_series(0, b.last_day - b.first_day, 7) as days(delta)
  ), bucket_totals as (
    select b.first_day, b.last_day, coalesce(sum(d.duration_sec), 0) as duration_sec
    from time_buckets b left join data d on d.record_date between b.first_day and b.last_day
    group by b.first_day, b.last_day
  )
  select jsonb_build_object(
    'durationSec', coalesce(sum(d.duration_sec), 0), 'distance', round(coalesce(sum(d.distance), 0), 2),
    'calories', coalesce(sum(d.calories), 0), 'count', count(*),
    'buckets', coalesce((select jsonb_agg(jsonb_build_object(
      'from', b.first_day, 'to', b.last_day, 'durationSec', b.duration_sec
    ) order by b.first_day) from bucket_totals b), '[]'::jsonb)
  ) from data d;
$$;

create or replace function public.habit_stats_v2(p_month date, p_selected date, p_habit_ids uuid[])
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  with today as (
    select (statement_timestamp() at time zone 'Asia/Shanghai')::date as day
  ), month_start as (
    select p_month - (extract(day from p_month)::integer - 1) as day
  ), habits as (
    select e.id, e.record_date,
      case when (e.payload->>'frequency') ~ '^[1-7]$' then (e.payload->>'frequency')::integer else 7 end as frequency
    from public.entries e
    where e.user_id = (select auth.uid()) and e.is_archived = false and e.kind = 'habit'
      and e.id = any(p_habit_ids)
  ), checkins as (
    select e.id, e.parent_id, e.record_date
    from public.entries e join habits h on h.id = e.parent_id
    where e.user_id = (select auth.uid()) and e.is_archived = false and e.kind = 'checkin'
  ), ranked as (
    select c.parent_id, c.record_date,
      max(c.record_date) over (partition by c.parent_id) as latest,
      row_number() over (partition by c.parent_id order by c.record_date desc) as seq
    from checkins c cross join today t
    where c.record_date <= t.day
  ), current_streak as (
    select r.parent_id, count(*) as streak
    from ranked r cross join today t
    where r.latest >= t.day - 1 and r.record_date = r.latest - (r.seq::integer - 1)
    group by r.parent_id
  ), month_range as (
    select h.id, h.frequency, greatest(m.day, h.record_date) as first_day,
      (m.day + interval '1 month')::date - 1 as last_day
    from habits h cross join month_start m
    where m.day is not null and h.record_date < (m.day + interval '1 month')::date
  ), weeks as (
    select r.id, r.frequency, greatest(r.first_day, w.start_day) as first_day,
      least(r.last_day, w.start_day + 6) as last_day
    from month_range r
    cross join lateral (
      select r.first_day - (extract(isodow from r.first_day)::integer - 1) as monday
    ) bounds
    cross join lateral (
      select bounds.monday + n.delta as start_day
      from generate_series(0, r.last_day - bounds.monday, 7) as n(delta)
    ) w
  ), weekly as (
    select w.id, ceil(w.frequency * (w.last_day - w.first_day + 1) / 7.0)::integer as goal, count(c.id) as checks
    from weeks w left join checkins c on c.parent_id = w.id and c.record_date between w.first_day and w.last_day
    group by w.id, w.frequency, w.first_day, w.last_day
  ), monthly as (
    select id, sum(goal) as goal, sum(least(goal, checks)) as completed from weekly group by id
  )
  select coalesce(jsonb_object_agg(h.id, jsonb_build_object(
    'frequency', h.frequency, 'streak', coalesce(s.streak, 0), 'checkinId', c.id,
    'progress', jsonb_build_object('completed', coalesce(m.completed, 0), 'goal', coalesce(m.goal, 0),
      'percent', coalesce(round(m.completed * 100 / nullif(m.goal, 0)), 0))
  )), '{}'::jsonb)
  from habits h left join current_streak s on s.parent_id = h.id left join monthly m on m.id = h.id
  left join checkins c on c.parent_id = h.id and c.record_date = p_selected;
$$;

-- Shared calendar projection for both the calendar markers and its paginated day listing.
create or replace function public.calendar_points_v2(p_from date, p_to date)
returns table (point_day date, row_id uuid, calendar_kind text)
language sql stable security invoker
set search_path = ''
as $$
  select e.record_date, e.id, e.kind::text
  from public.entries e
  where e.user_id = (select auth.uid()) and e.is_archived = false
    and e.kind in ('focus', 'task', 'book', 'exercise', 'movie', 'trip', 'checkin')
    and e.record_date between p_from and p_to
    and (e.kind <> 'task' or e.end_date is distinct from e.record_date)
  union all
  select e.end_date, e.id, case e.kind when 'task' then 'taskDue' when 'book' then 'bookFinished'
      when 'trip' then 'tripEnded' else 'countdown' end
  from public.entries e
  where e.user_id = (select auth.uid()) and e.is_archived = false
    and e.kind in ('task', 'book', 'trip', 'countdown') and e.end_date between p_from and p_to
    and (e.kind not in ('book', 'trip') or e.end_date <> e.record_date);
$$;

create or replace function public.calendar_stats_v2(p_from date, p_to date)
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('date', c.point_day, 'count', c.total) order by c.point_day), '[]'::jsonb)
  from (
    select p.point_day, count(*) as total from public.calendar_points_v2(p_from, p_to) p group by p.point_day
  ) c;
$$;

create or replace function public.calendar_day_v2(p_day date, p_page integer default 1)
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  with points as (select * from public.calendar_points_v2(p_day, p_day)),
  page_rows as (
    select e.*, p.point_day as "calendarDate", p.calendar_kind as "calendarKind"
    from points p join public.entries e on e.id = p.row_id
    where e.user_id = (select auth.uid()) and e.is_archived = false
    order by e.created_at desc, e.id desc, p.calendar_kind
    limit 30 offset ((greatest(coalesce(p_page, 1), 1)::bigint - 1) * 30)
  )
  select jsonb_build_object(
    'total', (select count(*) from points),
    'rows', coalesce((select jsonb_agg(to_jsonb(r) - 'user_id' - 'parent_kind' - 'search_text'
      order by r.created_at desc, r.id desc, r."calendarKind") from page_rows r), '[]'::jsonb)
  );
$$;

-- Transitional RPCs keep already-open v1 screens working with the same v2 result set.
create or replace function public.focus_totals(p_today date, p_week_start date, p_month_start date)
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  select jsonb_object_agg(p.key, (p.value->>'totalSec')::numeric / 60)
  from jsonb_each(public.focus_stats_v2()->'periods') p;
$$;

create or replace function public.dashboard_summary(p_today date, p_month_start date, p_time_zone text)
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  with data as (select public.dashboard_stats_v2() as report)
  select jsonb_build_object(
    'focusMinutes', (d.report#>>'{focus,periods,today,totalSec}')::numeric / 60,
    'checkinCount', d.report->'checkinCount', 'newRecords', d.report->'newRecords',
    'trend', (select jsonb_agg(jsonb_build_object('date', t.entry->'date', 'minutes',
      (t.entry->>'durationSec')::numeric / 60) order by t.ordinal)
      from jsonb_array_elements(d.report#>'{focus,monthTrend}') with ordinality t(entry, ordinal)),
    'recent', (select coalesce(jsonb_agg(t.entry order by t.ordinal), '[]'::jsonb)
      from jsonb_array_elements(d.report->'recent') with ordinality t(entry, ordinal) where t.ordinal <= 8)
  ) from data d;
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
  set is_archived = true
  where user_id = (select auth.uid()) and is_archived = false and record_date < p_before
    and (kind in ('focus', 'exercise', 'movie', 'trip')
      or (kind = 'task' and status = 'completed')
      or (kind = 'book' and status = 'finished'));
  get diagnostics changed = row_count;
  return changed;
end;
$$;

revoke execute on function public.focus_stats_v2(), public.dashboard_stats_v2(integer), public.book_stats_v2(),
  public.exercise_stats_v2(date), public.habit_stats_v2(date,date,uuid[]), public.calendar_points_v2(date,date),
  public.calendar_stats_v2(date,date), public.calendar_day_v2(date,integer) from public, anon, authenticated;
grant execute on function public.focus_stats_v2(), public.dashboard_stats_v2(integer), public.book_stats_v2(),
  public.exercise_stats_v2(date), public.habit_stats_v2(date,date,uuid[]), public.calendar_points_v2(date,date),
  public.calendar_stats_v2(date,date), public.calendar_day_v2(date,integer) to authenticated;

commit;
