begin;

-- Existing RPC signatures retain their ACLs. The client and server share a 20-row page contract.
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
    union all
    select s.id, 'social', s.created_at, (to_jsonb(s) - 'user_id') || jsonb_build_object('kind','social')
    from public.social_record s cross join day where s.user_id = (select auth.uid()) and not s.is_archived
      and s.created_at >= (day.today::timestamp at time zone 'Asia/Shanghai')
      and s.created_at < ((day.today + 1)::timestamp at time zone 'Asia/Shanghai')
    union all
    select d.id, 'diary', d.created_at, jsonb_build_object(
      'id',d.id,'kind','diary','title','写了一篇日记','created_at',d.created_at)
    from public.diary_entry d cross join day where d.user_id = (select auth.uid())
      and d.entry_date = day.today and not d.is_archived and not d.is_private
  ), page as (
    select * from events order by created_at desc, id desc
    limit 20 offset ((greatest(coalesce(p_page, 1), 1)::bigint - 1) * 20)
  )
  select jsonb_build_object(
    'focus', public.focus_stats_v2(),
    'checkinCount', (select count(*) from public.entries e cross join day
      where e.user_id = (select auth.uid()) and e.kind = 'checkin' and not e.is_archived and e.record_date = day.today),
    'newRecords', (select count(*) from events where kind in ('book','exercise','movie','trip','social')),
    'recentTotal', (select count(*) from events),
    'recent', coalesce((select jsonb_agg(item order by created_at desc, id desc) from page), '[]')
  );
$$;

create or replace function public.calendar_day_v3(p_day date, p_page integer default 1)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with points as (
    select * from public.calendar_points_v3(p_day, p_day)
  ), page_rows as (
    select p.row_id, p.calendar_kind, p.point_day, coalesce(e.created_at,s.created_at) as created_at,
      case when p.calendar_kind = 'social' then (to_jsonb(s) - 'user_id') || jsonb_build_object('kind','social')
        else to_jsonb(e) - 'user_id' - 'parent_kind' - 'search_text' end as item
    from points p
    left join public.entries e on p.calendar_kind <> 'social' and e.user_id = (select auth.uid()) and e.id = p.row_id and not e.is_archived
    left join public.social_record s on p.calendar_kind = 'social' and s.user_id = (select auth.uid()) and s.id = p.row_id and not s.is_archived
    where e.id is not null or s.id is not null
    order by created_at desc, p.row_id desc, p.calendar_kind
    limit 20 offset ((greatest(coalesce(p_page, 1), 1)::bigint - 1) * 20)
  )
  select jsonb_build_object(
    'total', (select count(*) from points),
    'rows', coalesce((select jsonb_agg(r.item || jsonb_build_object('calendarDate', r.point_day,
      'calendarKind', r.calendar_kind) order by r.created_at desc, r.row_id desc, r.calendar_kind) from page_rows r), '[]')
  );
$$;

create or replace function public.calendar_day_records(p_day date,p_page integer default 1) returns jsonb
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
    limit 20 offset (greatest(coalesce(p_page,1),1)::bigint-1)*20
  )
  select jsonb_build_object('total',(select count(*) from records),'rows',
    coalesce((select jsonb_agg(item order by (kind<>'checkin'),created_at,id) from page),'[]'));
$$;


create function public.calendar_day_record_page(p_day date,p_page integer,p_kinds text[]) returns jsonb
language sql stable security invoker set search_path='' as $$
  with records as (
    select e.id,e.created_at,e.kind,e.title,e.check_time,e.is_on_time,e.status
    from public.entries e
    where e.user_id=(select auth.uid()) and not e.is_archived and e.record_date=p_day
      and e.kind=any(p_kinds) and e.kind in ('checkin','book','exercise','movie','trip')
    union all
    select s.id,s.created_at,'social',s.title,null::timestamptz,null::boolean,null::text
    from public.social_record s
    where s.user_id=(select auth.uid()) and not s.is_archived and s.record_date=p_day and 'social'=any(p_kinds)
  ), page as (
    select id,created_at,kind,title,check_time,is_on_time,status from records
    order by created_at,id limit 20 offset (greatest(coalesce(p_page,1),1)::bigint-1)*20
  )
  select jsonb_build_object('total',(select count(*) from records),'rows',
    coalesce((select jsonb_agg(to_jsonb(p) order by p.created_at,p.id) from page p),'[]'));
