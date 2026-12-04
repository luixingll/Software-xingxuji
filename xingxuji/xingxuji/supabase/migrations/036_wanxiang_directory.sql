begin;

create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 40),
  nickname text not null default '',
  relation text not null default 'friend' check (relation in ('friend','classmate','family','colleague','teacher','other')),
  birthday date,
  birthday_calendar jsonb,
  birthday_event_id uuid,
  birthday_sync boolean not null default false,
  phone text not null default '',
  address text not null default '',
  avatar_url text,
  images jsonb not null default '[]' check (jsonb_typeof(images)='array' and jsonb_array_length(images)<=1),
  note text not null default '',
  tags text[] not null default '{}',
  is_archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index contacts_owner_listing on public.contacts(user_id,is_archived,name,id);
create index contacts_owner_relation on public.contacts(user_id,is_archived,relation,name,id);
alter table public.contacts enable row level security;
grant select,insert,update,delete on public.contacts to authenticated;
create policy contacts_owner on public.contacts for all to authenticated
  using (user_id=(select auth.uid())) with check (user_id=(select auth.uid()));
create trigger contacts_touch before update on public.contacts for each row execute function public.touch_entry_timestamp();
create trigger contacts_archive_sync after insert or update or delete on public.contacts
  for each row execute function public.capture_archive_sync();

alter table public.social_record add column contact_ids uuid[] not null default '{}';
create index social_record_contact_ids on public.social_record using gin(contact_ids);

create function public.unlink_directory_contact() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  update public.social_record set contact_ids=array_remove(contact_ids,old.id)
    where user_id=old.user_id and contact_ids @> array[old.id];
  return null;
end;
$$;
revoke all on function public.unlink_directory_contact() from public,anon,authenticated;
create trigger contacts_unlink after delete on public.contacts for each row execute function public.unlink_directory_contact();

create function public.directory_contacts_page(p_query text default '',p_relation text default null,
  p_archived boolean default false,p_page integer default 1)
returns jsonb language sql stable security invoker set search_path='' as $$
  with matches as (
    select c.* from public.contacts c where c.user_id=(select auth.uid()) and c.is_archived=p_archived
      and (p_relation is null or c.relation=p_relation)
      and strpos(lower(concat_ws(' ',c.name,c.nickname,array_to_string(c.tags,' '))),lower(trim(p_query)))>0
  ), listing as (
    select * from matches order by name,id limit 20 offset (greatest(p_page-1,0)::bigint*20)
  )
  select jsonb_build_object('total',(select count(*) from matches),
    'rows',coalesce((select jsonb_agg(to_jsonb(l)-'user_id' order by l.name,l.id) from listing l),'[]'));
$$;
revoke all on function public.directory_contacts_page(text,text,boolean,integer) from public,anon;
grant execute on function public.directory_contacts_page(text,text,boolean,integer) to authenticated;

create function public.save_directory_contact(p_row jsonb,p_expected timestamptz default null)
returns public.contacts language plpgsql security invoker set search_path='' as $$
declare
  owner_id uuid := auth.uid();
  input public.contacts;
  saved public.contacts;
  event_id uuid;
