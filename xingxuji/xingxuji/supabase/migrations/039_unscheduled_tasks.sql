begin;

alter table public.tasks alter column plan_date drop not null;

create or replace function public.task_page(p_group text, p_date date, p_page integer default 1) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with matching as (
    select * from public.tasks t where t.user_id = (select auth.uid()) and case p_group
      when 'day' then not t.is_archived and t.plan_date = p_date
      when 'today' then not t.is_archived and t.status = 'pending' and t.plan_date = p_date
      when 'overdue' then not t.is_archived and t.status = 'pending' and t.plan_date < p_date
      when 'future' then not t.is_archived and t.status = 'pending' and (t.plan_date > p_date or t.plan_date is null)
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

commit;