$$;
revoke execute on function public.calendar_day_record_page(date,integer,text[]) from public,anon;
grant execute on function public.calendar_day_record_page(date,integer,text[]) to authenticated;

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
    limit 20 offset ((greatest(coalesce(p_page, 1), 1)::bigint - 1) * 20)
  )
  select jsonb_build_object('total', (select count(*) from matching), 'rows', coalesce((
    select jsonb_agg(to_jsonb(t) - 'user_id' || jsonb_build_object('focus_sec', (
      select coalesce(sum(e.duration_sec), 0) from public.entries e
      where e.user_id = t.user_id and e.task_id = t.id and e.kind = 'focus' and not e.is_archived
    )) order by t.plan_date, (t.status = 'done'), case when p_group = 'day' then 0 else case t.priority when 'high' then 0 when 'normal' then 1 else 2 end end, t.created_at, t.id)
    from page_rows t
  ), '[]'));
$$;

create or replace function public.social_overview(p_today date, p_type text default null, p_person text default null,
  p_archived boolean default false, p_month_only boolean default false, p_page integer default 1)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with bounds as (
    select date_trunc('month', p_today::timestamp)::date as month_start,
      (date_trunc('month', p_today::timestamp) + interval '1 month')::date as next_month,
      date_trunc('year', p_today::timestamp)::date as year_start,
      (date_trunc('year', p_today::timestamp) + interval '1 year')::date as next_year
  ), person_records as (
    select s.* from public.social_record s where s.user_id = (select auth.uid()) and s.is_archived = p_archived
      and (p_person is null or s.people @> array[p_person])
  ), filtered as (
    select * from person_records where p_type is null or type = p_type
  ), listing as (
    select f.* from filtered f cross join bounds b
    where not p_month_only or f.record_date >= b.month_start and f.record_date < b.next_month
  ), page_rows as (
    select * from listing order by record_date desc, created_at desc, id desc
    limit 20 offset ((greatest(coalesce(p_page, 1), 1)::bigint - 1) * 20)
  ), totals as (
    select count(*) filter (where f.record_date >= b.month_start and f.record_date < b.next_month) monthly_count,
      sum(f.cost) filter (where f.record_date >= b.month_start and f.record_date < b.next_month) monthly_cost,
      sum(f.cost) filter (where f.record_date >= b.year_start and f.record_date < b.next_year) yearly_cost
    from filtered f cross join bounds b
  ), meetings as (
    select count(*) meeting_count, max(p.record_date) last_meeting from person_records p cross join bounds b
    where p_person is not null and p.type in ('meal','meet') and p.record_date >= b.year_start and p.record_date < b.next_year
  ), frequent as (
    select n.name, count(*) count from filtered f cross join bounds b cross join lateral unnest(f.people) n(name)
    where f.record_date >= b.year_start and f.record_date < b.next_year
    group by n.name order by count desc, n.name collate "C" limit 3
  )
  select jsonb_build_object(
    'total', (select count(*) from listing),
    'rows', coalesce((select jsonb_agg((to_jsonb(r)-'user_id') || jsonb_build_object('kind','social')
      order by r.record_date desc, r.created_at desc, r.id desc) from page_rows r), '[]'),
    'monthlyCount', t.monthly_count, 'monthlyCost', t.monthly_cost, 'yearlyCost', t.yearly_cost,
    'meetingCount', m.meeting_count, 'lastMeeting', m.last_meeting,
    'topPeople', coalesce((select jsonb_agg(to_jsonb(f) order by f.count desc, f.name collate "C") from frequent f), '[]')
  ) from totals t cross join meetings m;
$$;

create or replace function public.focus_history_groups(
  p_from date, p_to date, p_query text, p_archived boolean, p_page integer default 1
)
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  with sessions as (
    select e.id, btrim(e.title) as title, e.record_date, e.created_at, e.duration_sec, e.notes,
      coalesce(labels.tags, array_remove(array[nullif(btrim(e.payload->>'subject'), '')], null)) as tags
    from public.entries e
    left join lateral (
      select array_agg(label order by label collate "C") as tags
      from (
        select distinct btrim(tag) as label
        from unnest(e.tags) as t(tag)
        where btrim(tag) <> ''
      ) normalized_labels
    ) labels on true
    where e.user_id = (select auth.uid()) and e.kind = 'focus'
      and e.is_archived = coalesce(p_archived, false)
      and (p_from is null or e.record_date >= p_from)
      and (p_to is null or e.record_date <= p_to)
  ), groups as (
    select title, tags, sum(duration_sec) as duration_sec,
      max(record_date) as record_date, max(created_at) as latest_created_at
    from sessions
    group by title, tags
    having coalesce(btrim(p_query), '') = ''
      or bool_or(strpos(lower(concat_ws(' ', title, array_to_string(tags, ' '), notes)), lower(btrim(p_query))) > 0)
  ), page as (
    select * from groups
    order by record_date desc, latest_created_at desc, title collate "C", tags collate "C"
    limit 20 offset (greatest(coalesce(p_page, 1), 1)::bigint - 1) * 20
  )
  select jsonb_build_object(
    'total', (select count(*) from groups),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'title', g.title, 'tags', g.tags, 'duration_sec', g.duration_sec, 'record_date', g.record_date,
        'is_archived', coalesce(p_archived, false), 'sessions', details.sessions
      ) order by g.record_date desc, g.latest_created_at desc, g.title collate "C", g.tags collate "C")
      from page g
      cross join lateral (
        select jsonb_agg(jsonb_build_object(
          'id', s.id, 'notes', s.notes, 'record_date', s.record_date, 'created_at', s.created_at
        ) order by s.record_date, s.created_at, s.id) as sessions
        from sessions s
        where s.title = g.title and s.tags = g.tags
      ) details
    ), '[]'::jsonb)
  );
