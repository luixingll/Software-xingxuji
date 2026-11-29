begin;

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 300),
  subject text,
  plan_date date not null default ((statement_timestamp() at time zone 'Asia/Shanghai')::date),
  status text not null default 'pending' check (status in ('pending', 'done')),
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high')),
  note text,
  linked_study_id uuid,
  completed_at timestamptz,
  is_archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, id),
  foreign key (user_id, linked_study_id) references public.entries (user_id, id) on delete set null (linked_study_id),
  check ((status = 'done') = (completed_at is not null))
);
create index idx_tasks_user_date on public.tasks(user_id, plan_date, status);
create index idx_tasks_user_status on public.tasks(user_id, status, is_archived);
create index idx_tasks_user_study on public.tasks(user_id, linked_study_id) where linked_study_id is not null;

alter table public.tasks enable row level security;
revoke all on public.tasks from public, anon, authenticated;
grant select, insert, update, delete on public.tasks to authenticated;
create policy tasks_select_own on public.tasks for select to authenticated using (user_id = (select auth.uid()));
create policy tasks_insert_own on public.tasks for insert to authenticated with check (user_id = (select auth.uid()));
create policy tasks_update_own on public.tasks for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy tasks_delete_own on public.tasks for delete to authenticated using (user_id = (select auth.uid()));

-- Legacy deadlines are the closest equivalent to a plan date. Preserve IDs and archive state.
insert into public.tasks(id, user_id, title, subject, plan_date, status, priority, note, completed_at, is_archived, created_at, updated_at)
select id, user_id, title, coalesce(nullif(payload->>'subject', ''), array_to_string(tags, '、')),
  coalesce(end_date, record_date), case status when 'completed' then 'done' else 'pending' end,
  case when payload->>'priority' in ('low', 'normal', 'high') then payload->>'priority' else 'normal' end,
  notes, case when status = 'completed' then updated_at end, is_archived, created_at, updated_at
from public.entries where kind = 'task';
delete from public.entries where kind = 'task';
alter table public.entries add constraint entries_tasks_use_shared_table check (kind <> 'task');

alter table public.entries
  add column task_id uuid,
  add constraint entries_task_focus_only check (task_id is null or kind = 'focus'),
  add constraint entries_task_owner_fk foreign key (user_id, task_id) references public.tasks(user_id, id) on delete set null (task_id);
create index idx_focus_task on public.entries(user_id, task_id) include (duration_sec, is_archived) where task_id is not null;

create function public.prepare_task() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  new.title := btrim(new.title);
  if new.status = 'done' then
    new.completed_at := coalesce(new.completed_at, statement_timestamp());
  else
    new.completed_at := null;
  end if;
  if tg_op = 'UPDATE' and new.updated_at is not distinct from old.updated_at then
    new.updated_at := statement_timestamp();
  end if;
  if new.linked_study_id is not null and not exists (
    select 1 from public.entries e where e.user_id = new.user_id and e.id = new.linked_study_id and e.task_id = new.id
  ) then raise exception '该专注记录未关联此任务'; end if;
  return new;
end;
$$;
create trigger tasks_prepare before insert or update on public.tasks for each row execute function public.prepare_task();

create function public.validate_focus_task() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  -- A task may have been deleted in another tab while the timer was running.
  if new.task_id is not null and not exists (
    select 1 from public.tasks t where t.user_id = new.user_id and t.id = new.task_id for key share
  ) then new.task_id := null; end if;
  return new;
end;
$$;
create trigger focus_task_available before insert or update of task_id on public.entries for each row execute function public.validate_focus_task();

create function public.remember_linked_study() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op <> 'INSERT' and old.task_id is not null and (tg_op = 'DELETE' or old.task_id is distinct from new.task_id) then
    update public.tasks t set linked_study_id = (
      select e.id from public.entries e where e.user_id = old.user_id and e.task_id = old.task_id
      order by e.created_at desc, e.id desc limit 1
    ) where t.user_id = old.user_id and t.id = old.task_id;
  end if;
  if tg_op <> 'DELETE' and new.task_id is not null then
    update public.tasks t set linked_study_id = (
      select e.id from public.entries e where e.user_id = new.user_id and e.task_id = new.task_id
      order by e.created_at desc, e.id desc limit 1
    ) where t.user_id = new.user_id and t.id = new.task_id;
  end if;
  return null;
end;
$$;
create trigger focus_remember_task after insert or update of task_id or delete on public.entries for each row
  execute function public.remember_linked_study();

create function public.task_calendar_marks(p_from date, p_to date) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(m) order by date), '[]') from (
    select plan_date as date, count(*) as total, count(*) filter (where status = 'pending') as pending
    from public.tasks where user_id = (select auth.uid()) and not is_archived and plan_date between p_from and p_to
    group by plan_date
  ) m;
$$;

create function public.task_page(p_group text, p_date date, p_page integer default 1) returns jsonb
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
    order by m.plan_date, (m.status = 'done'), case m.priority when 'high' then 0 when 'normal' then 1 else 2 end, m.created_at, m.id
    limit 30 offset ((greatest(coalesce(p_page, 1), 1)::bigint - 1) * 30)
  )
  select jsonb_build_object('total', (select count(*) from matching), 'rows', coalesce((
    select jsonb_agg(to_jsonb(t) - 'user_id' || jsonb_build_object('focus_sec', (
      select coalesce(sum(e.duration_sec), 0) from public.entries e
      where e.user_id = t.user_id and e.task_id = t.id and e.kind = 'focus' and not e.is_archived
    )) order by t.plan_date, (t.status = 'done'), case t.priority when 'high' then 0 when 'normal' then 1 else 2 end, t.created_at, t.id)
    from page_rows t
  ), '[]'));
$$;

revoke execute on function public.prepare_task(), public.validate_focus_task(), public.remember_linked_study(),
  public.task_calendar_marks(date,date), public.task_page(text,date,integer) from public, anon, authenticated;
grant execute on function public.task_calendar_marks(date,date), public.task_page(text,date,integer) to authenticated;

commit;
