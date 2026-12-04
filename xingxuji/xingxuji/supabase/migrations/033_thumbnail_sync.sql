begin;

-- Managed references keep the existing account/record/photo.webp format. Only the thumbnail is stored.
create function public.archive_thumbnail_exists(p_owner uuid, p_path text) returns boolean
language sql stable security invoker set search_path='' as $$
  select exists (
    select 1 from storage.objects
    where owner_id=p_owner::text and (
      (bucket_id='archive-thumbnails' and name=p_owner::text||'/'||replace(split_part(p_path,'/',3),'.webp','_thumb.webp'))
      or (bucket_id='record-thumbnails' and name=p_path)
    )
  );
$$;
revoke all on function public.archive_thumbnail_exists(uuid,text) from public,anon;
grant execute on function public.archive_thumbnail_exists(uuid,text) to authenticated,service_role;

create function public.normalize_archive_photo_refs(p_entity text,p_owner uuid,p_record uuid,p_payload jsonb)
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
    when p_entity in ('movie_record','travel_record','social_record','diary_entry') then 'images' end;
  if field_name is null then return result; end if;
  images := result->field_name;
  if jsonb_typeof(images) is distinct from 'array' then
    if p_entity in ('movie_record','travel_record') and jsonb_typeof(result#>'{payload,images}')='array'
      then images := result#>'{payload,images}';
    else return result;
    end if;
  end if;
  if p_entity in ('movie_record','travel_record') then result := result #- '{payload,images}'; end if;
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
revoke all on function public.normalize_archive_photo_refs(text,uuid,uuid,jsonb) from public,anon;
grant execute on function public.normalize_archive_photo_refs(text,uuid,uuid,jsonb) to authenticated;

-- Keep old objects available to existing owners for recovery. New uploads use archive-thumbnails.
create policy record_origins_no_insert on storage.objects as restrictive for insert
  with check (bucket_id not in ('movie-images','travel-images','social-images','wishlist-images','wishlist-covers','diary-images'));
create policy record_origins_no_update on storage.objects as restrictive for update
  using (bucket_id not in ('movie-images','travel-images','social-images','wishlist-images','wishlist-covers','diary-images'))
  with check (bucket_id not in ('movie-images','travel-images','social-images','wishlist-images','wishlist-covers','diary-images'));


create or replace function public.validate_entry_photos()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  bucket text;
  previous_images jsonb := '[]';
  photo jsonb;
  photo_path text;
  photo_url text;
  image_count integer;
begin
  if new.kind not in ('movie', 'trip') then return new; end if;
  bucket := case new.kind when 'movie' then 'movie-images' else 'travel-images' end;
  if tg_op = 'UPDATE' and new.id = old.id and new.user_id = old.user_id and new.kind = old.kind then
    if new.images is not distinct from old.images then return new; end if;
    previous_images := old.images;
  end if;

  if jsonb_typeof(new.images) is distinct from 'array' then
    raise exception '照片必须是数组。' using errcode = '22023';
  end if;
  image_count := jsonb_array_length(new.images);
  -- Old travel records could contain more than 12 links. Allow retaining or removing them.
  if image_count > (case new.kind when 'movie' then 9 else 12 end)
      and image_count > jsonb_array_length(previous_images) then
    raise exception '照片数量超过上限。' using errcode = '22023';
  end if;

  for photo in select value from jsonb_array_elements(new.images) order by value->>'path' loop
    photo_path := photo->>'path';
    photo_url := photo->>'url';
    if jsonb_typeof(photo) is distinct from 'object' or not (photo ?& array['url', 'path', 'caption'])
      or jsonb_typeof(photo->'path') not in ('string', 'null')
      or jsonb_typeof(photo->'url') not in ('string', 'null')
      or jsonb_typeof(photo->'caption') is distinct from 'string'
      or length(photo->>'caption') > 500
      or (photo_path is null and nullif(photo_url, '') is null)
      or (nullif(photo_url, '') is not null and photo_url !~* '^https?://[^/[:space:]]+[^[:space:]]*$')
      or (photo_path is not null and public.record_photo_path_is_valid(photo_path, new.user_id, new.id) is not true) then
      raise exception '照片链接、说明或文件路径无效。' using errcode = '22023';
    end if;

    if photo_path is not null and not (previous_images @> jsonb_build_array(jsonb_build_object('path', photo_path))) then
      perform pg_advisory_xact_lock(hashtextextended(bucket || '/' || photo_path, 37008));
      if exists (select 1 from public.record_photo_cleanup q
          where q.user_id = new.user_id and q.bucket_id = bucket and q.path = photo_path)
        or not public.archive_thumbnail_exists(new.user_id,photo_path) then
        raise exception '照片文件不存在或正在删除，请重新上传。' using errcode = '22023';
      end if;
    end if;
  end loop;
  return new;
end;
$$;

-- Older native sync stored photo references in the sync ledger but omitted the
-- corresponding web columns. Repair the projection after the bytes arrive,
-- without treating the repair as a new edit of the record.
create function public.repair_archive_photo_projection(p_entity text,p_uuid uuid,p_path text)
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
  target := case when p_entity in ('movie_record','travel_record') then 'entries'
    when p_entity in ('social_record','diary_entry','wishlist','wishlist_logs') then p_entity end;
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
    and kind=case when p_entity='movie_record' then 'movie' else 'trip' end and images is distinct from photos;
  else
    execute format('update public.%I set %I=$1 where user_id=$2 and id=$3 and %I is distinct from $1',target,field_name,field_name)
      using photos,owner_id,p_uuid;
  end if;
  perform set_config('xingxuji.archive_apply',coalesce(old_apply,''),true);
  return true;
end;
$$;
revoke all on function public.repair_archive_photo_projection(text,uuid,text) from public,anon;
grant execute on function public.repair_archive_photo_projection(text,uuid,text) to authenticated;

create or replace function public.validate_social_photos() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  previous_images jsonb := '[]';
  photo jsonb;
  photo_path text;
  photo_url text;
begin
  if tg_op = 'UPDATE' then
    if new.images is not distinct from old.images then return new; end if;
    previous_images := old.images;
  end if;
  if jsonb_typeof(new.images) is distinct from 'array' or jsonb_array_length(new.images) > 9 then
    raise exception '情谊记录最多保存 9 张照片。' using errcode = '22023';
  end if;
  for photo in select value from jsonb_array_elements(new.images) order by value->>'path' loop
    photo_path := photo->>'path';
    photo_url := photo->>'url';
    if jsonb_typeof(photo) is distinct from 'object' or not (photo ?& array['url','path','caption'])
      or jsonb_typeof(photo->'path') not in ('string','null')
      or jsonb_typeof(photo->'url') not in ('string','null')
      or jsonb_typeof(photo->'caption') is distinct from 'string' or length(photo->>'caption') > 240
      or (photo_path is null and nullif(photo_url, '') is null)
      or (nullif(photo_url, '') is not null and photo_url !~* '^https?://[^/[:space:]]+[^[:space:]]*$')
      or (photo_path is not null and public.record_photo_path_is_valid(photo_path, new.user_id, new.id) is not true) then
      raise exception '照片链接、说明或文件路径无效。' using errcode = '22023';
    end if;
    if photo_path is not null and not (previous_images @> jsonb_build_array(jsonb_build_object('path', photo_path))) then
      perform pg_advisory_xact_lock(hashtextextended('social-images/' || photo_path, 37008));
      if exists (select 1 from public.record_photo_cleanup q where q.user_id = new.user_id and q.bucket_id = 'social-images' and q.path = photo_path)
        or not public.archive_thumbnail_exists(new.user_id,photo_path) then
        raise exception '照片文件不存在或正在删除，请重新上传。' using errcode = '22023';
      end if;
    end if;
  end loop;
  return new;
end;
$$;

create or replace function public.validate_wishlist_photo(p_bucket text,p_owner uuid,p_id uuid,p_path text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if public.record_photo_path_is_valid(p_path,p_owner,p_id) is not true then
    raise exception '照片路径无效。' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_bucket || '/' || p_path,37008));
  if exists (select 1 from public.record_photo_cleanup q where q.user_id = p_owner and q.bucket_id = p_bucket and q.path = p_path)
    or not public.archive_thumbnail_exists(p_owner,p_path) then
    raise exception '照片无法读取，请重新上传。' using errcode = '22023';
  end if;