begin
  if owner_id is null then raise exception 'sign in required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text,0));
  input := jsonb_populate_record(null::public.contacts,p_row);
  select c.birthday_event_id into event_id from public.contacts c where c.user_id=owner_id and c.id=input.id;
  if p_expected is not null and not found then
    raise exception '好友已删除，请重新打开好友录。' using errcode='40001';
  end if;
  if input.birthday_sync and input.birthday is not null then event_id := coalesce(event_id,gen_random_uuid()); end if;
  insert into public.contacts as target(id,user_id,name,nickname,relation,birthday,birthday_calendar,birthday_sync,birthday_event_id,
    phone,address,images,note,tags,is_archived)
  values(input.id,owner_id,input.name,input.nickname,input.relation,input.birthday,input.birthday_calendar,
    input.birthday_sync,event_id,input.phone,input.address,input.images,input.note,input.tags,input.is_archived)
  on conflict(id) do update set name=excluded.name,nickname=excluded.nickname,relation=excluded.relation,birthday=excluded.birthday,
    birthday_calendar=excluded.birthday_calendar,birthday_sync=excluded.birthday_sync,birthday_event_id=excluded.birthday_event_id,
    phone=excluded.phone,address=excluded.address,images=excluded.images,note=excluded.note,tags=excluded.tags,is_archived=excluded.is_archived
  where target.user_id=owner_id and (p_expected is null or target.updated_at=p_expected)
  returning * into saved;
  if not found then raise exception '好友资料已在别处更新，请重新打开。' using errcode='40001'; end if;
  if saved.birthday_sync and saved.birthday is not null then
    insert into public.entries as event(id,user_id,kind,title,record_date,end_date,mode,type,repeat_type,payload,is_archived)
    values(event_id,owner_id,'countdown',saved.name||'生日',saved.birthday,saved.birthday,'countdown','birthday','yearly',
      jsonb_build_object('calendar_date',saved.birthday_calendar,'contact_id',saved.id),false)
    on conflict(user_id,id) do update set title=excluded.title,record_date=excluded.record_date,end_date=excluded.end_date,
      mode=excluded.mode,type=excluded.type,repeat_type=excluded.repeat_type,is_archived=false,
      payload=event.payload||excluded.payload where event.kind='countdown' and event.payload->>'contact_id'=saved.id::text;
    if not found then raise exception '生日对应的记录标识已被使用。'; end if;
  elsif event_id is not null then
    update public.entries set is_archived=true where user_id=owner_id and id=event_id
      and kind='countdown' and payload->>'contact_id'=saved.id::text and not is_archived;
  end if;
  return saved;
end;
$$;
revoke all on function public.save_directory_contact(jsonb,timestamptz) from public,anon;
grant execute on function public.save_directory_contact(jsonb,timestamptz) to authenticated;

-- Entries already stores the four record kinds. Keep their existing IDs.
do $$
declare constraint_name text;
begin
  for constraint_name in select conname from pg_constraint where conrelid='public.entries'::regclass
    and contype='c' and pg_get_constraintdef(oid) like '%paused%' loop
    execute format('alter table public.entries drop constraint %I',constraint_name);
  end loop;
end;
$$;
create function public.normalize_wanxiang_entry() returns trigger language plpgsql set search_path='' as $$
begin
  new.status := case new.kind
    when 'book' then case when new.status='paused' then 'onhold' when new.status in ('finished','onhold') then new.status else 'reading' end
    when 'movie' then case when new.status='wishlist' then 'wishlist' else 'watched' end
    when 'trip' then case when new.status='planned' then 'planned' else 'visited' end
    else new.status end;
  return new;
end;
$$;
create trigger entries_wanxiang_status before insert or update of status,kind on public.entries
  for each row execute function public.normalize_wanxiang_entry();
update public.entries set status=status where kind in ('book','movie','trip') and (status is null or status='paused');
alter table public.entries drop constraint entries_image_array;
alter table public.entries add constraint entries_image_array check (jsonb_typeof(images)='array' and
  case kind when 'book' then jsonb_array_length(images)<=1 when 'movie' then true when 'trip' then true else images='[]' end);
alter table public.entries add constraint entries_wanxiang_status_valid check (
  case kind
    when 'book' then status is not null and status in ('reading','finished','onhold')
    when 'movie' then status is not null and status in ('watched','wishlist')
    when 'trip' then status is not null and status in ('visited','planned')
    else true end);
alter table public.entries
  add column translator text generated always as (case when kind='book' then payload->>'translator' end) stored,
  add column publisher text generated always as (case when kind='book' then payload->>'publisher' end) stored,
  add column calories integer generated always as (
    case when kind='exercise' and payload->>'calories' ~ '^[0-9]{1,10}$'
      then least((payload->>'calories')::bigint,2147483647)::integer end) stored,
  add column expenses jsonb generated always as (case when kind='trip' then payload->'expenses' end) stored,
  add column packing_list jsonb generated always as (case when kind='trip' then payload->'packing_list' end) stored;
create function public.directory_text_array(p_values jsonb) returns text[]
language sql immutable set search_path='' as $$
  select coalesce(array_agg(value order by ordinal),'{}') from jsonb_array_elements_text(
    case when jsonb_typeof(p_values)='array' then p_values else '[]' end) with ordinality as item(value,ordinal);
