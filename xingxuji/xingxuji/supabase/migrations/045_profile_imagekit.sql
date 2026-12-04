begin;

alter table public.profiles
  add column avatar_file_id text,
  add column avatar_local_path text check (avatar_local_path is null),
  add column registered_at timestamptz generated always as (created_at) stored,
  add column deleted_at timestamptz;
grant update(avatar_file_id) on public.profiles to authenticated;

alter table public.imagekit_record_assets drop constraint imagekit_record_assets_kind_check;
alter table public.imagekit_record_assets add constraint imagekit_record_assets_kind_check
  check (kind in ('avatar','book','movie','trip','social','contact','essay','diary','wish-cover','wish-log'));
alter table public.imagekit_record_assets add constraint imagekit_avatar_binding
  check (kind <> 'avatar' or (record_id=user_id and extension='webp'));

create function public.validate_profile_avatar() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='UPDATE' and new.avatar_url is not distinct from old.avatar_url and new.avatar_file_id is not distinct from old.avatar_file_id then
    return new;
  end if;
  if new.avatar_url ~* '^https://ik[.]imagekit[.]io/' then
    if new.avatar_file_id is null or not exists (
      select 1 from public.imagekit_record_assets a where a.user_id=new.id and a.record_id=new.id
        and a.kind='avatar' and a.file_id=new.avatar_file_id and a.file_url=new.avatar_url
        and a.deleted_at is null and a.delete_after is null for update
    ) then raise exception '头像链接与上传凭证不匹配。' using errcode='22023'; end if;
  else
    -- Existing releases may still replace a managed avatar with a legacy Storage URL.
    if tg_op='UPDATE' and new.avatar_url is distinct from old.avatar_url and new.avatar_file_id is not distinct from old.avatar_file_id then
      new.avatar_file_id := null;
    elsif new.avatar_file_id is not null then
      raise exception '头像链接与上传凭证不匹配。' using errcode='22023';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.validate_profile_avatar() from public,anon,authenticated;
create trigger validate_profile_avatar before insert or update of avatar_url,avatar_file_id on public.profiles
for each row execute function public.validate_profile_avatar();

create function public.queue_replaced_profile_avatar() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if old.avatar_file_id is not null and old.avatar_file_id is distinct from new.avatar_file_id then
    update public.imagekit_record_assets a set delete_after=coalesce(a.delete_after,greatest(now(),a.upload_until))
      where a.user_id=old.id and a.record_id=old.id and a.kind='avatar'
        and a.file_id=old.avatar_file_id and a.deleted_at is null;
  end if;
  return null;
end;
$$;
revoke all on function public.queue_replaced_profile_avatar() from public,anon,authenticated;
create trigger queue_replaced_profile_avatar after update of avatar_url,avatar_file_id on public.profiles
for each row execute function public.queue_replaced_profile_avatar();

create or replace function public.imagekit_asset_metadata(p_owner uuid,p_path text) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('url',file_url,'fileId',file_id)
  from public.imagekit_record_assets
  where id=public.imagekit_asset_key(p_path) and user_id=p_owner and kind <> 'avatar'
    and (auth.uid()=p_owner or auth.uid() is null and current_setting('role',true)='service_role')
    and record_id::text=split_part(p_path,'/',2) and file_id is not null and deleted_at is null
    and delete_after is null;
$$;

create or replace function public.queue_imagekit_asset_delete(p_owner uuid,p_id uuid) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  update public.imagekit_record_assets a set delete_after=coalesce(a.delete_after,greatest(now(),a.upload_until))
  where a.id=p_id and a.user_id=p_owner and a.deleted_at is null
    and not exists(select 1 from public.profiles p where a.kind='avatar' and p.id=a.user_id and p.avatar_file_id=a.file_id)
    and not exists(select 1 from public.archive_sync_records r where r.user_id=a.user_id
      and r.entity=public.imagekit_asset_entity(a.kind) and r.uuid=a.record_id
      and r.deleted_at is null and public.imagekit_asset_in_record(a.kind,a.id,r.payload));
  return found;
end;
$$;

create function public.queue_stale_profile_avatar(p_file_id text) returns void
language sql security definer set search_path='' as $$
  update public.imagekit_record_assets a set delete_after=coalesce(a.delete_after,greatest(now(),a.upload_until))
  where a.user_id=(select auth.uid()) and a.record_id=a.user_id and a.kind='avatar'
    and a.file_id=p_file_id and a.deleted_at is null
    and not exists(select 1 from public.profiles p where p.id=a.user_id and p.avatar_file_id=a.file_id);
$$;
revoke all on function public.queue_stale_profile_avatar(text) from public,anon;
grant execute on function public.queue_stale_profile_avatar(text) to authenticated;

