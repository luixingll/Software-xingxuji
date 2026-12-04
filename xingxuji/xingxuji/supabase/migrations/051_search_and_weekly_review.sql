begin;

create view public.owned_record_lookup with (security_invoker=true) as
  select e.id,e.kind,e.title,e.record_date as day,e.created_at,e.is_archived,coalesce(e.notes,'') as body,
    concat_ws(' ',e.notes,array_to_string(e.tags,' '),e.payload->>'subject',e.payload->>'author',e.payload->>'director',
      e.payload->>'city',e.payload->>'destination',e.payload->>'companions',e.payload->>'review',e.payload->>'itinerary') as searchable
  from public.entries e where e.user_id=(select auth.uid())
    and e.kind in ('focus','habit','checkin','countdown','book','exercise','movie','trip')
  union all
  select t.id,'task',t.title,coalesce(t.plan_date,(t.created_at at time zone 'Asia/Shanghai')::date),t.created_at,t.is_archived,
    coalesce(t.note,''),concat_ws(' ',t.note,t.subject) from public.tasks t where t.user_id=(select auth.uid())
  union all
  select e.id,'essay',e.title,e.record_date,e.created_at,e.is_archived,e.content,concat_ws(' ',e.content,e.tags::text)
  from public.essay_record e where e.user_id=(select auth.uid()) and e.deleted_at is null
  union all
  select s.id,'social',s.title,s.record_date,s.created_at,s.is_archived,s.content,
    concat_ws(' ',s.content,s.feeling,s.location,array_to_string(s.tags,' '),array_to_string(s.people,' '))
  from public.social_record s where s.user_id=(select auth.uid())
  union all
  select d.id,'diary',coalesce(nullif(d.title,''),'日记'),d.entry_date,d.created_at,d.is_archived,d.content,
    concat_ws(' ',d.content,d.tags::text) from public.diary_entry d where d.user_id=(select auth.uid()) and not d.is_private
  union all
  select w.id,'wish',w.title,(w.created_at at time zone 'Asia/Shanghai')::date,w.created_at,w.is_archived,w.description,
    concat_ws(' ',w.description,w.fulfilled_note,w.category) from public.wishlist w where w.user_id=(select auth.uid());
revoke all on public.owned_record_lookup from public,anon;
grant select on public.owned_record_lookup to authenticated;

create function public.search_owned_records(p_term text,p_kind text default null,p_year integer default null,p_page integer default 1)
returns jsonb language sql stable security invoker set search_path='' as $$
  with criteria as (select lower(left(btrim(p_term),100)) as term,
    case when p_year between 1900 and 9998 then make_date(p_year,1,1) end as first,
    case when p_year between 1900 and 9998 then make_date(p_year+1,1,1) end as finish),
  matches as (select r.id,r.kind,r.title,r.day,r.is_archived,r.created_at,
    substring(coalesce(r.body,'') from greatest(1,strpos(lower(coalesce(r.body,'')),c.term)-25) for 140) as snippet,
    (strpos(lower(r.title),c.term)>0) as title_match
    from public.owned_record_lookup r cross join criteria c
    where c.term<>'' and (p_kind is null or r.kind=p_kind)
      and (c.first is null or (r.day>=c.first and r.day<c.finish))
      and (strpos(lower(r.title),c.term)>0 or strpos(lower(r.searchable),c.term)>0)
    order by title_match desc,r.day desc,r.created_at desc,r.kind,r.id desc
    limit 21 offset ((greatest(coalesce(p_page,1),1)::bigint-1)*20))
  select coalesce(jsonb_agg(to_jsonb(m)-'title_match'-'created_at'
    order by title_match desc,day desc,created_at desc,kind,id desc),'[]') from matches m;
$$;

create table public.weekly_review_notes (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  week_start date not null check (extract(isodow from week_start)=1),
  plan text not null default '' check (char_length(plan)<=300),
  picks jsonb not null default '[]'
    check (jsonb_typeof(picks)='array' and jsonb_array_length(picks)<=3),
  task_id uuid,
  updated_at timestamptz not null default statement_timestamp(),
  primary key (user_id,week_start),
  foreign key (user_id,task_id) references public.tasks(user_id,id) on delete set null (task_id)
);
alter table public.weekly_review_notes enable row level security;
revoke all on public.weekly_review_notes from public,anon,authenticated;
grant select,insert,update on public.weekly_review_notes to authenticated;
create policy weekly_review_owner on public.weekly_review_notes for all to authenticated
  using (user_id=(select auth.uid())) with check (user_id=(select auth.uid()));
create index if not exists tasks_completed_review on public.tasks(user_id,completed_at desc) where status='done';

