begin;

create table public.essay_record (
  id uuid primary key default gen_random_uuid(),
  uuid uuid generated always as (id) stored,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 36),
  content text not null check (char_length(btrim(content)) between 1 and 20000),
  tags jsonb not null default '[]' check (jsonb_typeof(tags)='array' and jsonb_array_length(tags)<=30),
  record_date date not null,
  calendar_date jsonb,
  images jsonb not null default '[]' check (jsonb_typeof(images)='array' and jsonb_array_length(images)<=9),
  is_archived boolean not null default false,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index essay_listing on public.essay_record(user_id,is_archived,record_date desc,created_at desc,id) where deleted_at is null;
create index essay_deleted on public.essay_record(user_id,deleted_at) where deleted_at is not null;
alter table public.essay_record enable row level security;
grant select,insert,update on public.essay_record to authenticated;
create policy essay_owner_read on public.essay_record for select to authenticated using ((select auth.uid())=user_id);
create policy essay_owner_insert on public.essay_record for insert to authenticated with check ((select auth.uid())=user_id and deleted_at is null);
create policy essay_owner_update on public.essay_record for update to authenticated
  using ((select auth.uid())=user_id and (deleted_at is null or deleted_at>=now()-interval '30 days'))
  with check ((select auth.uid())=user_id);

create function public.validate_essay() returns trigger language plpgsql security definer set search_path='' as $$
declare photo jsonb;
declare reference text;
begin
  if jsonb_typeof(new.tags)='array' and exists (select 1 from jsonb_array_elements(new.tags) tag
    where jsonb_typeof(tag)<>'string' or char_length(tag #>> '{}') not between 1 and 40)
  then raise exception '随笔标签格式无效。' using errcode='22023'; end if;
  if tg_op='UPDATE' and new.images=old.images then return new; end if;
  if jsonb_typeof(new.images)<>'array' then return new; end if;
  for photo in select * from jsonb_array_elements(new.images) order by value->>'path' loop
    reference:=photo->>'path';
    if public.record_photo_path_is_valid(reference,new.user_id,new.id) is not true
      or photo->>'url' is distinct from '' or jsonb_typeof(photo->'caption') is distinct from 'string'
      or char_length(photo->>'caption')>240 then raise exception '随笔照片信息无效。' using errcode='22023'; end if;
    if tg_op='UPDATE' and old.images @> jsonb_build_array(jsonb_build_object('path',reference)) then continue; end if;
    perform pg_advisory_xact_lock(hashtextextended('record-thumbnails/'||reference,37008));
    if exists(select 1 from public.record_photo_cleanup where user_id=new.user_id and bucket_id='record-thumbnails' and path=reference)
      or not public.archive_thumbnail_exists(new.user_id,reference)
    then raise exception '随笔缩略图不存在，请重新上传。' using errcode='22023'; end if;
  end loop;
  return new;
end;
$$;
create trigger essay_validate before insert or update of images,tags on public.essay_record
  for each row execute function public.validate_essay();
revoke execute on function public.validate_essay() from public,anon,authenticated;
create trigger essay_touch before update on public.essay_record for each row execute function public.touch_entry_timestamp();
create trigger essay_queue_photo after update of images or delete on public.essay_record
  for each row execute function public.queue_removed_directory_photo();

alter table public.archive_sync_records drop constraint archive_sync_records_entity_check;
alter table public.archive_sync_records add constraint archive_sync_records_entity_check
  check (entity in ('profiles','study_record','book_record','sport_record','movie_record','travel_record',
    'social_record','essay_record','diary_entry','habit','habit_checkins','tasks','events','wishlist','wishlist_logs','contacts'));

create or replace function public.capture_archive_sync()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  contents jsonb := case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
  entity_name text := public.archive_entity(tg_table_name,contents->>'kind');
  object_id uuid := (contents->>'id')::uuid;
  owner_id uuid := coalesce((contents->>'user_id')::uuid,object_id);
  changed timestamptz;
  updated timestamptz;
begin
  if entity_name is null or current_setting('xingxuji.archive_apply',true)=tg_table_name||':'||object_id::text then
    return null;
  end if;
  if not exists(select 1 from auth.users where id=owner_id) then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text,0));
  changed := clock_timestamp();
  select version_at into updated from public.archive_sync_records
    where user_id=owner_id and entity=entity_name and uuid=object_id;
  updated := greatest(changed,updated+interval '1 microsecond');
  insert into public.archive_sync_records(user_id,entity,uuid,version_at,changed_at,deleted_at,payload)
  values(owner_id,entity_name,object_id,updated,changed,case when tg_op='DELETE' then changed when entity_name='essay_record' then (contents->>'deleted_at')::timestamptz end,
    case when entity_name='essay_record' and tg_op='DELETE' then '{"archive_purged":true}'::jsonb
      else contents - array['user_id','duration','duration_min','created_record_date','deleted_at'] end)
  on conflict(user_id,entity,uuid) do update
  set version_at=excluded.version_at,changed_at=excluded.changed_at,deleted_at=excluded.deleted_at,
    payload=excluded.payload,superseded=null;
  return null;
end;
$$;

create trigger essay_archive_sync after insert or update or delete on public.essay_record
for each row execute function public.capture_archive_sync();

