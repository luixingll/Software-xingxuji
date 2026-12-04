begin;

create or replace function public.dashboard_activity_page(p_page integer default 1) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with scope as (
    select (select auth.uid()) as owner, (statement_timestamp() at time zone 'Asia/Shanghai')::date as today
  ), activity as (
    select e.id,e.kind,e.title,e.created_at,e.status,e.duration_sec
      from public.entries e,scope s where e.user_id=s.owner and not e.is_archived and e.record_date=s.today
    union all
    select t.id,'task',t.title,t.created_at,t.status,null from public.tasks t,scope s
      where t.user_id=s.owner and not t.is_archived and t.plan_date=s.today
    union all
    select r.id,'social',r.title,r.created_at,null,null from public.social_record r,scope s
      where r.user_id=s.owner and not r.is_archived and r.record_date=s.today
    union all
    select d.id,'diary','写了一篇日记',d.created_at,null,null from public.diary_entry d,scope s
      where d.user_id=s.owner and not d.is_archived and not d.is_private and d.entry_date=s.today
    union all
    select e.id,'essay',e.title,e.created_at,null,null from public.essay_record e,scope s
      where e.user_id=s.owner and e.deleted_at is null and not e.is_archived and e.record_date=s.today
  ), page as (
    select * from activity order by created_at desc,id desc
    limit 20 offset ((greatest(coalesce(p_page,1),1)::bigint-1)*20)
  )
  select coalesce(jsonb_agg(to_jsonb(page) order by created_at desc,id desc),'[]'::jsonb) from page;
$$;
revoke all on function public.dashboard_activity_page(integer) from public,anon;
grant execute on function public.dashboard_activity_page(integer) to authenticated;
commit;