create function public.weekly_review(p_start date) returns jsonb
language sql stable security invoker set search_path='' as $$
  with scope as (
    select (select auth.uid()) as owner, p_start as first,
    least(p_start+7,(statement_timestamp() at time zone 'Asia/Shanghai')::date+1) as finish
    where extract(isodow from p_start)=1
  ), done as (
    select t.id,t.title,'task' as kind,(t.completed_at at time zone 'Asia/Shanghai')::date as day,t.completed_at
    from public.tasks t,scope s where t.user_id=s.owner and t.status='done'
      and t.completed_at >= (s.first::timestamp at time zone 'Asia/Shanghai')
      and t.completed_at < (s.finish::timestamp at time zone 'Asia/Shanghai')
  ), focus as (
    select e.id,e.title,'focus' as kind,e.record_date as day,e.duration_sec,e.created_at from public.entries e,scope s
    where e.user_id=s.owner and e.kind='focus' and e.record_date>=s.first and e.record_date<s.finish and not e.is_archived
  ), habits as (
    select h.id,h.title,'habit' as kind,
      case when h.payload->>'frequency' ~ '^[1-7]$' then (h.payload->>'frequency')::int else 7 end as goal,
      checked.hits,checked.days
    from public.entries h cross join scope s
    cross join lateral (select count(distinct c.record_date) as hits,array_agg(distinct c.record_date order by c.record_date) as days
      from public.entries c where c.user_id=s.owner and c.kind='checkin' and c.parent_id=h.id and not c.is_archived
        and c.record_date>=s.first and c.record_date<s.finish) checked
    where h.user_id=s.owner and h.kind='habit' and not h.is_archived and h.record_date<s.finish
    order by hits desc,h.title,h.id limit 40
  ), candidates as (
    select r.id,r.kind,r.title,r.day,r.created_at from public.owned_record_lookup r,scope s
    where r.kind in ('book','exercise','movie','trip','social','essay') and not r.is_archived and r.day>=s.first and r.day<s.finish
    order by r.day desc,r.created_at desc,r.id desc limit 24
  ), notes as (
    select n.week_start,n.plan,n.picks,n.task_id,t.status as task_status from public.weekly_review_notes n
      join scope s on n.user_id=s.owner and n.week_start in (s.first,s.first-7)
      left join public.tasks t on t.id=n.task_id and t.user_id=n.user_id
  ), saved_records as (
    select r.id,r.kind,r.title,r.day from public.owned_record_lookup r,scope s
      join notes n on n.week_start=s.first
    where r.kind in ('book','exercise','movie','trip','social','essay') and r.day>=s.first and r.day<s.finish
      and n.picks @> jsonb_build_array(jsonb_build_object('id',r.id,'kind',r.kind))
  )
  select jsonb_build_object(
    'taskCount',(select count(*) from done),
    'tasks',coalesce((select jsonb_agg(to_jsonb(d)-'completed_at' order by completed_at desc,id desc)
      from (select * from done order by completed_at desc,id desc limit 20) d),'[]'),
    'focusCount',(select count(*) from focus),
    'focusSeconds',(select coalesce(sum(duration_sec),0) from focus),
    'focus',coalesce((select jsonb_agg(to_jsonb(f)-'created_at' order by day desc,created_at desc,id desc)
      from (select * from focus order by day desc,created_at desc,id desc limit 20) f),'[]'),
    'habits',coalesce((select jsonb_agg(to_jsonb(h) order by hits desc,title,id) from habits h),'[]'),
    'candidates',coalesce((select jsonb_agg(to_jsonb(c)-'created_at' order by day desc,created_at desc,id desc) from candidates c),'[]'),
    'selected',coalesce((select jsonb_agg(to_jsonb(r)) from saved_records r),'[]'),
    'note',(select to_jsonb(n) from notes n where week_start=p_start),
    'previous',(select to_jsonb(n) from notes n where week_start=p_start-7));
$$;

create function public.weekly_plan_task(p_start date,p_date date,p_plan text,p_picks jsonb)
returns uuid language plpgsql security invoker set search_path='' as $$
declare owner uuid := auth.uid(); task uuid;
begin
  if owner is null or p_start is null or p_date is null or extract(isodow from p_start)<>1
      or p_date not between p_start+7 and p_start+13 or nullif(btrim(p_plan),'') is null then
    raise exception '请选择下周的计划日期并填写计划';
  end if;
  insert into public.weekly_review_notes(user_id,week_start,plan,picks) values(owner,p_start,btrim(p_plan),p_picks)
    on conflict(user_id,week_start) do update set plan=excluded.plan,picks=excluded.picks,updated_at=statement_timestamp()
    returning task_id into task;
  if task is null then
    insert into public.tasks(user_id,title,plan_date) values(owner,btrim(p_plan),p_date) returning id into task;
    update public.weekly_review_notes set task_id=task where user_id=owner and week_start=p_start;
  end if;
  return task;
end;
$$;

revoke all on function public.search_owned_records(text,text,integer,integer),public.weekly_review(date),
  public.weekly_plan_task(date,date,text,jsonb) from public,anon;
grant execute on function public.search_owned_records(text,text,integer,integer),public.weekly_review(date),
  public.weekly_plan_task(date,date,text,jsonb) to authenticated;
commit;
