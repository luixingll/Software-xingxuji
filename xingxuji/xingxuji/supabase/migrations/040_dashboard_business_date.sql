begin;

create or replace function public.dashboard_stats_v3(p_page integer default 1) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with day as (select (statement_timestamp() at time zone 'Asia/Shanghai')::date as today),
  events as (
    select e.id, e.kind, e.created_at, to_jsonb(e) - 'user_id' - 'parent_kind' - 'search_text' as item
    from public.entries e cross join day where e.user_id = (select auth.uid()) and not e.is_archived and e.record_date = day.today
    union all
    select t.id, 'task', t.created_at, public.task_backup_row(t)
    from public.tasks t cross join day where t.user_id = (select auth.uid()) and not t.is_archived
      and t.plan_date = day.today
    union all
    select s.id, 'social', s.created_at, (to_jsonb(s) - 'user_id') || jsonb_build_object('kind','social')
    from public.social_record s cross join day where s.user_id = (select auth.uid()) and not s.is_archived
      and s.record_date = day.today
    union all
    select d.id, 'diary', d.created_at, jsonb_build_object(
      'id',d.id,'kind','diary','title','写了一篇日记','created_at',d.created_at)
    from public.diary_entry d cross join day where d.user_id = (select auth.uid())
      and d.entry_date = day.today and not d.is_archived and not d.is_private
    union all
    select e.id,'essay',e.created_at,jsonb_build_object('id',e.id,'kind','essay','title',e.title,'created_at',e.created_at)
    from public.essay_record e cross join day where e.user_id=(select auth.uid()) and e.deleted_at is null and not e.is_archived
      and e.record_date = day.today
  ), page as (
    select * from events order by created_at desc, id desc
    limit 20 offset ((greatest(coalesce(p_page, 1), 1)::bigint - 1) * 20)
  )
  select jsonb_build_object(
    'focus', public.focus_stats_v2(),
    'checkinCount', (select count(*) from public.entries e cross join day
      where e.user_id = (select auth.uid()) and e.kind = 'checkin' and not e.is_archived and e.record_date = day.today),
    'newRecords', (select count(*) from events where kind in ('book','exercise','movie','trip','social','essay')),
    'recentTotal', (select count(*) from events),
    'recent', coalesce((select jsonb_agg(item order by created_at desc, id desc) from page), '[]')
  );
$$;

commit;
