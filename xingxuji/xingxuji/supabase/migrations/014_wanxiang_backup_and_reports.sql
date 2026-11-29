begin;

alter function public.export_records_backup() rename to export_without_social_records;
alter function public.import_records_backup(jsonb) rename to import_without_social_records;

create or replace function public.restore_record_photo_references(
  p_list jsonb, p_owner uuid, p_record uuid, p_kind text, p_current jsonb
) returns jsonb language sql stable security invoker set search_path = '' as $$
  with bucket as (
    select case p_kind when 'movie' then 'movie-images' when 'social' then 'social-images'
      else 'travel-images' end as name
  ), incoming as (
    select case when jsonb_typeof(value) = 'string' then value #>> '{}' else value->>'url' end as url,
      value->>'path' as path, left(coalesce(value->>'caption', ''), 240) as caption, position
    from jsonb_array_elements(p_list) with ordinality i(value, position)
  ), available as (
    select i.* from incoming i cross join bucket b
    where (i.path is null and i.url ~* '^https?://[^/[:space:]]+[^[:space:]]*$')
      or (public.record_photo_path_is_valid(i.path, p_owner, p_record)
        and exists (select 1 from storage.objects o where o.owner_id = p_owner::text and o.name = i.path
          and o.bucket_id = b.name)
        and not exists (select 1 from public.record_photo_cleanup q where q.user_id = p_owner and q.path = i.path
          and q.bucket_id = b.name))
  ), candidates as (
    select case when a.url ~* '^https?://[^/[:space:]]+[^[:space:]]*$' then a.url else '' end as url,
      a.path, a.caption, a.position from available a
    union all
    select p->>'url', p->>'path', p->>'caption', -position
    from jsonb_array_elements(coalesce(p_current, '[]')) with ordinality current_photo(p, position)
    where p->>'path' is not null
      and exists (select 1 from incoming i where i.path is not null
        and not exists (select 1 from available a where a.path = i.path))
      and not exists (select 1 from available a where a.path = p->>'path')
  ), unique_photos as (
    select distinct on (coalesce(path, url)) url, path, caption, position
    from candidates order by coalesce(path, url), position
  )
  select coalesce(jsonb_agg(jsonb_build_object('url', url, 'path', path, 'caption', caption) order by position), '[]')
  from (select * from unique_photos order by position
    limit greatest(case when p_kind in ('movie','social') then 9 else 12 end,
      coalesce(jsonb_array_length(p_current), 0))) kept;
$$;

