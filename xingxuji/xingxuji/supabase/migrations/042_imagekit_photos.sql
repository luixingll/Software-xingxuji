create table public.imagekit_record_assets (
  id uuid primary key,
  user_id uuid not null,
  kind text not null check (kind in ('book','movie','trip','social','contact','essay','diary','wish-cover','wish-log')),
  record_id uuid not null,
  extension text not null check (extension in ('jpg','png','webp')),
  file_id text unique,
  file_url text,
  created_at timestamptz not null default now(),
  upload_until timestamptz,
  delete_after timestamptz,
  delete_attempts integer not null default 0,
  delete_error text,
  deleted_at timestamptz,
  check ((file_id is null) = (file_url is null))
);
alter table public.imagekit_record_assets enable row level security;
revoke all on public.imagekit_record_assets from public, anon, authenticated;
grant select, insert, update, delete on public.imagekit_record_assets to service_role;
create index imagekit_assets_owner_record on public.imagekit_record_assets(user_id, kind, record_id);
create index imagekit_assets_cleanup on public.imagekit_record_assets(delete_after) where deleted_at is null;
alter table public.wishlist add column cover_file_id text;

create function public.imagekit_asset_key(p_path text) returns uuid
language sql immutable set search_path='' as $$
  select case when split_part(p_path,'/',3) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}[.]webp$'
    then left(split_part(p_path,'/',3),36)::uuid end;
$$;

create function public.imagekit_asset_metadata(p_owner uuid,p_path text) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('url',file_url,'fileId',file_id)
  from public.imagekit_record_assets
  where id=public.imagekit_asset_key(p_path) and user_id=p_owner
    and (auth.uid()=p_owner or auth.uid() is null and current_setting('role',true)='service_role')
    and record_id::text=split_part(p_path,'/',2) and file_id is not null and deleted_at is null
    and delete_after is null;
$$;
revoke all on function public.imagekit_asset_metadata(uuid,text) from public,anon;
grant execute on function public.imagekit_asset_metadata(uuid,text) to authenticated,service_role;

create or replace function public.archive_thumbnail_exists(p_owner uuid,p_path text) returns boolean
language sql stable security invoker set search_path='' as $$
  select case when public.imagekit_asset_key(p_path) is not null then
    public.imagekit_asset_metadata(p_owner,p_path) is not null
  else exists(select 1 from storage.objects where owner_id=p_owner::text and not public.admin_asset_is_pending(bucket_id,name)
    and ((bucket_id='archive-thumbnails' and name=p_owner::text||'/'||replace(split_part(p_path,'/',3),'.webp','_thumb.webp'))
      or (bucket_id='record-thumbnails' and name=p_path))) end;
$$;

alter function public.normalize_archive_photo_refs(text,uuid,uuid,jsonb) rename to normalize_legacy_archive_photo_refs;
create function public.normalize_archive_photo_refs(p_entity text,p_owner uuid,p_record uuid,p_payload jsonb)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  result jsonb := public.normalize_legacy_archive_photo_refs(p_entity,p_owner,p_record,p_payload);
  field_name text;
  metadata jsonb;
begin
  if p_entity='wishlist' and public.imagekit_asset_key(result->>'cover_path') is not null then
    metadata := public.imagekit_asset_metadata(p_owner,result->>'cover_path');
    return result || jsonb_build_object('cover_url',metadata->>'url','cover_file_id',metadata->>'fileId');
  end if;
  field_name := case when p_entity='wishlist_logs' then 'image_urls' else 'images' end;
  if jsonb_typeof(result->field_name)='array' then
    result := result || jsonb_build_object(field_name,(
      select coalesce(jsonb_agg(case when public.imagekit_asset_key(photo->>'path') is null then photo
        else (photo - 'fileId') || jsonb_build_object('url','') ||
          coalesce(public.imagekit_asset_metadata(p_owner,photo->>'path'),'{}'::jsonb) end order by idx),'[]'::jsonb)
      from jsonb_array_elements(result->field_name) with ordinality as images(photo,idx)
    ));
  end if;
  return result;
end;
$$;
revoke all on function public.normalize_archive_photo_refs(text,uuid,uuid,jsonb) from public,anon;
grant execute on function public.normalize_archive_photo_refs(text,uuid,uuid,jsonb) to authenticated,service_role;

create function public.imagekit_asset_entity(p_kind text) returns text
language sql immutable set search_path='' as $$
  select case p_kind when 'book' then 'book_record' when 'movie' then 'movie_record' when 'trip' then 'travel_record'
    when 'social' then 'social_record' when 'contact' then 'contacts' when 'essay' then 'essay_record'
    when 'diary' then 'diary_entry' when 'wish-cover' then 'wishlist' when 'wish-log' then 'wishlist_logs' end;
