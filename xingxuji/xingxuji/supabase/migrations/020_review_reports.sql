begin;

create index if not exists idx_wish_report_created on public.wishlist(user_id,created_at) where not is_archived;
create index if not exists idx_wish_report_fulfilled on public.wishlist(user_id,fulfilled_at) where not is_archived and fulfilled_at is not null;

create function public.review_period(p_start date, p_annual boolean)
returns jsonb language sql stable security invoker set search_path='' as $$
with bounds as (
  select p_start as first_day, (p_start + case when p_annual then interval '1 year' else interval '1 month' end)::date as next_day
), habits as (
  select id,title,record_date,case when payload->>'frequency' ~ '^[1-7]$' then (payload->>'frequency')::int else 7 end as freq
  from public.entries,bounds where user_id=(select auth.uid()) and kind='habit' and not is_archived and record_date<next_day
), rows as (
  select e.kind,e.title,e.record_date,e.parent_id,e.tags,e.duration_sec,e.planned_sec,e.is_completed,e.is_on_time,e.status,
    coalesce(nullif(btrim(e.payload->>'subject'),''),e.tags[1]) as subject,
    coalesce(nullif(btrim(e.payload->>'city'),''),btrim(split_part(e.title,'·',1))) as city,
    case when e.kind='movie' and (e.payload->>'rating') ~ '^[1-5]([.]0+)?$' then (e.payload->>'rating')::numeric end as rating
  from public.entries e,bounds where e.user_id=(select auth.uid()) and not e.is_archived
    and e.record_date>=first_day and e.record_date<next_day and e.kind in ('focus','checkin','book','exercise','movie','trip')
    and (e.kind<>'checkin' or e.parent_id in (select id from habits))
), socials as (
  select record_date,people,tags,cost from public.social_record,bounds where user_id=(select auth.uid())
    and not is_archived and record_date>=first_day and record_date<next_day
), diaries as (
  select entry_date,word_count,mood from public.diary_entry,bounds where user_id=(select auth.uid())
    and not is_archived and entry_date>=first_day and entry_date<next_day
), wishes as (
  select w.id,w.title,w.created_at,w.fulfilled_at,
    w.created_at>=lo and w.created_at<hi as made, coalesce(w.fulfilled_at>=lo and w.fulfilled_at<hi,false) as fulfilled
  from public.wishlist w, (select first_day::timestamp at time zone 'Asia/Shanghai' lo,
    next_day::timestamp at time zone 'Asia/Shanghai' hi from bounds) b
  where w.user_id=(select auth.uid()) and not w.is_archived and
    ((w.created_at>=lo and w.created_at<hi) or (w.fulfilled_at>=lo and w.fulfilled_at<hi))
), days as (
  select first_day+n as d from bounds cross join lateral generate_series(0,next_day-first_day-1) n
), focus_days as (
  select record_date,sum(duration_sec) sec from rows where kind='focus' group by record_date
), buckets as (
  select case when p_annual then date_trunc('month',d::timestamp)::date else d end as day,coalesce(sum(sec),0) sec
  from days left join focus_days on record_date=d group by 1
), goals as (
  select id,sum(ceil(freq*day_count/7.0)) goal from (
    select h.id,h.freq,date_trunc('month',d::timestamp),date_trunc('week',d::timestamp),count(*) day_count
    from habits h join days on d>=h.record_date group by 1,2,3,4
  ) weeks group by id
), rates as (
  select h.id,h.title, round(coalesce(c.hits,0)*100.0/g.goal) as rate from goals g join habits h using(id)
    left join (select parent_id,count(*) hits from rows where kind='checkin' group by parent_id) c on h.id=c.parent_id
), runs as (
  select kind,parent_id,count(*) as len from (
    select kind,parent_id,day-row_number() over(partition by kind,parent_id order by day)::int as island from (
      select kind,parent_id,record_date as day from rows where kind='checkin'
      union all select 'diary',null,entry_date from diaries
    ) dates
  ) islands group by kind,parent_id,island
), events as (
  select record_date as d from rows union all select record_date from socials union all select entry_date from diaries
  union all select (created_at at time zone 'Asia/Shanghai')::date from wishes where made
  union all select (fulfilled_at at time zone 'Asia/Shanghai')::date from wishes where fulfilled
), tags as (
  select tag,count(*) n from (select unnest(tags) tag from rows union all select unnest(tags) from socials) t
  where nullif(btrim(tag),'') is not null group by tag order by n desc,tag collate "C" limit 5
)
select jsonb_build_object(
  'activity',(select count(*) from events),
  'activeDate',(select d from events group by d order by count(*) desc,d limit 1),
  'series',(select jsonb_agg(sec order by day) from buckets),
  'focus',(select jsonb_build_object('count',count(*),'sec',coalesce(sum(duration_sec),0),'days',count(distinct record_date),
    'average',round(sum(duration_sec)::numeric/nullif(count(distinct record_date),0)),
    'longest',max(duration_sec),'rate',round(100.0*count(*) filter(where planned_sec>0 and is_completed)/nullif(count(*) filter(where planned_sec>0),0)),
    'subject',(select subject from rows where kind='focus' and nullif(subject,'') is not null group by subject order by sum(duration_sec) desc,subject collate "C" limit 1))
    from rows where kind='focus'),
  'habit',(select jsonb_build_object('count',count(*),'rate',(select round(avg(rate)) from rates),
    'onTime',round(100.0*count(*) filter(where is_on_time)/nullif(count(*),0)),'streak',(select max(len) from runs where kind='checkin'),
    'best',(select title from rates order by rate desc,title collate "C",id limit 1),
    'least',(select title from rates order by rate,title collate "C",id limit 1)) from rows where kind='checkin'),
  'life',(select jsonb_build_object('book',count(*) filter(where kind='book'),'finishedBooks',count(*) filter(where kind='book' and status='finished'),
    'exercise',count(*) filter(where kind='exercise'),'exerciseSec',coalesce(sum(duration_sec) filter(where kind='exercise'),0),
    'movie',count(*) filter(where kind='movie'),'rating',round(avg(rating),1),'trip',count(*) filter(where kind='trip'),
    'cities',count(distinct city) filter(where kind='trip'),'social',(select count(*) from socials),'cost',(select sum(cost) from socials),
    'person',(select person from socials,unnest(people) person group by person order by count(*) desc,person collate "C" limit 1),
    'topBook',(select title from rows where kind='book' and status='finished' group by title order by count(*) desc,title collate "C" limit 1),
    'topMovie',(select title from rows where rating is not null order by rating desc,title collate "C" limit 1),
    'topCity',(select city from rows where kind='trip' group by city order by count(*) desc,city collate "C" limit 1)) from rows),
  'diary',(select jsonb_build_object('count',count(*),'words',coalesce(sum(word_count),0),'average',round(avg(word_count)),
    'streak',(select max(len) from runs where kind='diary'),'moods',coalesce((select jsonb_object_agg(mood,n) from
    (select mood,count(*) n from diaries where mood is not null group by mood) m),'{}'::jsonb)) from diaries),
  'wish',(select jsonb_build_object('count',count(*),'made',count(*) filter(where made),'fulfilled',count(*) filter(where fulfilled),
    'rate',round(100.0*count(*) filter(where made and fulfilled)/nullif(count(*) filter(where made),0)),
    'titles',coalesce((select jsonb_agg(title order by fulfilled_at desc,id) from
      (select title,fulfilled_at,id from wishes where fulfilled order by fulfilled_at desc,id limit 5) w),'[]'::jsonb)) from wishes),
  'tags',coalesce((select jsonb_agg(jsonb_build_object('name',tag,'count',n) order by n desc,tag collate "C") from tags),'[]'::jsonb)
);
$$;

