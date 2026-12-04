begin;

-- ImageKit owns these files. Legacy Storage jobs cannot release or block them.
create function public.skip_imagekit_storage_cleanup() returns trigger
language plpgsql set search_path='' as $$
begin
  if public.imagekit_asset_key(new.path) is not null then return null; end if;
  return new;
end;
$$;
revoke all on function public.skip_imagekit_storage_cleanup() from public,anon,authenticated;
create trigger imagekit_skip_storage_cleanup before insert on public.record_photo_cleanup
for each row execute function public.skip_imagekit_storage_cleanup();
delete from public.record_photo_cleanup where public.imagekit_asset_key(path) is not null;

-- A record restore needs to validate the old paths before the archive projection
-- becomes active again. Only referenced images still in the 30-day window qualify.
create or replace function public.imagekit_asset_metadata(p_owner uuid,p_path text) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('url',a.file_url,'fileId',a.file_id)
  from public.imagekit_record_assets a
  where a.id=public.imagekit_asset_key(p_path) and a.user_id=p_owner and a.kind<>'avatar'
    and (auth.uid()=p_owner or auth.uid() is null and current_setting('role',true)='service_role')
    and a.record_id::text=split_part(p_path,'/',2) and a.file_id is not null and a.deleted_at is null
    and (a.delete_after is null or (a.delete_after>now() and a.delete_attempts=0 and a.delete_error is null
      and exists(select 1 from public.archive_sync_records r where r.user_id=a.user_id
        and r.entity=public.imagekit_asset_entity(a.kind) and r.uuid=a.record_id
        and r.deleted_at is not null and r.payload->>'archive_purged' is distinct from 'true'
        and public.imagekit_asset_in_record(a.kind,a.id,r.payload))));
$$;

create or replace function public.queue_removed_imagekit_assets() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  snapshot public.archive_sync_records := case when tg_op='DELETE' then old else new end;
  instant timestamptz := clock_timestamp();
  expired boolean := tg_op='DELETE' or snapshot.payload->>'archive_purged' is not distinct from 'true';
begin
  if expired then
    update public.imagekit_record_assets a set delete_after=least(a.delete_after,greatest(instant,a.upload_until))
      where a.user_id=snapshot.user_id and a.record_id=snapshot.uuid and a.deleted_at is null
        and snapshot.entity=public.imagekit_asset_entity(a.kind)
        and a.delete_error is distinct from 'ImageKit 正在删除';
  elsif snapshot.deleted_at is not null then
    update public.imagekit_record_assets a set delete_after=greatest(a.delete_after,
        snapshot.deleted_at+interval '30 days',instant,a.upload_until)
      where a.user_id=snapshot.user_id and a.record_id=snapshot.uuid and a.deleted_at is null
        and snapshot.entity=public.imagekit_asset_entity(a.kind)
        and public.imagekit_asset_in_record(a.kind,a.id,snapshot.payload)
        and a.delete_error is null;
  else
    update public.imagekit_record_assets a set delete_after=null
      where a.user_id=snapshot.user_id and a.record_id=snapshot.uuid and a.deleted_at is null
        and snapshot.entity=public.imagekit_asset_entity(a.kind)
        and a.delete_after>instant and a.delete_attempts=0 and a.delete_error is null
        and public.imagekit_asset_in_record(a.kind,a.id,snapshot.payload);
    if tg_op='UPDATE' and old.deleted_at is null then
      update public.imagekit_record_assets a set delete_after=coalesce(a.delete_after,greatest(instant+interval '7 days',a.upload_until))
        where a.user_id=snapshot.user_id and a.record_id=snapshot.uuid and a.deleted_at is null
          and snapshot.entity=public.imagekit_asset_entity(a.kind)
          and public.imagekit_asset_in_record(a.kind,a.id,old.payload)
          and not public.imagekit_asset_in_record(a.kind,a.id,snapshot.payload);
    end if;
  end if;
  return null;
end;
$$;

drop trigger imagekit_cleanup_on_archive_change on public.archive_sync_records;
create trigger imagekit_cleanup_on_archive_change
after insert or update of payload,deleted_at or delete on public.archive_sync_records
for each row execute function public.queue_removed_imagekit_assets();