create function public.export_records_backup() returns jsonb
language sql stable security invoker set search_path = '' as $$
  with backup as (select public.export_without_social_records() as data),
  social as (
    select coalesce(jsonb_agg((to_jsonb(s) - 'user_id') || jsonb_build_object('kind', 'social')
      order by s.record_date, s.created_at, s.id), '[]') as records
    from public.social_record s where s.user_id = (select auth.uid())
  )
  select jsonb_set(data, '{modules}', ((data->'modules') - array['book','sport','movie','travel'])
    || jsonb_build_object('wanxiang', jsonb_build_object(
      'book', data #> '{modules,book}', 'sport', data #> '{modules,sport}',
      'movie', data #> '{modules,movie}', 'travel', data #> '{modules,travel}', 'social', records)))
  from backup cross join social;
$$;

create function public.import_records_backup(p_backup jsonb) returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  groups jsonb;
  life jsonb;
  social_rows jsonb := '[]';
  item jsonb;
  incoming public.social_record;
  target public.social_record;
  kept_images jsonb;
  seen uuid[] := '{}';
  changed integer;
begin
  if owner_id is null then raise exception '请先登录'; end if;
  if p_backup->'version' = '2'::jsonb and jsonb_typeof(p_backup->'modules') = 'object' then
    groups := p_backup->'modules';
    if groups ?| array['wanxiang','liuyin'] then
      life := coalesce(groups->'wanxiang', groups->'liuyin');
      if (groups ? 'wanxiang' and groups ? 'liuyin') or jsonb_typeof(life) is distinct from 'object'
        or (life - array['book','sport','movie','travel','social']) <> '{}'::jsonb
        or groups ?| array['book','sport','movie','travel','social'] then
        raise exception '备份中的留痕分组无效';
      end if;
      groups := (groups - array['wanxiang','liuyin']) || life;
    end if;
    social_rows := coalesce(groups->'social', '[]');
    p_backup := jsonb_set(p_backup, '{modules}', groups - 'social');
  elsif p_backup->'version' = '1'::jsonb and jsonb_typeof(p_backup->'entries') = 'array' then
    select coalesce(jsonb_agg(value order by position) filter (where value->>'kind' = 'social'), '[]'),
      jsonb_set(p_backup, '{entries}', coalesce(jsonb_agg(value order by position)
        filter (where value->>'kind' is distinct from 'social'), '[]'))
    into social_rows, p_backup
    from jsonb_array_elements(p_backup->'entries') with ordinality r(value, position);
  end if;
  if jsonb_typeof(social_rows) is distinct from 'array' then raise exception '情谊备份格式无效'; end if;
  changed := public.import_without_social_records(p_backup);

  for item in select value from jsonb_array_elements(social_rows) loop
    if jsonb_typeof(item) is distinct from 'object' or item->>'kind' is distinct from 'social'
      or jsonb_typeof(item->'id') is distinct from 'string'
      or jsonb_typeof(item->'title') is distinct from 'string'
      or jsonb_typeof(item->'record_date') is distinct from 'string'
      or jsonb_typeof(item->'created_at') is distinct from 'string'
      or jsonb_typeof(item->'updated_at') is distinct from 'string'
      or jsonb_typeof(item->'type') is distinct from 'string'
      or jsonb_typeof(item->'is_archived') is distinct from 'boolean'
      or coalesce(jsonb_typeof(item->'cost'), 'null') not in ('null','number')
      or exists (select 1 from unnest(array['location','feeling','content']) k
        where coalesce(jsonb_typeof(item->k), 'string') <> 'string')
      or coalesce(jsonb_typeof(item->'people'), 'array') <> 'array'
      or coalesce(jsonb_typeof(item->'tags'), 'array') <> 'array'
      or coalesce(jsonb_typeof(item->'images'), 'array') <> 'array' then
      raise exception '情谊备份字段格式无效';
    end if;
    if exists (select 1 from jsonb_array_elements(coalesce(item->'people','[]') || coalesce(item->'tags','[]'))
        where jsonb_typeof(value) <> 'string')
      or jsonb_array_length(coalesce(item->'images','[]')) > 9 then
      raise exception '情谊备份的参与人、标签或照片格式无效';
    end if;
    select * into incoming from jsonb_populate_record(null::public.social_record, item - 'user_id');
    if incoming.id = any(seen) then raise exception '备份内有重复的情谊记录标识'; end if;
    seen := array_append(seen, incoming.id);
    select s.* into target from public.social_record s where s.user_id = owner_id and (
      s.id = incoming.id or (s.record_date = incoming.record_date and s.created_at = incoming.created_at
        and s.type = incoming.type and lower(s.title) = lower(btrim(incoming.title)))
    ) order by (s.id = incoming.id) desc, s.id limit 1 for update;
    if target.id is not null and target.updated_at >= incoming.updated_at then continue; end if;
    kept_images := case when incoming.images is null then coalesce(target.images, '[]'::jsonb)
      else public.restore_record_photo_references(incoming.images, owner_id, coalesce(target.id, incoming.id), 'social', target.images) end;
    if target.id is null then
      insert into public.social_record
        (id,user_id,title,type,people,record_date,location,cost,feeling,content,images,tags,is_archived,created_at,updated_at)
      values (incoming.id,owner_id,incoming.title,incoming.type,coalesce(incoming.people,'{}'),incoming.record_date,
        coalesce(incoming.location,''),incoming.cost,coalesce(incoming.feeling,''),coalesce(incoming.content,''),
        kept_images,coalesce(incoming.tags,'{}'),incoming.is_archived,incoming.created_at,incoming.updated_at)
      on conflict (id) do nothing returning id into target.id;
      if target.id is null then
        insert into public.social_record
          (user_id,title,type,people,record_date,location,cost,feeling,content,images,tags,is_archived,created_at,updated_at)
        values (owner_id,incoming.title,incoming.type,coalesce(incoming.people,'{}'),incoming.record_date,
          coalesce(incoming.location,''),incoming.cost,coalesce(incoming.feeling,''),coalesce(incoming.content,''),
          public.restore_record_photo_references(coalesce(incoming.images, '[]'),owner_id,null,'social','[]'),
          coalesce(incoming.tags,'{}'),incoming.is_archived,incoming.created_at,incoming.updated_at);
      end if;
    else
      update public.social_record set title = incoming.title, type = incoming.type, people = coalesce(incoming.people,'{}'),
        record_date = incoming.record_date, location = coalesce(incoming.location,''), cost = incoming.cost,
        feeling = coalesce(incoming.feeling,''), content = coalesce(incoming.content,''), images = kept_images,
        tags = coalesce(incoming.tags,'{}'), is_archived = incoming.is_archived, updated_at = incoming.updated_at
      where id = target.id and user_id = owner_id;
    end if;
    changed := changed + 1;
  end loop;
  return changed;
end;
$$;

create or replace function public.import_entries(p_backup jsonb) returns integer
language sql security invoker set search_path = '' as $$ select public.import_records_backup(p_backup); $$;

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
  ), page as (
    select * from events order by created_at desc, id desc
    limit 30 offset ((greatest(coalesce(p_page, 1), 1)::bigint - 1) * 30)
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

create or replace function public.calendar_points_v3(p_from date, p_to date)
returns table (point_day date, row_id uuid, calendar_kind text)
language sql stable security invoker set search_path = '' as $$
  select p.point_day, p.row_id, p.calendar_kind from public.calendar_points_v2(p_from, p_to) p
  union all
  select e.record_date, e.id, 'habit' from public.entries e
  where e.user_id = (select auth.uid()) and not e.is_archived and e.kind = 'habit'
    and e.record_date between p_from and p_to
  union all
  select s.record_date, s.id, 'social' from public.social_record s
  where s.user_id = (select auth.uid()) and not s.is_archived
    and s.record_date between p_from and p_to;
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
    limit 30 offset ((greatest(coalesce(p_page, 1), 1)::bigint - 1) * 30)
  )
  select jsonb_build_object(
    'total', (select count(*) from points),
    'rows', coalesce((select jsonb_agg(r.item || jsonb_build_object('calendarDate', r.point_day,
      'calendarKind', r.calendar_kind) order by r.created_at desc, r.row_id desc, r.calendar_kind) from page_rows r), '[]')
  );
$$;

revoke execute on function public.export_records_backup(), public.import_records_backup(jsonb) from public, anon, authenticated;
grant execute on function public.export_records_backup(), public.import_records_backup(jsonb) to authenticated;

commit;