create function public.review_report(p_start date,p_annual boolean)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare unit text := case when p_annual then 'year' else 'month' end;
  first_day date := date_trunc(unit,p_start::timestamp)::date;
  previous_start date := (first_day - ('1 ' || unit)::interval)::date;
  previous jsonb;
begin
  if first_day is null or p_annual is null then raise exception '请选择报告周期'; end if;
  with entries as (
    select count(*) n,coalesce(sum(e.duration_sec) filter(where e.kind='focus'),0) sec,
      count(*) filter(where e.kind='checkin') checks,count(*) filter(where e.kind in ('book','exercise','movie','trip')) life
    from public.entries e where e.user_id=(select auth.uid()) and not e.is_archived
      and e.record_date>=previous_start and e.record_date<first_day
      and e.kind in ('focus','checkin','book','exercise','movie','trip')
      and (e.kind<>'checkin' or exists (select 1 from public.entries h where h.user_id=e.user_id and h.id=e.parent_id
        and h.kind='habit' and not h.is_archived and h.record_date<first_day))
  ), social as (
    select count(*) n from public.social_record where user_id=(select auth.uid()) and not is_archived
      and record_date>=previous_start and record_date<first_day
  ), diary as (
    select count(*) n from public.diary_entry where user_id=(select auth.uid()) and not is_archived
      and entry_date>=previous_start and entry_date<first_day
  ), bounds as (
    select previous_start::timestamp at time zone 'Asia/Shanghai' lo, first_day::timestamp at time zone 'Asia/Shanghai' hi
  ), wishes as (
    select count(*) filter(where created_at>=lo and created_at<hi) made,
      count(*) filter(where fulfilled_at>=lo and fulfilled_at<hi) fulfilled from public.wishlist,bounds
    where user_id=(select auth.uid()) and not is_archived and
      ((created_at>=lo and created_at<hi) or (fulfilled_at>=lo and fulfilled_at<hi))
  )
  select jsonb_build_object('activity',e.n+s.n+d.n+w.made+w.fulfilled,'focus',e.sec,'habit',e.checks,
    'life',e.life+s.n,'diary',d.n,'wish',w.fulfilled) into previous from entries e,social s,diary d,wishes w;
  return jsonb_build_object('current',public.review_period(first_day,p_annual),'previous',previous);
end;
$$;
revoke all on function public.review_period(date,boolean),public.review_report(date,boolean) from public,anon;
grant execute on function public.review_period(date,boolean),public.review_report(date,boolean) to authenticated;
commit;