$$;
alter table public.entries add column actors text[] generated always as (
  case when kind='movie' then public.directory_text_array(payload->'actors') end) stored;
create index entries_wanxiang_filter on public.entries(user_id,kind,is_archived,status,record_date desc,id)
  where kind in ('book','movie','trip');

create function public.wanxiang_module_overview(p_kind text,p_from date,p_to date,p_monthly boolean,p_archived boolean)
returns jsonb language sql stable security invoker set search_path='' as $$
  with rows as (
    select e.status,e.record_date,e.duration_sec,e.calories,
      case when e.payload->>'distance' ~ '^[0-9]+([.][0-9]+)?$' then (e.payload->>'distance')::numeric end as distance
    from public.entries e where e.user_id=(select auth.uid()) and e.kind=p_kind and e.is_archived=p_archived
      and (p_from is null or e.record_date>=p_from) and (p_to is null or e.record_date<=p_to)
  ), statuses as (
    select status,count(*) as count from rows where status is not null group by status
  ), buckets as (
    select case when p_monthly then to_char(record_date,'YYYY-MM') else record_date::text end as label,
      sum(duration_sec) as seconds from rows where p_kind='exercise' group by 1
  )
  select jsonb_build_object('count',count(*),'durationSec',coalesce(sum(duration_sec),0),'distance',coalesce(sum(distance),0),
    'calories',coalesce(sum(calories),0),'counts',coalesce((select jsonb_object_agg(status,count) from statuses),'{}'),
    'buckets',coalesce((select jsonb_agg(to_jsonb(b) order by b.label) from buckets b),'[]')) from rows;
$$;
revoke all on function public.wanxiang_module_overview(text,date,date,boolean,boolean) from public,anon;
grant execute on function public.wanxiang_module_overview(text,date,date,boolean,boolean) to authenticated;

create function public.validate_contact_photo() returns trigger language plpgsql security definer set search_path='' as $$
declare photo jsonb := new.images->0;
begin
  if photo is null or (tg_op='UPDATE' and old.images=new.images) then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('record-thumbnails/'||(photo->>'path'),37008));
  if exists(select 1 from public.record_photo_cleanup where user_id=new.user_id and bucket_id='record-thumbnails' and path=photo->>'path')
    or public.record_photo_path_is_valid(photo->>'path',new.user_id,new.id) is not true
    or not public.archive_thumbnail_exists(new.user_id,photo->>'path') then
    raise exception '头像缩略图不存在，请重新上传。' using errcode='22023';
  end if;
  new.images := jsonb_build_array(jsonb_build_object('path',photo->>'path','url','','caption',''));
  return new;
end;
$$;
revoke all on function public.validate_contact_photo() from public,anon,authenticated;
create trigger contacts_validate_photo before insert or update of images on public.contacts
  for each row execute function public.validate_contact_photo();

