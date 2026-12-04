begin;

-- Reading and exercise reuse the existing entries.images column and thumbnail policies.
alter table public.entries add column if not exists cover_url text;
alter table public.entries drop constraint entries_image_array;
alter table public.entries add constraint entries_image_array check (
  jsonb_typeof(images)='array' and (kind in ('book','exercise','movie','trip') or images='[]')
);

alter table public.imagekit_record_assets drop constraint imagekit_record_assets_kind_check;
alter table public.imagekit_record_assets add constraint imagekit_record_assets_kind_check
  check (kind in ('avatar','book','exercise','movie','trip','social','contact','essay','diary','wish-cover','wish-log'));

create or replace function public.imagekit_asset_entity(p_kind text) returns text
language sql immutable set search_path='' as $$
  select case p_kind when 'book' then 'book_record' when 'exercise' then 'sport_record'
    when 'movie' then 'movie_record' when 'trip' then 'travel_record' when 'social' then 'social_record'
    when 'contact' then 'contacts' when 'essay' then 'essay_record' when 'diary' then 'diary_entry'
    when 'wish-cover' then 'wishlist' when 'wish-log' then 'wishlist_logs' end;
$$;

create or replace function public.normalize_legacy_archive_photo_refs(p_entity text,p_owner uuid,p_record uuid,p_payload jsonb)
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
    when p_entity in ('book_record','sport_record','movie_record','travel_record','social_record','essay_record','diary_entry','contacts') then 'images' end;
  if field_name is null then return result; end if;
  images := result->field_name;
  if jsonb_typeof(images) is distinct from 'array' then
    if p_entity in ('book_record','sport_record','movie_record','travel_record') and jsonb_typeof(result#>'{payload,images}')='array'
      then images := result#>'{payload,images}';
    else return result;
    end if;
  end if;
  if p_entity in ('book_record','sport_record','movie_record','travel_record') then result := result #- '{payload,images}'; end if;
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
  if new.kind not in ('book', 'exercise', 'movie', 'trip') then return new; end if;
  bucket := case new.kind when 'book' then 'record-thumbnails' when 'exercise' then 'record-thumbnails' when 'movie' then 'movie-images' else 'travel-images' end;
  if tg_op = 'UPDATE' and new.id = old.id and new.user_id = old.user_id and new.kind = old.kind then
    if new.images is not distinct from old.images then return new; end if;
    previous_images := old.images;
  end if;

  if jsonb_typeof(new.images) is distinct from 'array' then
    raise exception '照片必须是数组。' using errcode = '22023';
  end if;
  select count(*) into image_count from jsonb_array_elements(new.images) as gallery(item)
    where new.kind not in ('book','movie') or split_part(item->>'path','/',3) is distinct from
      nullif(new.payload->>'artwork_file','') or item->>'path' is null;
  -- Old travel records could contain more than 12 links. Allow retaining or removing them.
  if image_count > (case new.kind when 'book' then 9 when 'exercise' then 6 when 'movie' then 9 else 12 end)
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
  target := case when p_entity in ('book_record','sport_record','movie_record','travel_record') then 'entries'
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
    and kind=case when p_entity='book_record' then 'book' when p_entity='sport_record' then 'exercise' when p_entity='movie_record' then 'movie' else 'trip' end and images is distinct from photos;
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
      or exists (select 1 from public.entries e where e.user_id=p_user and e.kind in ('book','exercise') and e.id::text=split_part(p_path,'/',2)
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

create or replace function public.queue_removed_directory_photo() returns trigger language plpgsql security definer set search_path='' as $$
declare
  removed_path text;
  remaining jsonb := case when tg_op='UPDATE' then new.images else '[]' end;
begin
  if tg_table_name='entries' and to_jsonb(old)->>'kind' not in ('book','exercise') then return null; end if;
  for removed_path in select photo->>'path' from jsonb_array_elements(old.images) photo
    where photo->>'path' is not null and not (remaining @> jsonb_build_array(jsonb_build_object('path',photo->>'path')))
    order by photo->>'path'
  loop
    perform pg_advisory_xact_lock(hashtextextended('record-thumbnails/'||removed_path,37008));
    if not public.record_photo_is_linked(old.user_id,'record-thumbnails',removed_path) then
      insert into public.record_photo_cleanup(user_id,bucket_id,path)
        select old.user_id,'record-thumbnails',removed_path where exists(select 1 from auth.users where id=old.user_id)
        on conflict do nothing;
    end if;
  end loop;
  return null;
end;
$$;

commit;