$$;

create or replace function public.diary_overview(p_today date,p_month date,p_query text default '',p_filter text default 'all',
  p_page integer default 1,p_archive_page integer default null)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with params as (
    select (select auth.uid()) owner, lower(left(btrim(coalesce(p_query,'')),100)) term,
      date_trunc('month',p_today::timestamp)::date current_month,
      date_trunc('month',p_month::timestamp)::date viewed_month
  ), matched as (
    select d.id,d.entry_date,d.title,d.mood,d.weather,d.images,d.tags,d.word_count,d.is_archived,d.updated_at,
      case when p.term = '' then 0 else strpos(lower(d.content),p.term) end hit
    from public.diary_entry d cross join params p where d.user_id = p.owner
      and (p_filter <> 'photos' or d.images <> '[]')
      and (p_filter <> 'tags' or cardinality(d.tags) > 0)
      and (p.term = '' or strpos(lower(coalesce(d.title,'')),p.term) > 0 or strpos(lower(d.content),p.term) > 0)
  ), selected as (
    (select m.* from matched m where not m.is_archived order by m.entry_date desc
      limit(case when p_page is null then 0 else 20 end) offset ((greatest(coalesce(p_page,1),1)::bigint-1)*20))
    union all
    (select m.* from matched m where m.is_archived order by m.entry_date desc
      limit(case when p_archive_page is null then 0 else 20 end)
      offset ((greatest(coalesce(p_archive_page,1),1)::bigint-1)*20))
  ), cards as (
    select s.is_archived,s.entry_date,
      (to_jsonb(s) - 'hit') || jsonb_build_object('excerpt',
        (case when s.hit > 21 then '…' else '' end)
        || substring(d.content from greatest(s.hit - 20,1) for 58)
        || (case when char_length(d.content) >= greatest(s.hit - 20,1) + 58 then '…' else '' end)
      ) item
    from selected s join public.diary_entry d on d.id = s.id
  ), totals as (
    select count(*) filter (where not is_archived) active,count(*) filter (where is_archived) archived from matched
  ), stats as (
    select count(*) filter (where d.entry_date >= p.current_month and d.entry_date < p.current_month + interval '1 month') monthly,
      count(*) total,coalesce(sum(d.word_count),0) words
    from public.diary_entry d cross join params p where d.user_id = p.owner and not d.is_archived
  )
  select jsonb_build_object(
    'today',(select jsonb_build_object('id',d.id,'word_count',d.word_count,'is_archived',d.is_archived)
      from public.diary_entry d cross join params p where d.user_id = p.owner and d.entry_date = p_today),
    'dates',coalesce((select jsonb_agg(d.entry_date order by d.entry_date) from public.diary_entry d cross join params p
      where d.user_id = p.owner and not d.is_archived
        and d.entry_date >= p.viewed_month and d.entry_date < p.viewed_month + interval '1 month'),'[]'),
    'active',jsonb_build_object('total',t.active,'rows',coalesce((select jsonb_agg(c.item order by c.entry_date desc) from cards c where not c.is_archived),'[]')),
    'archived',jsonb_build_object('total',t.archived,'rows',coalesce((select jsonb_agg(c.item order by c.entry_date desc) from cards c where c.is_archived),'[]')),
    'stats',jsonb_build_object('monthly',s.monthly,'streak',public.diary_streak(p_today),'total',s.total,'words',s.words)
  ) from totals t cross join stats s;
$$;

