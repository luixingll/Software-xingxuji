begin;

create or replace function public.habit_checkin_v4(
  p_habit_id uuid, p_record_date date, p_checked_at timestamptz default null
)
returns jsonb
language plpgsql security invoker
set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  now_at timestamptz := statement_timestamp();
  checked_at timestamptz := coalesce(p_checked_at, now_at);
  shanghai_now timestamp := now_at at time zone 'Asia/Shanghai';
  shanghai_check timestamp := checked_at at time zone 'Asia/Shanghai';
  habit public.entries%rowtype;
  checkin public.entries%rowtype;
  on_time boolean;
begin
  select * into habit from public.entries
    where user_id = owner_id and id = p_habit_id and kind = 'habit' and not is_archived
    for update;
  if not found then
    raise exception '习惯不存在或已归档' using errcode = 'P0002';
  end if;
  if p_record_date is null or p_record_date < habit.record_date or p_record_date > shanghai_now::date then
    raise exception '打卡日期须在习惯建立日和今日之间' using errcode = '22023';
  end if;
  if p_checked_at is not null and (checked_at > now_at or shanghai_check::date <> p_record_date) then
    raise exception '打卡时间须在所选日期，且不能晚于当前时间' using errcode = '22023';
  end if;
  if habit.check_window_start is not null then
    on_time := p_record_date = shanghai_check::date
      and shanghai_check::time between habit.check_window_start and habit.check_window_end;
  end if;

  insert into public.entries (user_id, kind, title, parent_id, record_date, check_time, is_on_time, status,
    check_window_start, check_window_end, created_at, updated_at)
  values (owner_id, 'checkin', habit.title, habit.id, p_record_date, checked_at, on_time,
    case on_time when true then 'on_time' when false then 'late' end,
    habit.check_window_start, habit.check_window_end, now_at, now_at)
  on conflict (user_id, parent_id, record_date) do nothing
  returning * into checkin;

  if not found then
    select * into checkin from public.entries
      where user_id = owner_id and parent_id = habit.id and record_date = p_record_date
        and kind = 'checkin' and not is_archived;
    if not found then
      raise exception '这一天已有归档打卡记录' using errcode = '23505';
    end if;
  end if;
  return to_jsonb(checkin) - 'user_id' - 'parent_kind' - 'search_text';
end;
$$;

create or replace function public.habit_checkin_v3(p_habit_id uuid, p_record_date date)
returns jsonb
language sql security invoker
set search_path = ''
as $$
  select public.habit_checkin_v4(p_habit_id, p_record_date, null::timestamptz)
$$;

revoke execute on function public.habit_checkin_v4(uuid,date,timestamptz) from public, anon;
grant execute on function public.habit_checkin_v4(uuid,date,timestamptz) to authenticated;

commit;