create or replace function public.social_overview_period(p_today date, p_type text default null, p_person text default null,
  p_archived boolean default false, p_month_only boolean default false, p_page integer default 1, p_from date default null, p_to date default null)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with bounds as (
    select date_trunc('month', p_today::timestamp)::date as month_start,
      (date_trunc('month', p_today::timestamp) + interval '1 month')::date as next_month,
      date_trunc('year', p_today::timestamp)::date as year_start,
      (date_trunc('year', p_today::timestamp) + interval '1 year')::date as next_year
  ), person_records as (
    select s.* from public.social_record s where s.user_id = (select auth.uid()) and s.is_archived = p_archived
      and (p_person is null or s.people @> array[p_person])
  ), filtered as (
    select * from person_records where p_type is null or type = p_type
  ), listing as (
    select f.* from filtered f cross join bounds b
    where (not p_month_only or f.record_date >= b.month_start and f.record_date < b.next_month)
      and (p_from is null or f.record_date>=p_from) and (p_to is null or f.record_date<=p_to)
  ), page_rows as (
    select * from listing order by record_date desc, created_at desc, id desc
    limit 20 offset ((greatest(coalesce(p_page, 1), 1)::bigint - 1) * 20)
  ), totals as (
    select count(*) filter (where f.record_date >= b.month_start and f.record_date < b.next_month) monthly_count,
      sum(f.cost) filter (where f.record_date >= b.month_start and f.record_date < b.next_month) monthly_cost,
      sum(f.cost) filter (where f.record_date >= b.year_start and f.record_date < b.next_year) yearly_cost
    from filtered f cross join bounds b
  ), meetings as (
    select count(*) meeting_count, max(p.record_date) last_meeting from person_records p cross join bounds b
    where p_person is not null and p.type in ('meal','meet') and p.record_date >= b.year_start and p.record_date < b.next_year
  ), frequent as (
    select n.name, count(*) count from filtered f cross join bounds b cross join lateral unnest(f.people) n(name)
    where f.record_date >= b.year_start and f.record_date < b.next_year
    group by n.name order by count desc, n.name collate "C" limit 3
  )
  select jsonb_build_object(
    'total', (select count(*) from listing),
    'rows', coalesce((select jsonb_agg((to_jsonb(r)-'user_id') || jsonb_build_object('kind','social')
      order by r.record_date desc, r.created_at desc, r.id desc) from page_rows r), '[]'),
    'monthlyCount', t.monthly_count, 'monthlyCost', t.monthly_cost, 'yearlyCost', t.yearly_cost,
    'meetingCount', m.meeting_count, 'lastMeeting', m.last_meeting,
    'topPeople', coalesce((select jsonb_agg(to_jsonb(f) order by f.count desc, f.name collate "C") from frequent f), '[]')
  ) from totals t cross join meetings m;
$$;

revoke all on function public.social_overview_period(date,text,text,boolean,boolean,integer,date,date) from public,anon;
grant execute on function public.social_overview_period(date,text,text,boolean,boolean,integer,date,date) to authenticated;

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
    when p_entity in ('book_record','movie_record','travel_record','social_record','diary_entry','contacts') then 'images' end;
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
  if new.kind not in ('book', 'movie', 'trip') then return new; end if;
  bucket := case new.kind when 'book' then 'record-thumbnails' when 'movie' then 'movie-images' else 'travel-images' end;
  if tg_op = 'UPDATE' and new.id = old.id and new.user_id = old.user_id and new.kind = old.kind then
    if new.images is not distinct from old.images then return new; end if;
    previous_images := old.images;
  end if;

  if jsonb_typeof(new.images) is distinct from 'array' then
    raise exception '照片必须是数组。' using errcode = '22023';
  end if;
  image_count := jsonb_array_length(new.images);
  -- Old travel records could contain more than 12 links. Allow retaining or removing them.
  if image_count > (case new.kind when 'book' then 1 when 'movie' then 10 else 12 end)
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
  target := case when p_entity in ('book_record','movie_record','travel_record') then 'entries'
    when p_entity in ('social_record','diary_entry','wishlist','wishlist_logs','contacts') then p_entity end;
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
  target := case when p_entity in ('profiles','tasks','diary_entry','social_record','wishlist','wishlist_logs','contacts') then p_entity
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