create or replace function public.wishlist_overview(p_today date,p_category text default null,p_pages jsonb default '{}')
returns jsonb language sql stable security invoker set search_path = '' as $$
  with wishes as (
    select w.*, case
      when w.is_archived then 'archived'
      when w.status = 'fulfilled' then 'fulfilled'
      when w.time_type = 'someday' then 'someday'
      when w.target_month < to_char(p_today,'YYYY-MM') then 'past'
      else 'upcoming' end group_key
    from public.wishlist w where w.user_id = (select auth.uid())
  ), ranked as (
    select w.*, row_number() over (partition by group_key order by
      case when group_key = 'upcoming' then target_month end asc,
      case when group_key = 'past' then target_month end desc,
      case when group_key = 'fulfilled' then fulfilled_at end desc,
      created_at desc, id desc) list_position
    from wishes w where p_category is null or w.category = p_category
  ), totals as (
    select group_key,count(*) total from ranked group by group_key
  ), shown as (
    select r.group_key, r.list_position,
      (to_jsonb(r) - 'user_id' - 'group_key' - 'list_position') || jsonb_build_object(
        'latestContent',feeling.content,'latestPhotos',coalesce(photos.image_urls,'[]')
      ) item
    from ranked r
    left join lateral (
      select l.content from public.wishlist_logs l where l.wish_id = r.id and l.content <> ''
      order by l.created_at desc,l.id desc limit 1
    ) feeling on true
    left join lateral (
      select l.image_urls from public.wishlist_logs l where l.wish_id = r.id and l.image_urls <> '[]'
      order by l.created_at desc,l.id desc limit 1
    ) photos on true
    where r.list_position between greatest(coalesce((p_pages->>r.group_key)::bigint,0),0) * 20 - 19
      and greatest(coalesce((p_pages->>r.group_key)::bigint,0),0) * 20
  ), pages as (
    select group_key, jsonb_agg(item order by list_position) rows from shown group by group_key
  ), eligible as (
    select count(*) count, min(id::text) first_id from wishes
    where status = 'pending' and time_type = 'someday' and not is_archived
  )
  select jsonb_build_object(
    'stats', (select jsonb_build_object(
      'total',count(*), 'fulfilled',count(*) filter (where status = 'fulfilled'),
      'categories',jsonb_build_object('想做',count(*) filter (where category = '想做'),
        '想去',count(*) filter (where category = '想去'),'想拥有',count(*) filter (where category = '想拥有')),
      'randomCount',(select count from eligible),
      'onlyRandomId',(select case when count = 1 then first_id end from eligible)
    ) from wishes),
    'groups',coalesce((select jsonb_object_agg(t.group_key,jsonb_build_object('total',t.total,'rows',coalesce(p.rows,'[]')))
      from totals t left join pages p using(group_key)),'{}')
  );
$$;

create index if not exists diary_owner_archive_date_desc on public.diary_entry(user_id,is_archived,entry_date desc);
create index if not exists wish_owner_created_desc on public.wishlist(user_id,created_at desc,id desc);
create index if not exists wish_log_owner_created_desc on public.wishlist_logs(user_id,wish_id,created_at desc,id desc);

create function public.stat_summary_for_range(p_from date,p_to date) returns jsonb
language sql stable security invoker set search_path='' as $$
  with modules(name,kind) as (values ('study_record','focus'),('book_record','book'),('sport_record','exercise'),
    ('movie_record','movie'),('travel_record','trip'),('habit','habit'),('habit_checkins','checkin'),('events','countdown')),
  kinds as (
    select m.name,count(e.id) as count,coalesce(sum(e.duration_sec),0) as seconds
    from modules m left join public.entries e on e.kind=m.kind and e.user_id=(select auth.uid())
      and not e.is_archived and e.record_date between p_from and p_to group by m.name
  ), counts as (
    select name,count,seconds from kinds
    union all select 'tasks',count(*),0 from public.tasks where user_id=(select auth.uid()) and not is_archived and plan_date between p_from and p_to
    union all select 'diary_entry',count(*),0 from public.diary_entry where user_id=(select auth.uid()) and not is_archived and entry_date between p_from and p_to
    union all select 'social_record',count(*),0 from public.social_record where user_id=(select auth.uid()) and not is_archived and record_date between p_from and p_to
    union all select 'wishlist',count(*),0 from public.wishlist where user_id=(select auth.uid()) and not is_archived and
      (created_at at time zone 'Asia/Shanghai')::date between p_from and p_to
    union all select 'wishlist_logs',count(*),0 from public.wishlist_logs where user_id=(select auth.uid()) and
      (created_at at time zone 'Asia/Shanghai')::date between p_from and p_to
    union all select 'contacts',0,0
  )
  select jsonb_object_agg(name,jsonb_build_object('count',count,'seconds',seconds)) from counts;
$$;
revoke execute on function public.stat_summary_for_range(date,date) from public,anon;
grant execute on function public.stat_summary_for_range(date,date) to authenticated;
commit;