end;
$$;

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
        and public.archive_thumbnail_exists(p_owner,i.path)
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
  target := case when p_entity in ('profiles','tasks','diary_entry','social_record','wishlist','wishlist_logs') then p_entity
    when p_entity in ('study_record','book_record','sport_record','movie_record','travel_record','habit','habit_checkins','events') then 'entries'
    when p_entity='contacts' then null else '' end;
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

  if target is not null then
    perform set_config('xingxuji.archive_apply',target||':'||row_id::text,true);
    if p_deleted_at is not null then
      if p_entity='profiles' then raise exception 'profile cannot be removed'; end if;
      if target='entries' then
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

create or replace function public.push_archive_change_checked(
  p_entity text, p_uuid uuid, p_version_at timestamptz, p_deleted_at timestamptz,
  p_payload jsonb, p_base_at timestamptz
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  owner_id uuid := auth.uid();
  row_id uuid := case when p_entity='profiles' then owner_id else p_uuid end;
  current_row public.archive_sync_records;
begin
  if owner_id is null then raise exception 'sign in required'; end if;
  if p_version_at is null or jsonb_typeof(p_payload) is distinct from 'object'
      or octet_length(p_payload::text)>250000 then raise exception 'invalid archive change'; end if;
  p_payload := public.normalize_archive_photo_refs(p_entity,owner_id,row_id,p_payload);
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text,0));
  select * into current_row from public.archive_sync_records
    where user_id=owner_id and entity=p_entity and uuid=row_id;
  if found then
    if current_row.deleted_at is not distinct from p_deleted_at
      and (public.normalize_archive_photo_refs(p_entity,owner_id,row_id,current_row.payload)-'updated_at')=
        (p_payload-array['user_id','profile_id','sync_state','updated_at']) then
      return jsonb_build_object('conflict',false,'record',to_jsonb(current_row));
    end if;
    if current_row.version_at is distinct from p_base_at then
      return jsonb_build_object('conflict',true,'record',to_jsonb(current_row));
    end if;
    p_version_at := greatest(p_version_at,current_row.version_at+interval '1 microsecond');
  elsif p_base_at is not null then
    raise exception 'archive base no longer exists';
  end if;
  return jsonb_build_object('conflict',false,
    'record',to_jsonb(public.push_archive_change(p_entity,p_uuid,p_version_at,p_deleted_at,p_payload,p_base_at)));
end;
$$;

commit;