create or replace function public.record_photo_is_linked(p_user uuid, p_bucket text, p_path text)
returns boolean language sql stable security invoker set search_path = '' as $$
  select case p_bucket
    when 'record-thumbnails' then (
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

create or replace function public.queue_record_photo_cleanup(p_bucket_id text, p_paths text[])
returns integer language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  photo_path text;
  queued integer := 0;
  changed integer;
begin
  if owner_id is null or p_bucket_id is null or p_bucket_id not in
    ('movie-images','travel-images','social-images','wishlist-images','wishlist-covers','diary-images','record-thumbnails')
    or coalesce(cardinality(p_paths),0) > 100 then raise exception '照片清理请求无效。' using errcode = '22023'; end if;
  for photo_path in select distinct path from unnest(p_paths) p(path) order by path loop
    if public.record_photo_path_is_valid(photo_path,owner_id) is not true then
      raise exception '照片路径无效。' using errcode = '22023';
    end if;
    perform pg_advisory_xact_lock(hashtextextended(p_bucket_id || '/' || photo_path,37008));
    if not public.record_photo_is_linked(owner_id,p_bucket_id,photo_path) then
      insert into public.record_photo_cleanup(user_id,bucket_id,path) values(owner_id,p_bucket_id,photo_path) on conflict do nothing;
      get diagnostics changed = row_count;
      queued := queued + changed;
    end if;
  end loop;
  return queued;
end;
$$;

create or replace function public.web_backup_payload(p_owner uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('schema_version',1,'tables',jsonb_build_object(
    'profiles',coalesce((select jsonb_agg(to_jsonb(p)-'role') from public.profiles p where p.id=p_owner),'[]'),
    'entries',coalesce((select jsonb_agg(to_jsonb(e)-array['search_text','parent_kind','duration','duration_min','created_record_date'])
      from public.entries e where e.user_id=p_owner),'[]'),
    'tasks',coalesce((select jsonb_agg(to_jsonb(t)-array['is_completed']) from public.tasks t where t.user_id=p_owner),'[]'),
    'contacts',coalesce((select jsonb_agg(to_jsonb(c)) from public.contacts c where c.user_id=p_owner),'[]'),
    'social_record',coalesce((select jsonb_agg(to_jsonb(s)) from public.social_record s where s.user_id=p_owner),'[]'),
    'diary_entry',coalesce((select jsonb_agg(to_jsonb(d)) from public.diary_entry d where d.user_id=p_owner),'[]'),
    'wishlist',coalesce((select jsonb_agg(to_jsonb(w)) from public.wishlist w where w.user_id=p_owner),'[]'),
    'wishlist_logs',coalesce((select jsonb_agg(to_jsonb(l)) from public.wishlist_logs l where l.user_id=p_owner),'[]')
  ))
$$;

create or replace function public.export_records_backup() returns jsonb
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
      'movie',data#>'{modules,movie}','travel',data#>'{modules,travel}','social',social.records)))
  from backup cross join social cross join books;
$$;

create or replace function public.merge_web_backup(p_owner uuid,p_payload jsonb) returns integer
language plpgsql security definer set search_path='' as $$
declare
  allowed text[] := array['profiles','tasks','entries','contacts','social_record','diary_entry','wishlist','wishlist_logs'];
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

alter table public.record_photo_cleanup drop constraint record_photo_cleanup_bucket_id_check;
alter table public.record_photo_cleanup add constraint record_photo_cleanup_bucket_id_check
  check (bucket_id in ('movie-images','travel-images','social-images','wishlist-images','wishlist-covers','diary-images','record-thumbnails'));

create function public.queue_removed_directory_photo() returns trigger language plpgsql security definer set search_path='' as $$
declare
  removed_path text;
  remaining jsonb := case when tg_op='UPDATE' then new.images else '[]' end;
begin
  if tg_table_name='entries' and to_jsonb(old)->>'kind'<>'book' then return null; end if;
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
revoke all on function public.queue_removed_directory_photo() from public,anon,authenticated;
create trigger entries_queue_book_photo after update of images or delete on public.entries
  for each row execute function public.queue_removed_directory_photo();
create trigger contacts_queue_photo after update of images or delete on public.contacts
  for each row execute function public.queue_removed_directory_photo();

-- Earlier clients could write contacts to the sync ledger before the directory table existed.
do $$
declare archived public.archive_sync_records;
declare profile jsonb;
begin
  for archived in select * from public.archive_sync_records a where a.entity='contacts' and a.deleted_at is null
    and nullif(btrim(a.payload->>'name'),'') is not null
  loop
    profile := archived.payload;
    perform set_config('xingxuji.archive_apply','contacts:'||archived.uuid::text,true);
    insert into public.contacts(id,user_id,name,nickname,relation,phone,address,note,is_archived,updated_at)
      values(archived.uuid,archived.user_id,left(trim(profile->>'name'),40),coalesce(profile->>'nickname',''),
        case when profile->>'relation' in ('friend','classmate','family','colleague','teacher','other') then profile->>'relation' else 'friend' end,
        coalesce(profile->>'phone',''),coalesce(profile->>'address',''),coalesce(profile->>'note',''),
        coalesce(profile->>'is_archived'='true',false),archived.version_at)
      on conflict(id) do nothing;
  end loop;
  perform set_config('xingxuji.archive_apply','',true);
end;
$$;

commit;
