begin;

-- Important days retain their existing rows (entries.kind = 'countdown').
-- The existing mode column already defaults to countdown and accepts countdown/countup.
alter table public.entries
  add column type text not null default 'other',
  add column repeat_type text not null default 'none',
  add constraint entries_important_day_type check (type = 'other' or (kind = 'countdown' and type in ('exam', 'anniversary', 'birthday', 'festival'))),
  add constraint entries_important_day_repeat check (
    repeat_type = 'none' or (repeat_type = 'yearly' and kind = 'countdown' and mode = 'countdown')
  );
create index idx_important_days_user_mode_archived on public.entries(user_id, mode, is_archived)
  where kind = 'countdown';

create function public.important_day_anniversary(p_anchor date, p_year integer) returns date
language sql immutable strict security invoker set search_path = '' as $$
  select make_date(p_year, extract(month from p_anchor)::integer,
    case when extract(month from p_anchor) = 2 and extract(day from p_anchor) = 29
      and (p_year % 4 <> 0 or (p_year % 100 = 0 and p_year % 400 <> 0)) then 28
      else extract(day from p_anchor)::integer end);
$$;

create function public.important_day_page(p_today date, p_archived boolean, p_group text, p_page integer default 1)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with matches as (
    select id, title, end_date, mode, type, repeat_type, notes, is_archived
    from public.entries where user_id = (select auth.uid()) and kind = 'countdown' and is_archived = p_archived
      and end_date is not null
  ), candidates as (
    select m.*, case when m.mode = 'countdown' and m.repeat_type = 'yearly' and m.end_date < p_today
      then public.important_day_anniversary(m.end_date, extract(year from p_today)::integer)
      else m.end_date end as occurrence
    from matches m
  ), effective as (
    select c.*, case when c.mode = 'countdown' and c.repeat_type = 'yearly' and c.occurrence < p_today
      then public.important_day_anniversary(c.end_date, extract(year from p_today)::integer + 1)
      else c.occurrence end as display_date from candidates c
  ), ranked as (
    select e.*, case when display_date = p_today then 0 when mode = 'countup' then 2
      when display_date < p_today then 3 else 1 end as position_group
    from effective e
  ), filtered as (
    select * from ranked where p_group = 'all' or (p_group = 'current' and position_group < 3)
      or (p_group = 'past' and position_group = 3)
  ), ordered as (
    select f.*, row_number() over (order by position_group,
      case when position_group = 3 then p_today - display_date else display_date - p_today end, mode, id) as position
    from filtered f
  ), page_rows as (
    select * from ordered order by position limit 30 offset ((greatest(coalesce(p_page, 1), 1)::bigint - 1) * 30)
  )
  select jsonb_build_object('total', (select count(*) from filtered), 'rows', coalesce((
    select jsonb_agg(to_jsonb(p) - 'occurrence' - 'display_date' - 'position_group' - 'position' order by position)
    from page_rows p), '[]'));
$$;

revoke execute on function public.important_day_page(date,boolean,text,integer), public.important_day_anniversary(date,integer)
  from public, anon, authenticated;
grant execute on function public.important_day_page(date,boolean,text,integer), public.important_day_anniversary(date,integer)
  to authenticated;

-- Keep the same backup version and carry the additional fields on the existing countdown group.
alter function public.export_records_backup() rename to export_without_important_day_fields;
alter function public.import_records_backup(jsonb) rename to import_without_important_day_fields;

create function public.export_records_backup() returns jsonb
language sql stable security invoker set search_path = '' as $$
  with backup as (select public.export_without_important_day_fields() as data)
  select jsonb_set(data, '{modules,countdown}', coalesce((
    select jsonb_agg(r.item || jsonb_build_object('type', e.type, 'repeat_type', e.repeat_type) order by r.position)
    from jsonb_array_elements(data #> '{modules,countdown}') with ordinality r(item, position)
    join public.entries e on e.user_id = (select auth.uid()) and e.id = (r.item->>'id')::uuid and e.kind = 'countdown'
  ), '[]')) from backup;
$$;

-- The original importer resolves identity and update time. Transport the extra fields
-- through its payload argument, then store them in the actual columns in the same write.
create function public.apply_important_day_backup_fields() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare fields jsonb;
begin
  if new.kind <> 'countdown' or not (new.payload ? '_important_day_fields') then return new; end if;
  fields := new.payload->'_important_day_fields';
  new.payload := new.payload - '_important_day_fields';
  new.type := coalesce(fields->>'type', new.type);
  new.repeat_type := case when new.mode = 'countup' then 'none' else coalesce(fields->>'repeat_type', new.repeat_type) end;
  return new;
end;
$$;
create trigger entries_apply_important_day_backup_fields before insert or update of payload on public.entries
  for each row execute function public.apply_important_day_backup_fields();

create function public.import_records_backup(p_backup jsonb) returns integer
language plpgsql security invoker set search_path = '' as $$
begin
  if p_backup->'version' = '2'::jsonb and jsonb_typeof(p_backup #> '{modules,countdown}') = 'array' then
    p_backup := jsonb_set(p_backup, '{modules,countdown}', coalesce((
      select jsonb_agg(case
        when jsonb_typeof(r.item) = 'object' and r.item->>'kind' = 'countdown'
          and coalesce(nullif(jsonb_typeof(r.item->'payload'), 'null'), 'object') = 'object'
          and r.item ?| array['type', 'repeat_type'] then r.item || jsonb_build_object('payload',
            coalesce(nullif(r.item->'payload', 'null'), '{}') || jsonb_build_object('_important_day_fields',
              jsonb_strip_nulls(jsonb_build_object('type', r.item->'type', 'repeat_type', r.item->'repeat_type'))))
        else r.item end order by r.position)
      from jsonb_array_elements(p_backup #> '{modules,countdown}') with ordinality r(item, position)
    ), '[]'));
  end if;
  return public.import_without_important_day_fields(p_backup);
end;
$$;

create or replace function public.import_entries(p_backup jsonb) returns integer
language sql security invoker set search_path = '' as $$ select public.import_records_backup(p_backup); $$;

revoke execute on function public.export_records_backup(), public.import_records_backup(jsonb),
  public.apply_important_day_backup_fields() from public, anon, authenticated;
grant execute on function public.export_records_backup(), public.import_records_backup(jsonb) to authenticated;

commit;