$$;

create function public.imagekit_asset_in_record(p_kind text,p_id uuid,p_payload jsonb) returns boolean
language sql immutable set search_path='' as $$
  select case when p_kind='wish-cover' then
    coalesce(public.imagekit_asset_key(p_payload->>'cover_path')=p_id,false)
  else exists (
    select 1 from jsonb_array_elements(case
      when jsonb_typeof(p_payload->(case when p_kind='wish-log' then 'image_urls' else 'images' end))='array'
      then p_payload->(case when p_kind='wish-log' then 'image_urls' else 'images' end) else '[]'::jsonb end) photo
    where public.imagekit_asset_key(photo->>'path')=p_id
  ) end;
$$;

create function public.queue_imagekit_asset_delete(p_owner uuid,p_id uuid) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  update public.imagekit_record_assets a set delete_after=coalesce(a.delete_after,greatest(now(),a.upload_until))
  where a.id=p_id and a.user_id=p_owner and a.deleted_at is null
    and not exists(select 1 from public.archive_sync_records r where r.user_id=a.user_id
      and r.entity=public.imagekit_asset_entity(a.kind) and r.uuid=a.record_id
      and r.deleted_at is null
      and public.imagekit_asset_in_record(a.kind,a.id,r.payload));
  return found;
end;
$$;
revoke all on function public.queue_imagekit_asset_delete(uuid,uuid) from public,anon,authenticated;
grant execute on function public.queue_imagekit_asset_delete(uuid,uuid) to service_role;

create function public.queue_removed_imagekit_assets() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  snapshot public.archive_sync_records := case when tg_op='DELETE' then old else new end;
begin
  update public.imagekit_record_assets a
    set delete_after=coalesce(a.delete_after,greatest(now(),a.upload_until))
    where a.user_id=snapshot.user_id and a.record_id=snapshot.uuid and a.deleted_at is null
      and snapshot.entity=public.imagekit_asset_entity(a.kind)
      and public.imagekit_asset_in_record(a.kind,a.id,old.payload)
      and (tg_op='DELETE' or (snapshot.deleted_at is not null and old.deleted_at is null) or snapshot.payload->>'archive_purged'='true'
        or not public.imagekit_asset_in_record(a.kind,a.id,snapshot.payload));
  return null;
end;
$$;
revoke all on function public.queue_removed_imagekit_assets() from public,anon,authenticated;
create trigger imagekit_cleanup_on_archive_change
after update of payload, deleted_at or delete on public.archive_sync_records
for each row execute function public.queue_removed_imagekit_assets();

create function public.queue_closed_account_imagekit_assets() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  update public.imagekit_record_assets set delete_after=coalesce(delete_after,greatest(now(),upload_until))
  where user_id=old.id and deleted_at is null;
  return null;
end;
$$;
revoke all on function public.queue_closed_account_imagekit_assets() from public,anon,authenticated;
create trigger imagekit_cleanup_on_account_delete after delete on auth.users
for each row execute function public.queue_closed_account_imagekit_assets();

alter function public.restore_record_photo_references(jsonb,uuid,uuid,text,jsonb) rename to restore_legacy_photo_references;
create function public.restore_record_photo_references(p_list jsonb,p_owner uuid,p_record uuid,p_kind text,p_current jsonb)
returns jsonb language sql stable security invoker set search_path='' as $$
  select coalesce(jsonb_agg(photo || coalesce(public.imagekit_asset_metadata(p_owner,photo->>'path'),'{}'::jsonb)
    order by idx),'[]'::jsonb)
  from jsonb_array_elements(public.restore_legacy_photo_references(p_list,p_owner,p_record,p_kind,p_current))
    with ordinality as photos(photo,idx);
$$;
revoke all on function public.restore_record_photo_references(jsonb,uuid,uuid,text,jsonb) from public,anon;
grant execute on function public.restore_record_photo_references(jsonb,uuid,uuid,text,jsonb) to authenticated,service_role;

create function public.set_imagekit_cover_metadata() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  metadata jsonb;
begin
  new.cover_file_id := null;
  if public.imagekit_asset_key(new.cover_path) is not null then
    metadata := public.imagekit_asset_metadata(new.user_id,new.cover_path);
    new.cover_url := metadata->>'url';
    new.cover_file_id := metadata->>'fileId';
  end if;
  return new;
end;
$$;
revoke all on function public.set_imagekit_cover_metadata() from public,anon,authenticated;
create trigger imagekit_cover_metadata before insert or update of cover_path,cover_file_id on public.wishlist
for each row execute function public.set_imagekit_cover_metadata();