create function public.purge_essay_projection(p_id uuid) returns void language sql security definer set search_path='' as $$
  delete from public.essay_record where id=p_id and user_id=(select auth.uid()) and deleted_at is not null;
$$;
revoke all on function public.purge_essay_projection(uuid) from public,anon;
grant execute on function public.purge_essay_projection(uuid) to authenticated;

create or replace function public.push_archive_change(p_entity text,p_uuid uuid,p_version_at timestamptz,p_deleted_at timestamptz,p_payload jsonb,
  p_base_at timestamptz default null)
returns public.archive_sync_records language plpgsql security invoker set search_path='' as $$
declare
  owner_id uuid := auth.uid();
  target text;
  entry_kind text;
  row_id uuid := p_uuid;
  current_row public.archive_sync_records;
  data jsonb;
  fields text;
  input_fields text;
  updates text;
  affected integer;
  lost_version jsonb;
begin
  if owner_id is null then raise exception 'sign in required'; end if;
  if p_version_at is null or p_version_at > clock_timestamp()+interval '10 minutes'
    or jsonb_typeof(p_payload) is distinct from 'object' or octet_length(p_payload::text)>250000 then
    raise exception 'invalid archive change';
  end if;
  target := case when p_entity in ('profiles','tasks','diary_entry','social_record','essay_record','wishlist','wishlist_logs','contacts') then p_entity
    when p_entity in ('study_record','book_record','sport_record','movie_record','travel_record','habit','habit_checkins','events') then 'entries'
    else '' end;
  if target='' then raise exception 'unknown archive entity'; end if;
  if p_entity='profiles' then row_id := owner_id; end if;
  p_payload := public.normalize_archive_photo_refs(p_entity,owner_id,row_id,p_payload);
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text,0));
  select * into current_row from public.archive_sync_records
    where user_id=owner_id and entity=p_entity and uuid=row_id;
  if found and (current_row.version_at > p_version_at
    or (current_row.version_at=p_version_at and (current_row.deleted_at is not null or p_deleted_at is null))) then
    return current_row;
  end if;
  if found and current_row.version_at is distinct from p_base_at and
    (current_row.payload is distinct from p_payload or current_row.deleted_at is distinct from p_deleted_at) then
    lost_version := to_jsonb(current_row) - array['superseded','user_id'];
  end if;

  data := (p_payload - array['id','user_id','deleted_at','sync_state','profile_id','updated_at','created_record_date','duration_min','duration'])
    || jsonb_build_object('id',row_id,'updated_at',p_version_at);
  if p_entity <> 'profiles' then data := data || jsonb_build_object('user_id',owner_id); end if;
  if target='entries' then
    entry_kind := case p_entity when 'study_record' then 'focus' when 'book_record' then 'book'
      when 'sport_record' then 'exercise' when 'movie_record' then 'movie' when 'travel_record' then 'trip'
      when 'habit' then 'habit' when 'habit_checkins' then 'checkin' when 'events' then 'countdown' end;
    data := data || jsonb_build_object('kind',entry_kind);
  end if;

  if target='essay_record' and p_deleted_at is null then data:=data||jsonb_build_object('deleted_at',null); end if;

  if target is not null then
    perform set_config('xingxuji.archive_apply',target||':'||row_id::text,true);
    if p_deleted_at is not null then
      if p_entity='profiles' then raise exception 'profile cannot be removed'; end if;
      if target='essay_record' and p_payload->>'archive_purged' is distinct from 'true' then
        update public.essay_record set deleted_at=p_deleted_at where id=row_id and user_id=owner_id;
      elsif target='essay_record' then
        perform public.purge_essay_projection(row_id);
      elsif target='entries' then
        delete from public.entries where id=row_id and user_id=owner_id and kind=entry_kind;
      else
        execute format('delete from public.%I where id=$1 and user_id=$2',target) using row_id,owner_id;
      end if;
    elsif target='profiles' then
      -- The registration trigger owns profile creation. Preserve its RLS and the
      -- authenticated role's column-specific UPDATE grants.
      select string_agg(format('%I=r.%I',attname,attname),',' order by attnum)
        into updates from pg_attribute where attrelid='public.profiles'::regclass and attnum>0 and not attisdropped
        and attname in ('nickname','bio','motto','birthday','birthday_calendar','location','theme','duration_mode')
        and (data ? attname);
      if updates is not null then
        execute format('update public.profiles p set %s from jsonb_populate_record(null::public.profiles,$1) r where p.id=$2',updates)
          using data,owner_id;
        get diagnostics affected = row_count;
        if affected=0 then raise exception 'account profile not found'; end if;
      end if;
    else
      -- The cloud's focus trigger derives the task backlink after the focus row
      -- exists. Native sync can upload the task first, even on a fresh account.
      if p_entity='tasks' then data := data - 'linked_study_id'; end if;
      select string_agg(quote_ident(attname),',' order by attnum),string_agg('r.'||quote_ident(attname),',' order by attnum),
        string_agg(format('%I=excluded.%I',attname,attname),',' order by attnum)
          filter(where attname not in ('id','user_id') and (target<>'entries' or attname<>'kind'))
        into fields,input_fields,updates
      from pg_attribute where attrelid=to_regclass('public.'||target) and attnum>0 and not attisdropped
        and attgenerated='' and (data ? attname);
      execute format('insert into public.%I(%s) select %s from jsonb_populate_record(null::public.%I,$1) r
        on conflict(%s) do update set %s where %I.user_id=$2%s',
        target,fields,input_fields,target,case when target='entries' then 'user_id,id' else 'id' end,
        updates,target,case when target='entries' then ' and entries.kind=excluded.kind' else '' end)
        using data,owner_id;
      get diagnostics affected = row_count;
      if affected=0 then raise exception 'archive record ID already used' using errcode='23505'; end if;
    end if;
    perform set_config('xingxuji.archive_apply','',true);
  end if;

  insert into public.archive_sync_records(user_id,entity,uuid,version_at,deleted_at,payload,superseded)
  values(owner_id,p_entity,row_id,p_version_at,p_deleted_at,p_payload-array['user_id','profile_id','sync_state'],lost_version)
  on conflict(user_id,entity,uuid) do update
    set version_at=excluded.version_at,changed_at=excluded.changed_at,deleted_at=excluded.deleted_at,payload=excluded.payload,superseded=excluded.superseded
  returning * into current_row;
  return current_row;
