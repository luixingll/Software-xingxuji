begin;

-- Late browser uploads need the same verified asset and owner/record checks as inline saves.
create function public.attach_verified_imagekit_photo(p_owner uuid,p_id uuid,p_caption text default '',p_artwork boolean default false) returns boolean
language plpgsql security definer set search_path='' as $$
declare
  asset public.imagekit_record_assets;
  target text;
  field_name text;
  kind_filter text := '';
  active_filter text := '';
  gallery jsonb;
  artwork_file text;
  cover_path text;
  cover_url text;
  ref_path text;
  item jsonb;
  cap integer;
  used integer;
begin
  p_caption := coalesce(p_caption,'');
  if char_length(p_caption)>500 then raise exception '照片说明不能超过 500 字。' using errcode='22023'; end if;
  select * into asset from public.imagekit_record_assets where id=p_id and user_id=p_owner
    and file_id is not null and delete_after is null and deleted_at is null;
  if not found or asset.kind='avatar' or (p_artwork and asset.kind not in ('book','movie')) then return false; end if;

  target := case when asset.kind in ('book','exercise','movie','trip') then 'entries' else public.imagekit_asset_entity(asset.kind) end;
  if target is null then return false; end if;
  field_name := case when asset.kind='wish-log' then 'image_urls' else 'images' end;
  if target='entries' then kind_filter := format(' AND kind=%L',asset.kind); end if;
  if target='essay_record' then active_filter := ' AND deleted_at IS NULL'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_owner::text,0));

  if asset.kind='wish-cover' then
    select w.cover_path,w.cover_url into cover_path,cover_url from public.wishlist w
      where id=asset.record_id and user_id=p_owner for update nowait;
    if not found then return false; end if;
  else
    execute format('select %I,%s from public.%I where id=$1 and user_id=$2%s%s for update nowait',
      field_name,case when target='entries' then 'payload->>''artwork_file''' else 'null::text' end,target,kind_filter,active_filter)
      into gallery,artwork_file using asset.record_id,p_owner;
    if gallery is null then return false; end if;
  end if;

  -- A concurrent discard must complete before the final eligibility check.
  select * into asset from public.imagekit_record_assets where id=p_id and user_id=p_owner
    and file_id is not null and delete_after is null and deleted_at is null for update;
  if not found then return false; end if;
  ref_path := p_owner::text||'/'||asset.record_id::text||'/'||asset.id::text||'.webp';
  if asset.kind='wish-cover' then
    if cover_path=ref_path then return true; end if;
    if cover_path is not null or cover_url is not null then return false; end if;
    update public.wishlist set cover_path=ref_path where id=asset.record_id and user_id=p_owner;
    return true;
  end if;

  item := jsonb_build_object('path',ref_path,'url',asset.file_url,'fileId',asset.file_id,'caption',p_caption);
  if p_artwork then
    if artwork_file=asset.id::text||'.webp' then return true; end if;
    if nullif(artwork_file,'') is not null then return false; end if;
    if asset.kind='book' then
      update public.entries e set cover_url=asset.file_url,images=images||jsonb_build_array(item),
        payload=payload||jsonb_build_object('artwork_file',asset.id::text||'.webp')
        where e.user_id=p_owner and e.id=asset.record_id and e.kind='book' and e.cover_url is null;
    else
      update public.entries set poster_url=asset.file_url,images=images||jsonb_build_array(item),
        payload=payload||jsonb_build_object('artwork_file',asset.id::text||'.webp')
        where user_id=p_owner and id=asset.record_id and kind='movie' and poster_url is null;
    end if;
    return found;
  end if;
  if gallery @> jsonb_build_array(jsonb_build_object('path',ref_path)) then return true; end if;
  cap := case asset.kind when 'contact' then 1 when 'trip' then 12
    when 'exercise' then 6 when 'essay' then 6 when 'diary' then 6 when 'wish-log' then 6 else 9 end;
  select count(*) into used from jsonb_array_elements(gallery) as photos(photo)
    where asset.kind not in ('book','movie') or split_part(photo->>'path','/',3) is distinct from nullif(artwork_file,'') or photo->>'path' is null;
  if used>=cap then return false; end if;
  execute format('update public.%I set %I=%I||$1 where id=$2 and user_id=$3%s%s',target,field_name,field_name,kind_filter,active_filter)
    using jsonb_build_array(item),asset.record_id,p_owner;
  return true;
end;
$$;
revoke all on function public.attach_verified_imagekit_photo(uuid,uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.attach_verified_imagekit_photo(uuid,uuid,text,boolean) to service_role;

create or replace function public.queue_imagekit_asset_delete(p_owner uuid,p_id uuid) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  -- Read the live record references after acquiring the lock shared with attachment.
  perform 1 from public.imagekit_record_assets a where a.id=p_id and a.user_id=p_owner and a.deleted_at is null for update;
  if not found then return false; end if;
  update public.imagekit_record_assets a set delete_after=coalesce(a.delete_after,greatest(now(),a.upload_until))
  where a.id=p_id and a.user_id=p_owner and a.deleted_at is null
    and not exists(select 1 from public.profiles p where a.kind='avatar' and p.id=a.user_id and p.avatar_file_id=a.file_id)
    and not exists(select 1 from public.archive_sync_records r where r.user_id=a.user_id
      and r.entity=public.imagekit_asset_entity(a.kind) and r.uuid=a.record_id
      and r.deleted_at is null and public.imagekit_asset_in_record(a.kind,a.id,r.payload));
  return found;
end;
$$;

notify pgrst,'reload schema';
commit;
