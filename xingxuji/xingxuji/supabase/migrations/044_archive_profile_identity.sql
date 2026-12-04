begin;

-- The profile projection accepts an explicit avatar change. Registration time always comes from the account.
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
    select p_payload || jsonb_build_object('created_at',p.created_at)
      || case when p_payload ? 'avatar_url' then '{}'::jsonb else jsonb_build_object('avatar_url',p.avatar_url) end
      into p_payload from public.profiles p where p.id=owner_id;
    if not found then raise exception 'account profile not found'; end if;
  end if;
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
        and attname in ('avatar_url','nickname','bio','motto','birthday','birthday_calendar','location','theme','duration_mode')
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
  if p_entity='profiles' then
    select p_payload || jsonb_build_object('created_at',p.created_at)
      || case when p_payload ? 'avatar_url' then '{}'::jsonb else jsonb_build_object('avatar_url',p.avatar_url) end
      into p_payload from public.profiles p where p.id=owner_id;
    if not found then raise exception 'account profile not found'; end if;
  end if;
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