end;
$$;

create or replace function public.normalize_archive_photo_refs(p_entity text,p_owner uuid,p_record uuid,p_payload jsonb)
returns jsonb language plpgsql immutable security invoker set search_path='' as $$
declare
  result jsonb := p_payload;
  field_name text;
  images jsonb;
  path text;
begin
  if p_entity='wishlist' then
    path := result->>'cover_path';
    if path is not null and split_part(path,'/',1) in ('demo',p_owner::text) then
      result := result || jsonb_build_object('cover_path',p_owner::text||'/'||split_part(path,'/',2)||'/'||split_part(path,'/',3),'cover_url',null);
    end if;
    return result;
  end if;
  field_name := case when p_entity='wishlist_logs' then 'image_urls'
    when p_entity in ('book_record','movie_record','travel_record','social_record','essay_record','diary_entry','contacts') then 'images' end;
  if field_name is null then return result; end if;
  images := result->field_name;
  if jsonb_typeof(images) is distinct from 'array' then
    if p_entity in ('book_record','movie_record','travel_record') and jsonb_typeof(result#>'{payload,images}')='array'
      then images := result#>'{payload,images}';
    else return result;
    end if;
  end if;
  if p_entity in ('book_record','movie_record','travel_record') then result := result #- '{payload,images}'; end if;
  return result || jsonb_build_object(field_name,(
    select coalesce(jsonb_agg(case
      when split_part(photo->>'path','/',1) in ('demo',p_owner::text) and split_part(photo->>'path','/',2)=p_record::text
        then jsonb_build_object('path',p_owner::text||'/'||p_record::text||'/'||split_part(photo->>'path','/',3),
          'url','','caption',coalesce(photo->>'caption',''))
      else photo end order by idx),'[]')
    from jsonb_array_elements(images) with ordinality as image(photo,idx)
  ));
end;
$$;

create or replace function public.repair_archive_photo_projection(p_entity text,p_uuid uuid,p_path text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare
  owner_id uuid := auth.uid();
  state jsonb;
  target text;
  field_name text;
  photos jsonb;
  expected_path text;
  old_apply text;
begin
  if owner_id is null then raise exception 'sign in required'; end if;
  target := case when p_entity in ('book_record','movie_record','travel_record') then 'entries'
    when p_entity in ('social_record','essay_record','diary_entry','wishlist','wishlist_logs','contacts') then p_entity end;
  if target is null then return false; end if;
  expected_path := owner_id::text||'/'||p_uuid::text||'/'||split_part(p_path,'/',3);
  if public.record_photo_path_is_valid(expected_path,owner_id,p_uuid) is not true then return false; end if;

  perform pg_advisory_xact_lock(hashtextextended(owner_id::text,0));
  select public.normalize_archive_photo_refs(p_entity,owner_id,p_uuid,payload) into state
    from public.archive_sync_records where user_id=owner_id and entity=p_entity and uuid=p_uuid and deleted_at is null;
  if not found then return false; end if;
  field_name := case when p_entity='wishlist_logs' then 'image_urls' else 'images' end;
  photos := case when p_entity='wishlist' then jsonb_build_array(jsonb_build_object('path',state->>'cover_path'))
    else state->field_name end;
  if jsonb_typeof(photos) is distinct from 'array' or not photos @> jsonb_build_array(jsonb_build_object('path',expected_path)) then
    return false;
  end if;
  if exists (select 1 from jsonb_array_elements(photos) p where p->>'path' is not null
    and not public.archive_thumbnail_exists(owner_id,p->>'path')) then return false; end if;

  old_apply := current_setting('xingxuji.archive_apply',true);
  perform set_config('xingxuji.archive_apply',target||':'||p_uuid::text,true);
  if target='wishlist' then
    update public.wishlist set cover_path=expected_path,cover_url=null
    where user_id=owner_id and id=p_uuid and (cover_path is distinct from expected_path or cover_url is not null);
  elsif target='entries' then
    update public.entries set images=photos where user_id=owner_id and id=p_uuid
    and kind=case when p_entity='book_record' then 'book' when p_entity='movie_record' then 'movie' else 'trip' end and images is distinct from photos;
  else
    execute format('update public.%I set %I=$1 where user_id=$2 and id=$3 and %I is distinct from $1',target,field_name,field_name)
      using photos,owner_id,p_uuid;
  end if;
  perform set_config('xingxuji.archive_apply',coalesce(old_apply,''),true);
  return true;
end;
$$;

create or replace function public.record_photo_is_linked(p_user uuid, p_bucket text, p_path text)
returns boolean language sql stable security invoker set search_path = '' as $$
  select case p_bucket
    when 'record-thumbnails' then (
      exists (select 1 from public.essay_record e where e.user_id=p_user and e.id::text=split_part(p_path,'/',2)
        and e.images @> jsonb_build_array(jsonb_build_object('path',p_path))) or
      exists (select 1 from public.contacts c where c.user_id=p_user and c.id::text=split_part(p_path,'/',2)
        and c.images @> jsonb_build_array(jsonb_build_object('path',p_path)))
      or exists (select 1 from public.entries e where e.user_id=p_user and e.kind='book' and e.id::text=split_part(p_path,'/',2)
        and e.images @> jsonb_build_array(jsonb_build_object('path',p_path))))
    when 'diary-images' then exists (
      select 1 from public.diary_entry d where d.user_id = p_user and d.id::text = split_part(p_path,'/',2)
        and d.images @> jsonb_build_array(jsonb_build_object('path',p_path))
    )
    when 'wishlist-covers' then exists (
      select 1 from public.wishlist w where w.user_id = p_user and w.id::text = split_part(p_path,'/',2) and w.cover_path = p_path
    )
    when 'wishlist-images' then exists (
      select 1 from public.wishlist_logs l where l.user_id = p_user and l.id::text = split_part(p_path,'/',2)
        and l.image_urls @> jsonb_build_array(jsonb_build_object('path',p_path))
    )
    when 'social-images' then exists (
      select 1 from public.social_record s where s.user_id = p_user and s.id::text = split_part(p_path,'/',2)
        and s.images @> jsonb_build_array(jsonb_build_object('path',p_path))
    )
    else exists (
      select 1 from public.entries e where e.user_id = p_user and e.id::text = split_part(p_path,'/',2)
        and e.kind = case p_bucket when 'movie-images' then 'movie' when 'travel-images' then 'trip' end
        and e.images @> jsonb_build_array(jsonb_build_object('path',p_path))
    ) end;
$$;

create function public.dashboard_stats_v3(p_page integer default 1) returns jsonb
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
    union all
    select d.id, 'diary', d.created_at, jsonb_build_object(
      'id',d.id,'kind','diary','title','写了一篇日记','created_at',d.created_at)
    from public.diary_entry d cross join day where d.user_id = (select auth.uid())
      and d.entry_date = day.today and not d.is_archived and not d.is_private
    union all
    select e.id,'essay',e.created_at,jsonb_build_object('id',e.id,'kind','essay','title',e.title,'created_at',e.created_at)
    from public.essay_record e cross join day where e.user_id=(select auth.uid()) and e.deleted_at is null and not e.is_archived
      and (e.created_at at time zone 'Asia/Shanghai')::date=day.today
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
    and s.record_date between p_from and p_to
  union all
  select record_date,id,'essay' from public.essay_record where user_id=(select auth.uid()) and deleted_at is null
    and not is_archived and record_date between p_from and p_to;
$$;

create or replace function public.calendar_day_v3(p_day date, p_page integer default 1)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with points as (
    select * from public.calendar_points_v3(p_day, p_day)
  ), page_rows as (
    select p.row_id, p.calendar_kind, p.point_day, coalesce(e.created_at,s.created_at,a.created_at) as created_at,
      case when p.calendar_kind = 'social' then (to_jsonb(s) - 'user_id') || jsonb_build_object('kind','social')
        when p.calendar_kind='essay' then jsonb_build_object('id',a.id,'kind','essay','title',a.title,'record_date',a.record_date)
        else to_jsonb(e) - 'user_id' - 'parent_kind' - 'search_text' end as item
    from points p
    left join public.entries e on p.calendar_kind <> 'social' and e.user_id = (select auth.uid()) and e.id = p.row_id and not e.is_archived
    left join public.social_record s on p.calendar_kind = 'social' and s.user_id = (select auth.uid()) and s.id = p.row_id and not s.is_archived
    left join public.essay_record a on p.calendar_kind='essay' and a.user_id=(select auth.uid()) and a.id=p.row_id
      and a.deleted_at is null and not a.is_archived
    where e.id is not null or s.id is not null or a.id is not null
    order by created_at desc, p.row_id desc, p.calendar_kind
    limit 20 offset ((greatest(coalesce(p_page, 1), 1)::bigint - 1) * 20)
  )
  select jsonb_build_object(
    'total', (select count(*) from points),
    'rows', coalesce((select jsonb_agg(r.item || jsonb_build_object('calendarDate', r.point_day,
      'calendarKind', r.calendar_kind) order by r.created_at desc, r.row_id desc, r.calendar_kind) from page_rows r), '[]')
  );
$$;

create or replace function public.calendar_day_records(p_day date,p_page integer default 1) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with records as (
    select id,created_at,kind,to_jsonb(e)-'user_id'-'parent_kind'-'search_text' item
    from public.entries e where user_id=(select auth.uid()) and not is_archived and record_date=p_day
      and kind in ('checkin','book','exercise','movie','trip')
    union all
    select id,created_at,'social',to_jsonb(s)-'user_id'||jsonb_build_object('kind','social')
    from public.social_record s where user_id=(select auth.uid()) and not is_archived and record_date=p_day
    union all select id,created_at,'essay',jsonb_build_object('id',id,'kind','essay','title',title,'record_date',record_date) from public.essay_record where user_id=(select auth.uid()) and deleted_at is null and not is_archived and record_date=p_day
  ), page as (
    select * from records order by (kind<>'checkin'),created_at,id
    limit 20 offset (greatest(coalesce(p_page,1),1)::bigint-1)*20
  )
  select jsonb_build_object('total',(select count(*) from records),'rows',
    coalesce((select jsonb_agg(item order by (kind<>'checkin'),created_at,id) from page),'[]'));
$$;

create or replace function public.calendar_day_record_page(p_day date,p_page integer,p_kinds text[]) returns jsonb
language sql stable security invoker set search_path='' as $$
  with records as (
    select e.id,e.created_at,e.kind,e.title,e.check_time,e.is_on_time,e.status
    from public.entries e
    where e.user_id=(select auth.uid()) and not e.is_archived and e.record_date=p_day
      and e.kind=any(p_kinds) and e.kind in ('checkin','book','exercise','movie','trip')
    union all
    select s.id,s.created_at,'social',s.title,null::timestamptz,null::boolean,null::text
    from public.social_record s
    where s.user_id=(select auth.uid()) and not s.is_archived and s.record_date=p_day and 'social'=any(p_kinds)
    union all select id,created_at,'essay',title,null,null,null from public.essay_record where user_id=(select auth.uid()) and deleted_at is null and not is_archived and record_date=p_day and 'essay'=any(p_kinds)
  ), page as (
    select id,created_at,kind,title,check_time,is_on_time,status from records
    order by created_at,id limit 20 offset (greatest(coalesce(p_page,1),1)::bigint-1)*20
  )
  select jsonb_build_object('total',(select count(*) from records),'rows',
    coalesce((select jsonb_agg(to_jsonb(p) order by p.created_at,p.id) from page p),'[]'));
$$;

create function public.export_records_backup_v3() returns jsonb
language sql stable security invoker set search_path='' as $$
  with backup as (select public.export_without_social_records() as data),
  social as (
    select coalesce(jsonb_agg((to_jsonb(s)-'user_id') || jsonb_build_object('kind','social')
      order by s.record_date,s.created_at,s.id),'[]') as records
    from public.social_record s where s.user_id=(select auth.uid())
  ), books as (
    select coalesce(jsonb_agg(item || jsonb_build_object('images',e.images) order by position),'[]') as records
    from backup cross join lateral jsonb_array_elements(data#>'{modules,book}') with ordinality as b(item,position)
    join public.entries e on e.user_id=(select auth.uid()) and e.kind='book' and e.id=(item->>'id')::uuid
  )
  select jsonb_set(data,'{modules}',((data->'modules')-array['book','sport','movie','travel'])
    || jsonb_build_object('wanxiang',jsonb_build_object('book',books.records,'sport',data#>'{modules,sport}',
      'movie',data#>'{modules,movie}','travel',data#>'{modules,travel}','social',social.records,'essay', (select coalesce(jsonb_agg((to_jsonb(e)-'user_id')||jsonb_build_object('kind','essay') order by record_date,created_at,id),'[]')
        from public.essay_record e where e.user_id=(select auth.uid()) and e.deleted_at is null))))
  from backup cross join social cross join books;
$$;

create or replace function public.web_backup_payload(p_owner uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('schema_version',1,'tables',jsonb_build_object(
    'profiles',coalesce((select jsonb_agg(to_jsonb(p)-'role') from public.profiles p where p.id=p_owner),'[]'),
    'entries',coalesce((select jsonb_agg(to_jsonb(e)-array['search_text','parent_kind','duration','duration_min','created_record_date'])
      from public.entries e where e.user_id=p_owner),'[]'),
    'tasks',coalesce((select jsonb_agg(to_jsonb(t)-array['is_completed']) from public.tasks t where t.user_id=p_owner),'[]'),
    'essay_record',coalesce((select jsonb_agg(to_jsonb(e)) from public.essay_record e where e.user_id=p_owner),'[]'),
    'contacts',coalesce((select jsonb_agg(to_jsonb(c)) from public.contacts c where c.user_id=p_owner),'[]'),
    'social_record',coalesce((select jsonb_agg(to_jsonb(s)) from public.social_record s where s.user_id=p_owner),'[]'),
    'diary_entry',coalesce((select jsonb_agg(to_jsonb(d)) from public.diary_entry d where d.user_id=p_owner),'[]'),
    'wishlist',coalesce((select jsonb_agg(to_jsonb(w)) from public.wishlist w where w.user_id=p_owner),'[]'),
    'wishlist_logs',coalesce((select jsonb_agg(to_jsonb(l)) from public.wishlist_logs l where l.user_id=p_owner),'[]')
  ))
$$;

create or replace function public.merge_web_backup(p_owner uuid,p_payload jsonb) returns integer
language plpgsql security definer set search_path='' as $$
declare
  allowed text[] := array['profiles','tasks','entries','contacts','social_record','essay_record','diary_entry','wishlist','wishlist_logs'];
  batch_id uuid := gen_random_uuid();
  src jsonb := p_payload->'tables';
  entity_name text;
  item jsonb;
  keys text;
  fields text;
  amount integer;
  added integer := 0;
begin
  if p_owner is null or not exists(select 1 from auth.users where id=p_owner) then
    raise exception 'invalid backup account';
  end if;
  if p_payload->'schema_version' is distinct from '1'::jsonb or jsonb_typeof(src) is distinct from 'object' then
    raise exception 'unsupported backup version';
  end if;
  if exists(select 1 from jsonb_object_keys(src) k where not(k=any(allowed))) then
    raise exception 'unknown backup table';
  end if;
  perform set_config('request.jwt.claim.sub',p_owner::text,true);
  foreach entity_name in array allowed loop
    if not(src ? entity_name) then continue; end if;
    if jsonb_typeof(src->entity_name) <> 'array' then raise exception 'invalid backup table'; end if;
    if jsonb_array_length(src->entity_name)>20000 then raise exception 'backup table too large'; end if;
    insert into public.web_records_restore(batch,entity,row_data)
    select batch_id,entity_name,obj from jsonb_array_elements(src->entity_name) obj;
  end loop;
  if exists(select 1 from public.web_records_restore r where batch=batch_id and
    (jsonb_typeof(r.row_data)<>'object' or coalesce(r.row_data->>'id','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      or (r.row_data ? 'user_id' and (r.row_data->>'user_id') is distinct from p_owner::text)
      or (r.entity='profiles' and r.row_data->>'id'<>p_owner::text))) then
    raise exception 'backup contains invalid or foreign records';
  end if;

  foreach entity_name in array allowed loop
    for item in select r.row_data from public.web_records_restore r where r.batch=batch_id and r.entity=entity_name
      order by case r.row_data->>'kind' when 'habit' then 0 when 'checkin' then 2 else 1 end
    loop
      if entity_name<>'profiles' then item := item || jsonb_build_object('user_id',p_owner); else item := item - 'role'; end if;
      if entity_name='tasks' then item := item - 'linked_study_id'; end if;
      if entity_name='wishlist_logs' and not exists(select 1 from public.wishlist w
        where w.id=(item->>'wish_id')::uuid and w.user_id=p_owner) then
        raise exception 'backup contains an invalid wish reference';
      end if;
      select string_agg(quote_ident(attname),',' order by attnum),string_agg('x.'||quote_ident(attname),',' order by attnum)
        into keys,fields from pg_attribute where attrelid=to_regclass('public.'||entity_name) and attnum>0
        and not attisdropped and attgenerated='' and attidentity='' and (item ? attname);
      execute format('insert into public.%I(%s) select %s from jsonb_populate_record(null::public.%I,$1) x on conflict do nothing',
        entity_name,keys,fields,entity_name) using item;
      get diagnostics amount = row_count;
      added := added + amount;
    end loop;
  end loop;
  delete from public.web_records_restore where batch=batch_id;
  return added;
end;
$$;

create or replace function public.pull_archive_changes(p_after_at timestamptz default null,p_after_entity text default null,
  p_after_uuid uuid default null,p_limit integer default 100)
returns setof public.archive_sync_records language sql stable security invoker set search_path='' as $$
  select * from public.archive_sync_records where user_id=auth.uid() and entity<>'essay_record'
    and (p_after_at is null or (changed_at,entity,uuid)>(p_after_at,p_after_entity,p_after_uuid))
    order by changed_at,entity,uuid limit greatest(1,least(100,coalesce(p_limit,100)))
$$;

create function public.pull_archive_changes_v2(p_after_at timestamptz default null,p_after_entity text default null,
  p_after_uuid uuid default null,p_limit integer default 100)
returns setof public.archive_sync_records language sql stable security invoker set search_path='' as $$
  select * from public.archive_sync_records where user_id=auth.uid()
    and (p_after_at is null or (changed_at,entity,uuid)>(p_after_at,p_after_entity,p_after_uuid))
    order by changed_at,entity,uuid limit greatest(1,least(100,coalesce(p_limit,100)))
$$;
revoke execute on function public.pull_archive_changes_v2(timestamptz,text,uuid,integer) from public,anon;
grant execute on function public.pull_archive_changes_v2(timestamptz,text,uuid,integer) to authenticated;
revoke execute on function public.dashboard_stats_v3(integer),public.export_records_backup_v3() from public,anon;
grant execute on function public.dashboard_stats_v3(integer),public.export_records_backup_v3() to authenticated;

alter function public.import_records_backup(jsonb) rename to import_without_essays;
create function public.import_records_backup(p_backup jsonb) returns integer
language plpgsql security invoker set search_path='' as $$
declare
  owner_id uuid := auth.uid();
  essay_rows jsonb := '[]';
  row_data jsonb;
  module_name text;
  essay_id uuid;
  references_json jsonb;
  changed integer;
  added integer;
begin
  if owner_id is null then raise exception '请先登录。'; end if;
  if p_backup->'version'='2'::jsonb and jsonb_typeof(p_backup->'modules')='object' then
    module_name := case when p_backup->'modules'?'wanxiang' then 'wanxiang'
      when p_backup->'modules'?'liuyin' then 'liuyin' end;
    if module_name is null then
      essay_rows:=coalesce(p_backup#>'{modules,essay}','[]');
      p_backup:=p_backup#-'{modules,essay}';
    else
      essay_rows:=coalesce(p_backup#>array['modules',module_name,'essay'],'[]');
      p_backup:=p_backup#-array['modules',module_name,'essay'];
    end if;
  elsif p_backup->'version'='1'::jsonb and jsonb_typeof(p_backup->'entries')='array' then
    select coalesce(jsonb_agg(value) filter(where value->>'kind'='essay'),'[]'),
      jsonb_set(p_backup,'{entries}',coalesce(jsonb_agg(value) filter(where value->>'kind' is distinct from 'essay'),'[]'))
    into essay_rows,p_backup from jsonb_array_elements(p_backup->'entries');
  end if;
  if jsonb_typeof(essay_rows)<>'array' or jsonb_array_length(essay_rows)>20000 then
    raise exception '随笔备份格式无效。';
  end if;
  changed:=public.import_without_essays(p_backup);
  for row_data in select value from jsonb_array_elements(essay_rows) loop
    if row_data->>'kind' is distinct from 'essay' or jsonb_typeof(row_data->'content') is distinct from 'string' then
      raise exception '随笔备份格式无效。';
    end if;
    essay_id:=(row_data->>'id')::uuid;
    select coalesce(jsonb_agg(photo order by position),'[]') into references_json
    from jsonb_array_elements(coalesce(row_data->'images','[]')) with ordinality as images(photo,position)
    where public.record_photo_path_is_valid(photo->>'path',owner_id,essay_id)
      and public.archive_thumbnail_exists(owner_id,photo->>'path')
      and not exists(select 1 from public.record_photo_cleanup where user_id=owner_id and path=photo->>'path');
    insert into public.essay_record(id,user_id,title,content,tags,images,record_date,calendar_date,is_archived,created_at,updated_at)
    values(essay_id,owner_id,row_data->>'title',row_data->>'content',coalesce(row_data->'tags','[]'),
      references_json,(row_data->>'record_date')::date,row_data->'calendar_date',coalesce((row_data->>'is_archived')::boolean,false),
      (row_data->>'created_at')::timestamptz,(row_data->>'updated_at')::timestamptz)
    on conflict(id) do nothing;
    get diagnostics added=row_count;
    changed:=changed+added;
  end loop;
  return changed;
end;
$$;
revoke execute on function public.import_records_backup(jsonb) from public,anon;
grant execute on function public.import_records_backup(jsonb) to authenticated;

-- This job follows the existing thirty-day local recycle window.
do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    execute $job$select cron.schedule('xingxuji-essay-trash','23 20 * * *',
      $command$delete from public.essay_record where deleted_at < now()-interval '30 days'$command$)$job$;
  end if;
end;
$$;

-- Include essays in admin export counts and existing purge scopes.
create or replace function public.admin_records(p_user uuid) returns table(module text,id uuid,day date,images jsonb,purgeable boolean)
language sql stable security definer set search_path='' as $$
  select e.kind,e.id,coalesce(e.record_date,(e.created_at at time zone 'Asia/Shanghai')::date),e.images,
    e.kind in ('focus','book','exercise','movie','trip','checkin') from public.entries e where e.user_id=p_user
  union all select 'task',t.id,coalesce((t.completed_at at time zone 'Asia/Shanghai')::date,t.plan_date),null,true
    from public.tasks t where t.user_id=p_user
  union all select 'social',s.id,coalesce(s.record_date,(s.created_at at time zone 'Asia/Shanghai')::date),s.images,true
    from public.social_record s where s.user_id=p_user
  union all select 'essay',a.id,a.record_date,a.images,true from public.essay_record a where a.user_id=p_user
  union all select 'diary',d.id,d.entry_date,d.images,true from public.diary_entry d where d.user_id=p_user
  union all select 'wishlist',w.id,(w.created_at at time zone 'Asia/Shanghai')::date,
    jsonb_build_array(jsonb_build_object('path',w.cover_path)),false from public.wishlist w where w.user_id=p_user
  union all select 'wish_log',l.id,(l.created_at at time zone 'Asia/Shanghai')::date,l.image_urls,true
    from public.wishlist_logs l where l.user_id=p_user
  union all select 'contacts',c.uuid,(c.changed_at at time zone 'Asia/Shanghai')::date,null,false
    from public.archive_sync_records c where c.user_id=p_user and c.entity='contacts' and c.deleted_at is null;
$$;

create or replace function public.admin_remove(p_actor uuid,p_user uuid,p_mode text,p_export uuid,p_ip text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare package public.admin_exports; before_stats jsonb; after_stats jsonb;
  cutoff date := public.admin_cutoff(); targets jsonb; file_count bigint; file_bytes bigint; removed bigint;
begin
  perform public.admin_assert(p_actor);
  if (p_user=p_actor and p_mode='delete_account') or p_mode is null or p_mode not in ('purge_old','purge_all','delete_account') then
    return jsonb_build_object('error','forbidden');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user::text,0));
  if not exists(select 1 from auth.users where id=p_user) then return jsonb_build_object('error','missing'); end if;
  select * into package from public.admin_exports e where e.id=p_export and e.target_user_id=p_user and e.expires_at>now()
    and exists(select 1 from storage.objects o where o.bucket_id='admin_exports' and o.name=e.path);
  if not found then return jsonb_build_object('error','export_required'); end if;
  if package.fingerprint is distinct from public.admin_snapshot(p_actor,p_user)->>'fingerprint' then
    return jsonb_build_object('error','export_stale');
  end if;
  before_stats := public.admin_metrics(p_user,true);
  select coalesce(jsonb_agg(to_jsonb(r)),'[]') into targets
    from public.admin_history_targets(p_user,case when p_mode='purge_old' then cutoff end) r
    where p_mode<>'delete_account';
  with historical_refs as (
    select distinct i->>'path' as path from jsonb_to_recordset(targets) r(images jsonb)
    cross join lateral jsonb_array_elements(case when jsonb_typeof(r.images)='array' then r.images else '[]' end) i
    where i->>'path' is not null
  ), keep as (
    select distinct i->>'path' as path from public.admin_records(p_user) r
    cross join lateral jsonb_array_elements(case when jsonb_typeof(r.images)='array' then r.images else '[]' end) i
    where i->>'path' is not null and not exists(
      select 1 from jsonb_to_recordset(targets) t(module text,id uuid) where t.module=r.module and t.id=r.id
    )
  ), selected as (
    select a.* from public.admin_assets(p_user) a
    where p_mode='delete_account' or (
      a.bucket_id in ('archive-thumbnails','record-thumbnails','movie-images','travel-images','social-images','diary-images','wishlist-images')
      and exists(select 1 from historical_refs h where h.path=a.path
        or (a.bucket_id='archive-thumbnails' and split_part(h.path,'/',3)=a.asset_key||'.webp'))
      and not exists(select 1 from keep k where k.path=a.path
        or (a.bucket_id='archive-thumbnails' and split_part(k.path,'/',3)=a.asset_key||'.webp'))
    )
  ), enqueued as (
    insert into public.admin_asset_jobs(bucket_id,path,target_user_id,bytes)
      select bucket_id,path,p_user,bytes from selected on conflict(bucket_id,path) do update set available_at=now()
      returning bytes,bucket_id
  ) select count(*) filter(where bucket_id<>'backups'),coalesce(sum(bytes),0) into file_count,file_bytes from enqueued;

  if p_mode='delete_account' then
    -- Deprecated UUID ownership can still have an Auth FK. Keep the operational
    -- owner_id and physical object intact for the Storage API cleanup worker.
    if exists(select 1 from pg_attribute where attrelid='storage.objects'::regclass and attname='owner' and not attisdropped) then
      execute 'update storage.objects set owner=null where owner=$1' using p_user;
    end if;
    delete from auth.users where id=p_user;
    after_stats := jsonb_build_object('total',0,'photos',0,'bytes',0);
  else
    delete from public.entries where user_id=p_user and id in (select (r->>'id')::uuid from jsonb_array_elements(targets) r
      where r->>'module' in ('focus','book','exercise','movie','trip','checkin'));
    delete from public.tasks where user_id=p_user and id in (select (r->>'id')::uuid from jsonb_array_elements(targets) r where r->>'module'='task');
    delete from public.social_record where user_id=p_user and id in (select (r->>'id')::uuid from jsonb_array_elements(targets) r where r->>'module'='social');
    delete from public.essay_record where user_id=p_user and id in (select (r->>'id')::uuid from jsonb_array_elements(targets) r where r->>'module'='essay');
    delete from public.diary_entry where user_id=p_user and id in (select (r->>'id')::uuid from jsonb_array_elements(targets) r where r->>'module'='diary');
    delete from public.wishlist_logs where user_id=p_user and id in (select (r->>'id')::uuid from jsonb_array_elements(targets) r where r->>'module'='wish_log');
    after_stats := public.admin_metrics(p_user,true);
  end if;
  removed := (before_stats->>'total')::bigint-(after_stats->>'total')::bigint;
  insert into public.admin_audit_logs(actor_id,target_user_id,action,target_date_to,record_count,photo_count,before_data,after_data,ip)
    values(p_actor,p_user,p_mode,case when p_mode='purge_old' then cutoff-1 else null end,removed,file_count,before_stats,
      after_stats||jsonb_build_object('package_id',p_export,'queued_bytes',file_bytes),p_ip);
  return jsonb_build_object('removed',removed,'photo_count',file_count,'bytes',file_bytes);
end;
$$;

commit;
