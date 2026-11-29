begin;

create table public.archive_sync_records (
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  entity text not null check (entity in ('profiles','study_record','book_record','sport_record','movie_record','travel_record',
    'social_record','diary_entry','habit','habit_checkins','tasks','events','wishlist','wishlist_logs','contacts')),
  uuid uuid not null,
  version_at timestamptz not null,
  changed_at timestamptz not null default clock_timestamp(),
  deleted_at timestamptz,
  superseded jsonb,
  payload jsonb not null check (jsonb_typeof(payload)='object'),
  primary key(user_id,entity,uuid)
);
create index archive_sync_cursor on public.archive_sync_records(user_id,changed_at,entity,uuid);
alter table public.archive_sync_records enable row level security;
grant select, insert, update on public.archive_sync_records to authenticated;
create policy archive_sync_own on public.archive_sync_records for all to authenticated using (auth.uid()=user_id)
  with check (auth.uid()=user_id);

create function public.archive_entity(p_table text,p_kind text)
returns text language sql immutable set search_path='' as $$
  select case when p_table <> 'entries' then p_table else case p_kind
    when 'focus' then 'study_record' when 'book' then 'book_record' when 'exercise' then 'sport_record'
    when 'movie' then 'movie_record' when 'trip' then 'travel_record' when 'habit' then 'habit'
    when 'checkin' then 'habit_checkins' when 'countdown' then 'events' end end
$$;

create function public.capture_archive_sync()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  contents jsonb := case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
  entity_name text := public.archive_entity(tg_table_name,contents->>'kind');
  object_id uuid := (contents->>'id')::uuid;
  owner_id uuid := coalesce((contents->>'user_id')::uuid,object_id);
  updated timestamptz;
begin
  if entity_name is null or current_setting('xingxuji.archive_apply',true)=tg_table_name||':'||object_id::text then
    return null;
  end if;
  -- During an account cascade the owner is gone; existing mirror rows also cascade.
  if not exists(select 1 from auth.users where id=owner_id) then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text,0));
  updated := clock_timestamp();
  insert into public.archive_sync_records(user_id,entity,uuid,version_at,deleted_at,payload)
  values(owner_id,entity_name,object_id,updated,case when tg_op='DELETE' then updated end,
    contents - array['user_id','duration','duration_min','created_record_date'])
  on conflict(user_id,entity,uuid) do update
  set version_at=excluded.version_at,changed_at=excluded.changed_at,deleted_at=excluded.deleted_at,payload=excluded.payload,superseded=null;
  return null;
end;
$$;
revoke execute on function public.capture_archive_sync() from public,anon,authenticated;

do $$
declare name text;
begin
  foreach name in array array['profiles','entries','tasks','diary_entry','social_record','wishlist','wishlist_logs'] loop
    execute format('create trigger archive_sync_capture after insert or update or delete on public.%I
      for each row execute function public.capture_archive_sync()', name);
    execute format('insert into public.archive_sync_records(user_id,entity,uuid,version_at,payload)
      select coalesce((j->>''user_id'')::uuid,(j->>''id'')::uuid), public.archive_entity(%L,j->>''kind''),
        (j->>''id'')::uuid,coalesce((j->>''updated_at'')::timestamptz,(j->>''created_at'')::timestamptz,clock_timestamp()),
        j - array[''user_id'',''duration'',''duration_min'',''created_record_date'']
      from public.%I r cross join lateral to_jsonb(r) j
      where public.archive_entity(%L,j->>''kind'') is not null on conflict do nothing', name,name,name);
  end loop;
end;
$$;

create function public.push_archive_change(p_entity text,p_uuid uuid,p_version_at timestamptz,p_deleted_at timestamptz,p_payload jsonb,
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
  lost_version jsonb;
begin
  if owner_id is null then raise exception 'sign in required'; end if;
  if p_version_at is null or p_version_at > clock_timestamp()+interval '10 minutes' or jsonb_typeof(p_payload)<>'object'
      or octet_length(p_payload::text)>250000 then raise exception 'invalid archive change'; end if;
  target := case when p_entity in ('profiles','tasks','diary_entry','social_record','wishlist','wishlist_logs') then p_entity
    when p_entity in ('study_record','book_record','sport_record','movie_record','travel_record','habit','habit_checkins','events') then 'entries'
    when p_entity='contacts' then null else '' end;
  if target='' then raise exception 'unknown archive entity'; end if;
  if p_entity='profiles' then row_id := owner_id; end if;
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
      execute format('delete from public.%I where id=$1 and user_id=$2',target) using row_id,owner_id;
    else
      -- Native photos live in the private thumbnail bucket; preserve any existing web assets.
      if p_entity in ('movie_record','travel_record','social_record','diary_entry') then data := data - 'images'; end if;
      if p_entity='wishlist' then data := data - array['cover_path','cover_url']; end if;
      if p_entity='wishlist_logs' then data := data - 'image_urls'; end if;
      if p_entity='profiles' then data := data - 'avatar_url'; end if;
      select string_agg(quote_ident(attname),',' order by attnum),string_agg('r.'||quote_ident(attname),',' order by attnum),
        string_agg(format('%I=excluded.%I',attname,attname),',' order by attnum) filter(where attname not in ('id','user_id'))
        into fields,input_fields,updates
      from pg_attribute where attrelid=to_regclass('public.'||target) and attnum>0 and not attisdropped
        and attgenerated='' and (data ? attname);
      execute format('insert into public.%I(%s) select %s from jsonb_populate_record(null::public.%I,$1) r
        on conflict(id) do update set %s %s',target,fields,input_fields,target,updates,
        case when p_entity='profiles' then '' else format('where %I.user_id=$2',target) end)
        using data, owner_id;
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
revoke execute on function public.push_archive_change(text,uuid,timestamptz,timestamptz,jsonb,timestamptz) from public,anon;
grant execute on function public.push_archive_change(text,uuid,timestamptz,timestamptz,jsonb,timestamptz) to authenticated;

create function public.pull_archive_changes(p_after_at timestamptz default null,p_after_entity text default null,
  p_after_uuid uuid default null,p_limit integer default 100)
returns setof public.archive_sync_records language sql stable security invoker set search_path='' as $$
  select * from public.archive_sync_records where user_id=auth.uid()
    and (p_after_at is null or (changed_at,entity,uuid)>(p_after_at,p_after_entity,p_after_uuid))
    order by changed_at,entity,uuid limit greatest(1,least(100,coalesce(p_limit,100)))
$$;
revoke execute on function public.pull_archive_changes(timestamptz,text,uuid,integer) from public,anon;
grant execute on function public.pull_archive_changes(timestamptz,text,uuid,integer) to authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('archive-thumbnails','archive-thumbnails',false,30000,array['image/webp'])
on conflict (id) do update set file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types,public=false;

create policy archive_thumbs_own on storage.objects for all to authenticated
using (bucket_id='archive-thumbnails' and split_part(name,'/',1)=auth.uid()::text)
with check (bucket_id='archive-thumbnails' and split_part(name,'/',1)=auth.uid()::text and
  name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}_thumb\.webp$');

commit;
