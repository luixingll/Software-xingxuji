begin;

-- 001 已将各模块存放在 public.entries。原地迁移保留 UUID、关系和 RLS。
alter table public.entries
  add column duration_sec integer,
  add column planned_sec integer,
  add column mode text,
  add column is_completed boolean,
  add column end_reason text,
  add column record_date date,
  add column is_archived boolean,
  add column created_record_date date
    generated always as ((created_at at time zone 'Asia/Shanghai')::date) stored not null;

-- 旧表的 duration 是分钟。超出整数秒范围时中止事务，避免静默截断旧数据。
do $$
begin
  if exists (
    select 1 from public.entries where round(coalesce(duration, 0) * 60) > 2147483647
  ) then
    raise exception '旧记录存在超出整数秒范围的时长，请修正后重试。';
  end if;
end;
$$;

-- 历史修复保留原更新时间，避免影响后续增量合并。
alter table public.entries disable trigger entries_touch_timestamp;
update public.entries
set
  duration_sec = round(coalesce(duration, 0) * 60)::integer,
  planned_sec = 0,
  mode = 'countdown',
  is_completed = kind = 'focus',
  end_reason = case when kind = 'focus' then 'auto' else 'manual' end,
  record_date = case when kind = 'focus' then created_record_date else entry_date end,
  is_archived = archived_at is not null;
alter table public.entries enable trigger entries_touch_timestamp;

alter table public.entries
  alter column duration_sec set default 0,
  alter column duration_sec set not null,
  alter column planned_sec set default 0,
  alter column planned_sec set not null,
  alter column mode set default 'countdown',
  alter column mode set not null,
  alter column is_completed set default false,
  alter column is_completed set not null,
  alter column end_reason set default 'manual',
  alter column end_reason set not null,
  alter column record_date set default ((current_timestamp at time zone 'Asia/Shanghai')::date),
  alter column record_date set not null,
  alter column is_archived set default false,
  alter column is_archived set not null,
  alter column entry_date drop default,
  add constraint entries_duration_nonnegative check (duration_sec >= 0 and planned_sec >= 0),
  add constraint entries_focus_mode_valid check (mode in ('countdown', 'countup')),
  add constraint entries_focus_end_reason_valid check (end_reason in ('auto', 'manual', 'abandoned')),
  add constraint entries_archive_state_consistent check (is_archived = (archived_at is not null)),
  add constraint entries_unique_checkin_date unique (user_id, parent_id, record_date);

-- PostgreSQL 同时移除仅依赖旧分钟列的检查约束和覆盖索引。
alter table public.entries drop column duration;
alter table public.entries
  add column duration_min numeric generated always as (duration_sec::numeric / 60) stored,
  add column duration numeric generated always as (duration_sec::numeric / 60) stored;
comment on column public.entries.duration is '旧客户端读取别名，单位分钟，写入请使用 duration_sec。';
comment on column public.entries.duration_min is '展示用分钟，由 duration_sec 自动换算。';
comment on column public.entries.record_date is 'Asia/Shanghai 业务日期，用于每日筛选和统计。';
comment on column public.entries.created_record_date is '记录在 Asia/Shanghai 的创建日，用于每日新增与动态。';

-- 新写入用 record_date 和 is_archived。过渡期间仍允许旧客户端单独写入 entry_date 或 archived_at。
create or replace function public.normalize_entry_dates_and_archive()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.entry_date is null then
      new.entry_date := new.record_date;
    else
      new.record_date := new.entry_date;
    end if;
    if new.archived_at is not null then
      new.is_archived := true;
    elsif new.is_archived then
      new.archived_at := statement_timestamp();
    end if;
  else
    if new.record_date is distinct from old.record_date then
      new.entry_date := new.record_date;
    elsif new.entry_date is distinct from old.entry_date then
      new.record_date := new.entry_date;
    end if;
    if new.is_archived is distinct from old.is_archived then
      if new.is_archived then
        new.archived_at := coalesce(new.archived_at, statement_timestamp());
      else
        new.archived_at := null;
      end if;
    elsif new.archived_at is distinct from old.archived_at then
      new.is_archived := new.archived_at is not null;
    end if;
  end if;
  return new;
end;
$$;

create trigger entries_normalize_dates_archive before insert or update on public.entries
  for each row execute function public.normalize_entry_dates_and_archive();
revoke execute on function public.normalize_entry_dates_and_archive() from public, anon, authenticated;

-- 统一表的 kind 是模块分区键。组合索引供各模块的日期范围和分页共用。
create index idx_entries_user_kind_archive_date
  on public.entries (user_id, kind, is_archived, record_date desc, id desc);
create index idx_entries_user_record_date
  on public.entries (user_id, record_date desc)
  where is_archived = false;
create index idx_entries_user_created_record_date
  on public.entries (user_id, created_record_date, created_at desc, id desc)
  where is_archived = false;
create index idx_study_user_date
  on public.entries (user_id, record_date desc)
  include (duration_sec, planned_sec, is_completed)
  where kind = 'focus' and is_archived = false;
create index idx_study_user_mode
  on public.entries (user_id, mode, record_date desc)
  include (duration_sec)
  where kind = 'focus' and is_archived = false;

-- 业务模块沿用统一存储的行级权限，视图只提供未归档记录的模块化读取入口。
create view public.study_record with (security_invoker = true) as
  select e.*, e.created_at as create_at from public.entries e
  where kind = 'focus' and is_archived = false;
create view public.habit with (security_invoker = true) as
  select * from public.entries where kind = 'habit' and is_archived = false;
create view public.habit_checkins with (security_invoker = true) as
  select * from public.entries where kind = 'checkin' and is_archived = false;
create view public.book with (security_invoker = true) as
  select * from public.entries where kind = 'book' and is_archived = false;
create view public.sport with (security_invoker = true) as
  select * from public.entries where kind = 'exercise' and is_archived = false;
create view public.movie with (security_invoker = true) as
  select * from public.entries where kind = 'movie' and is_archived = false;
create view public.travel with (security_invoker = true) as
  select * from public.entries where kind = 'trip' and is_archived = false;

revoke all on public.study_record, public.habit, public.habit_checkins, public.book,
  public.sport, public.movie, public.travel from public, anon, authenticated;
grant select on public.study_record, public.habit, public.habit_checkins, public.book,
  public.sport, public.movie, public.travel to authenticated;

commit;