-- Use the account registration time and serialize updates with browser writes.
create function public.archive_profile_projection(p_owner uuid,p_payload jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  current_profile public.profiles;
begin
  select * into current_profile from public.profiles where id=p_owner and id=(select auth.uid()) for update;
  if not found then raise exception 'account profile not found'; end if;
  if p_payload ? 'avatar_file_id' and not (p_payload ? 'avatar_url') then
    raise exception '头像链接与上传凭证必须同时提交。' using errcode='22023';
  end if;
  return (p_payload-array['avatar_local_path','avatar_cloud_copy','avatar_cached_url','avatar_sync_owner','profile_sync_fields','role','label','is_active'])
    || jsonb_build_object('id',p_owner,'created_at',current_profile.created_at,'registered_at',current_profile.registered_at)
    || case when p_payload ? 'avatar_url' then jsonb_build_object('avatar_url',p_payload->'avatar_url','avatar_file_id',p_payload->'avatar_file_id')
      else jsonb_build_object('avatar_url',current_profile.avatar_url,'avatar_file_id',current_profile.avatar_file_id) end;
end;
$$;
revoke all on function public.archive_profile_projection(uuid,jsonb) from public,anon;
grant execute on function public.archive_profile_projection(uuid,jsonb) to authenticated;


create or replace function public.prepare_profile_update() returns trigger
language plpgsql security invoker set search_path='' as $$
declare
  sync_version text := nullif(current_setting('xingxuji.profile_version',true),'');
begin
  new.nickname := regexp_replace(new.nickname,'^[[:space:]]+|[[:space:]]+$','','g');
  if sync_version is not null and current_setting('xingxuji.archive_apply',true)='profiles:'||new.id::text then
    new.updated_at := sync_version::timestamptz;
  else
    new.updated_at := greatest(clock_timestamp(),old.updated_at+interval '1 microsecond');
  end if;
  return new;
end;
$$;

-- Keep legacy avatars until the account user replaces them.
update public.archive_sync_records r
set payload=r.payload || jsonb_build_object('registered_at',p.registered_at,'avatar_file_id',p.avatar_file_id)
from public.profiles p where r.entity='profiles' and r.user_id=p.id and r.uuid=p.id;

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
  if p_entity='profiles' then
    p_payload := public.archive_profile_projection(owner_id,p_payload);
  end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text,0));
  select * into current_row from public.archive_sync_records
    where user_id=owner_id and entity=p_entity and uuid=row_id;
  if found and (current_row.version_at > p_version_at
    or (current_row.version_at=p_version_at and (current_row.deleted_at is not null or p_deleted_at is null))) then
    if p_entity='profiles' and p_payload ? 'avatar_file_id' then
      perform public.queue_stale_profile_avatar(p_payload->>'avatar_file_id');
    end if;
    return current_row;
  end if;
  if p_entity <> 'profiles' and found and current_row.version_at is distinct from p_base_at and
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
        and attname in ('avatar_url','avatar_file_id','nickname','bio','motto','birthday','birthday_calendar','location','theme','duration_mode')
        and (data ? attname);
      if updates is not null then
        perform set_config('xingxuji.profile_version',p_version_at::text,true);
        execute format('update public.profiles p set %s from jsonb_populate_record(null::public.profiles,$1) r where p.id=$2
          returning to_jsonb(p)-array[''role'',''avatar_local_path'',''deleted_at'']',updates)
          into p_payload using data,owner_id;
        get diagnostics affected = row_count;
        perform set_config('xingxuji.profile_version','',true);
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
  if p_entity='profiles' then
    p_payload := public.archive_profile_projection(owner_id,p_payload);
  end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text,0));
  select * into current_row from public.archive_sync_records
    where user_id=owner_id and entity=p_entity and uuid=row_id;
  if found then
    if current_row.deleted_at is not distinct from p_deleted_at and
      (case when p_entity='profiles' then (current_row.payload-'updated_at') @>
          (p_payload-array['user_id','profile_id','sync_state','updated_at'])
        else (public.normalize_archive_photo_refs(p_entity,owner_id,row_id,current_row.payload)-'updated_at')=
          (p_payload-array['user_id','profile_id','sync_state','updated_at']) end) then
      return jsonb_build_object('conflict',false,'record',to_jsonb(current_row));
    end if;
    if current_row.version_at is distinct from p_base_at then
      if p_entity <> 'profiles' then return jsonb_build_object('conflict',true,'record',to_jsonb(current_row)); end if;
      if p_version_at <= current_row.version_at then
        perform public.queue_stale_profile_avatar(p_payload->>'avatar_file_id');
        return jsonb_build_object('conflict',false,'record',to_jsonb(current_row));
      end if;
    end if;
    p_version_at := greatest(p_version_at,current_row.version_at+interval '1 microsecond');
  elsif p_base_at is not null then
    raise exception 'archive base no longer exists';
  end if;
  return jsonb_build_object('conflict',false,
    'record',to_jsonb(public.push_archive_change(p_entity,p_uuid,p_version_at,p_deleted_at,p_payload,p_base_at)));
end;
$$;

notify pgrst, 'reload schema';

commit;