create or replace function public.queue_imagekit_asset_delete(p_owner uuid,p_id uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare
  asset public.imagekit_record_assets;
  snapshot public.archive_sync_records;
  instant timestamptz := clock_timestamp();
  deadline timestamptz;
begin
  select * into asset from public.imagekit_record_assets a
  where a.id=p_id and a.user_id=p_owner and a.deleted_at is null for update;
  if not found then return false; end if;
  if asset.kind='avatar' then
    if exists(select 1 from public.profiles p where p.id=p_owner and p.avatar_file_id=asset.file_id) then return false; end if;
    deadline := instant;
  else
    select * into snapshot from public.archive_sync_records r
      where r.user_id=p_owner and r.entity=public.imagekit_asset_entity(asset.kind) and r.uuid=asset.record_id;
    if snapshot.deleted_at is null and public.imagekit_asset_in_record(asset.kind,asset.id,snapshot.payload) then
      return false;
    end if;
    deadline := case when snapshot.payload->>'archive_purged'='true' then instant
      when snapshot.deleted_at is not null and public.imagekit_asset_in_record(asset.kind,asset.id,snapshot.payload)
        then snapshot.deleted_at+interval '30 days'
      else instant+interval '7 days' end;
  end if;
  update public.imagekit_record_assets set delete_after=coalesce(asset.delete_after,greatest(deadline,instant,asset.upload_until))
    where id=asset.id;
  return true;
end;
$$;

create or replace function public.queue_closed_account_imagekit_assets() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  update public.imagekit_record_assets set delete_after=least(delete_after,greatest(clock_timestamp(),upload_until))
    where user_id=old.id and deleted_at is null and delete_error is distinct from 'ImageKit 正在删除';
  return null;
end;
$$;

-- Publish media through the existing cursor without creating a record edit.
create function public.project_imagekit_media_change() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  media jsonb;
  contents jsonb;
begin
  if current_setting('role',true) is distinct from 'service_role'
    or current_setting('xingxuji.imagekit_media_write',true) is distinct from
      tg_table_name||':'||new.id::text||':'||new.user_id::text then
    return new;
  end if;
  if tg_when='BEFORE' then
    new.updated_at := old.updated_at;
    return new;
  end if;
  contents := to_jsonb(new);
  select jsonb_object_agg(key,value) into media from jsonb_each(contents)
    where key in ('images','image_urls','cover_path','cover_url','cover_file_id','poster_url','payload')
      and value is distinct from to_jsonb(old)->key;
  if media is not null then
    update public.archive_sync_records r
      set payload=r.payload||media,changed_at=clock_timestamp()
      where r.user_id=new.user_id and r.entity=public.archive_entity(tg_table_name,contents->>'kind')
        and r.uuid=new.id and r.deleted_at is null and r.payload is distinct from r.payload||media;
  end if;
  return null;
end;
$$;
revoke all on function public.project_imagekit_media_change() from public,anon,authenticated;
do $$
declare target text;
begin
  foreach target in array array['entries','social_record','essay_record','diary_entry','wishlist','wishlist_logs','contacts'] loop
    execute format('create trigger zz_imagekit_preserve_version before update on public.%I
      for each row execute function public.project_imagekit_media_change()',target);
    execute format('create trigger zz_imagekit_project_media after update on public.%I
      for each row execute function public.project_imagekit_media_change()',target);
  end loop;
end;
$$;

alter function public.attach_verified_imagekit_photo(uuid,uuid,text,boolean) rename to attach_verified_imagekit_photo_impl;
revoke all on function public.attach_verified_imagekit_photo_impl(uuid,uuid,text,boolean) from public,anon,authenticated,service_role;

create function public.attach_verified_imagekit_photo(p_owner uuid,p_id uuid,p_caption text default '',p_artwork boolean default false)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  asset public.imagekit_record_assets;
  snapshot public.archive_sync_records;
  entity_name text;
  target text;
  target_key text;
  field_name text;
  kind_filter text;
  legacy_file text;
  legacy_path text;
  new_path text;
  gallery jsonb;
  new_item jsonb;
  old_apply text := current_setting('xingxuji.archive_apply',true);
  old_media text := current_setting('xingxuji.imagekit_media_write',true);
  attached boolean := false;
begin
  p_caption := coalesce(p_caption,'');
  if char_length(p_caption)>500 then raise exception '照片说明不能超过 500 字。' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_owner::text,0));
  select * into asset from public.imagekit_record_assets where id=p_id and user_id=p_owner
    and file_id is not null and delete_after is null and deleted_at is null;
  entity_name := public.imagekit_asset_entity(asset.kind);
  if entity_name is null or (p_artwork and asset.kind not in ('book','movie')) then return false; end if;
  select * into snapshot from public.archive_sync_records
    where user_id=p_owner and entity=entity_name and uuid=asset.record_id and deleted_at is null;
  if not found then return false; end if;
  target := case when asset.kind in ('book','exercise','movie','trip') then 'entries' else entity_name end;
  target_key := target||':'||asset.record_id::text;
  field_name := case when asset.kind='wish-log' then 'image_urls' else 'images' end;
  kind_filter := case when target='entries' then format(' AND kind=%L',asset.kind) else '' end;
  legacy_file := overlay(p_id::text placing '4' from 15 for 1)||'.webp';
  legacy_path := p_owner::text||'/'||asset.record_id::text||'/'||legacy_file;
  new_path := p_owner::text||'/'||asset.record_id::text||'/'||p_id::text||'.webp';
  perform set_config('xingxuji.archive_apply',target_key,true);
  perform set_config('xingxuji.imagekit_media_write',target_key||':'||p_owner::text,true);

  -- Earlier clients may have synced the same local photo as a v4 thumbnail.
  if asset.kind='wish-cover' and snapshot.payload->>'cover_path'=legacy_path then
    perform 1 from public.wishlist where id=asset.record_id and user_id=p_owner and cover_path=legacy_path for update nowait;
    if found then
      perform 1 from public.imagekit_record_assets where id=p_id and user_id=p_owner and delete_after is null and deleted_at is null for update;
      if found then
        update public.wishlist set cover_path=new_path where id=asset.record_id and user_id=p_owner;
        attached := true;
      end if;
    end if;
  elsif snapshot.payload->field_name @> jsonb_build_array(jsonb_build_object('path',legacy_path))
      and p_artwork=(snapshot.payload#>>'{payload,artwork_file}' is not distinct from legacy_file) then
    execute format('select %I from public.%I where id=$1 and user_id=$2%s for update nowait',
      field_name,target,kind_filter) into gallery using asset.record_id,p_owner;
    perform 1 from public.imagekit_record_assets where id=p_id and user_id=p_owner and delete_after is null and deleted_at is null for update;
    if found and gallery @> jsonb_build_array(jsonb_build_object('path',legacy_path)) then
      new_item := jsonb_build_object('path',new_path,'url',asset.file_url,'fileId',asset.file_id,'caption',p_caption);
      select coalesce(jsonb_agg(case when item->>'path'=legacy_path then new_item else item end order by idx),'[]'::jsonb)
        into gallery from jsonb_array_elements(gallery) with ordinality as photos(item,idx)
        where item->>'path' is distinct from legacy_path or not gallery @> jsonb_build_array(jsonb_build_object('path',new_path));
      if p_artwork then
        execute format('update public.entries set images=$1,%I=$2,payload=payload||jsonb_build_object(''artwork_file'',$3)
          where id=$4 and user_id=$5%s',case when asset.kind='book' then 'cover_url' else 'poster_url' end,kind_filter)
          using gallery,asset.file_url,p_id::text||'.webp',asset.record_id,p_owner;
      else
        execute format('update public.%I set %I=$1 where id=$2 and user_id=$3%s',target,field_name,kind_filter)
          using gallery,asset.record_id,p_owner;
      end if;
      attached := true;
    end if;
  end if;
  if not attached then
    attached := public.attach_verified_imagekit_photo_impl(p_owner,p_id,p_caption,p_artwork);
  end if;
  perform set_config('xingxuji.archive_apply',coalesce(old_apply,''),true);
  perform set_config('xingxuji.imagekit_media_write',coalesce(old_media,''),true);
  return attached;
end;
$$;
revoke all on function public.attach_verified_imagekit_photo(uuid,uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.attach_verified_imagekit_photo(uuid,uuid,text,boolean) to service_role;

create function public.restore_verified_imagekit_photo(p_owner uuid,p_id uuid,p_caption text default '',
  p_artwork boolean default false,p_media_only boolean default false)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  asset public.imagekit_record_assets;
  snapshot public.archive_sync_records;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_owner::text,0));
  select * into asset from public.imagekit_record_assets a where a.id=p_id and a.user_id=p_owner
    and a.file_id is not null and a.deleted_at is null
    and a.delete_attempts=0 and a.delete_error is null for update;
  if not found or public.imagekit_asset_entity(asset.kind) is null then return false; end if;
  select * into snapshot from public.archive_sync_records r where r.user_id=p_owner
    and r.entity=public.imagekit_asset_entity(asset.kind) and r.uuid=asset.record_id;
  if snapshot.deleted_at is not null or (snapshot.uuid is null and not p_media_only) then
    return false;
  end if;
  if asset.delete_after is null then
    return p_media_only or public.imagekit_asset_in_record(asset.kind,asset.id,snapshot.payload);
  end if;
  if asset.delete_after<=clock_timestamp() then
    return false;
  end if;
  update public.imagekit_record_assets set delete_after=null where id=asset.id;
  if p_media_only or public.attach_verified_imagekit_photo(p_owner,p_id,p_caption,p_artwork) then return true; end if;
  update public.imagekit_record_assets set delete_after=asset.delete_after where id=asset.id;
  return false;
end;
$$;
revoke all on function public.restore_verified_imagekit_photo(uuid,uuid,text,boolean,boolean) from public,anon,authenticated;
grant execute on function public.restore_verified_imagekit_photo(uuid,uuid,text,boolean,boolean) to service_role;

notify pgrst,'reload schema';
commit;
