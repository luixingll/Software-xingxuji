begin;

create table public.social_record (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 160),
  type text not null default 'meal' check (type in ('meal','meet','call','other')),
  people text[] not null default '{}',
  record_date date not null default ((statement_timestamp() at time zone 'Asia/Shanghai')::date),
  location text not null default '',
  cost numeric(14,2) check (cost >= 0 and cost < 'Infinity'::numeric),
  feeling text not null default '' check (char_length(feeling) <= 40),
  content text not null default '',
  images jsonb not null default '[]' check (jsonb_typeof(images) = 'array' and jsonb_array_length(images) <= 9),
  tags text[] not null default '{}',
  is_archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index idx_social_record_user_date_archive on public.social_record(user_id, record_date desc, is_archived);
create index idx_social_record_user_created on public.social_record(user_id, created_at desc) where not is_archived;
create index idx_social_record_people on public.social_record using gin(people);

alter table public.social_record enable row level security;
revoke all on public.social_record from public, anon, authenticated;
grant select, insert, update, delete on public.social_record to authenticated;
create policy social_read_own on public.social_record for select to authenticated using (user_id = (select auth.uid()));
create policy social_insert_own on public.social_record for insert to authenticated with check (user_id = (select auth.uid()));
create policy social_update_own on public.social_record for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy social_delete_own on public.social_record for delete to authenticated using (user_id = (select auth.uid()));

create function public.prepare_social_record() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  new.title := btrim(new.title);
  if tg_op = 'UPDATE' and (new.user_id <> old.user_id or new.id <> old.id) then
    raise exception '记录标识不能修改。' using errcode = '22023';
  end if;
  select coalesce(array_agg(name order by first), '{}') into new.people from (
    select btrim(person) name, min(position) first
    from unnest(new.people) with ordinality names(person, position)
    where btrim(person) <> '' group by btrim(person)
  ) trimmed;
  if cardinality(new.people) > 50 or exists (select 1 from unnest(new.people) n where char_length(n) > 40) then
    raise exception '参与人最多 50 位，每个名字最多 40 字。' using errcode = '22023';
  end if;
  if tg_op = 'UPDATE' and new.updated_at is not distinct from old.updated_at then
    new.updated_at := statement_timestamp();
  end if;
  return new;
end;
$$;
create trigger social_prepare before insert or update on public.social_record for each row execute function public.prepare_social_record();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('social-images','social-images',false,500000,array['image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

alter table public.record_photo_cleanup drop constraint record_photo_cleanup_bucket_id_check,
  add constraint record_photo_cleanup_bucket_id_check check (bucket_id in ('movie-images','travel-images','social-images'));

create or replace function public.record_photo_is_linked(p_user uuid, p_bucket text, p_path text)
returns boolean language sql stable security invoker set search_path = '' as $$
  select case when p_bucket = 'social-images' then exists (
    select 1 from public.social_record s where s.user_id = p_user and s.id::text = split_part(p_path, '/', 2)
      and s.images @> jsonb_build_array(jsonb_build_object('path', p_path))
  ) else exists (
    select 1 from public.entries e where e.user_id = p_user and e.id::text = split_part(p_path, '/', 2)
      and e.kind = case p_bucket when 'movie-images' then 'movie' when 'travel-images' then 'trip' end
      and e.images @> jsonb_build_array(jsonb_build_object('path', p_path))
  ) end;
$$;

create policy social_photo_read on storage.objects for select to authenticated using (
  bucket_id = 'social-images' and owner_id = (select auth.uid()::text)
  and public.record_photo_path_is_valid(name, (select auth.uid()))
);
create policy social_photo_upload on storage.objects for insert to authenticated with check (
  bucket_id = 'social-images' and owner_id = (select auth.uid()::text)
  and public.record_photo_path_is_valid(name, (select auth.uid()))
  and not exists (select 1 from public.record_photo_cleanup q
    where q.user_id = (select auth.uid()) and q.bucket_id = objects.bucket_id and q.path = objects.name)
);
create policy social_photo_remove on storage.objects for delete to authenticated using (
  bucket_id = 'social-images' and owner_id = (select auth.uid()::text)
  and public.record_photo_path_is_valid(name, (select auth.uid()))
  and exists (select 1 from public.record_photo_cleanup q
    where q.user_id = (select auth.uid()) and q.bucket_id = objects.bucket_id and q.path = objects.name)
  and not public.record_photo_is_linked((select auth.uid()), bucket_id, name)
);

create or replace function public.queue_record_photo_cleanup(p_bucket_id text, p_paths text[])
returns integer language plpgsql security definer set search_path = '' as $$
declare
  owner uuid := auth.uid();
  photo_path text;
  queued integer := 0;
  changed integer;
begin
  if owner is null or p_bucket_id is null or p_bucket_id not in ('movie-images','travel-images','social-images')
    or coalesce(cardinality(p_paths), 0) > 100 then raise exception '照片清理请求无效。' using errcode = '22023'; end if;
  for photo_path in select distinct path from unnest(p_paths) p(path) order by path loop
    if public.record_photo_path_is_valid(photo_path, owner) is not true then
      raise exception '照片路径无效。' using errcode = '22023';
    end if;
    perform pg_advisory_xact_lock(hashtextextended(p_bucket_id || '/' || photo_path, 37008));
    if not public.record_photo_is_linked(owner, p_bucket_id, photo_path) then
      insert into public.record_photo_cleanup(user_id,bucket_id,path) values (owner,p_bucket_id,photo_path) on conflict do nothing;
      get diagnostics changed = row_count;
      queued := queued + changed;
    end if;
  end loop;
  return queued;
end;
$$;

create function public.validate_social_photos() returns trigger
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
        or not exists (select 1 from storage.objects o where o.bucket_id = 'social-images' and o.name = photo_path and o.owner_id = new.user_id::text) then
        raise exception '照片文件不存在或正在删除，请重新上传。' using errcode = '22023';
      end if;
    end if;
  end loop;
  return new;
end;
$$;
create trigger social_validate_photos before insert or update of images on public.social_record for each row execute function public.validate_social_photos();

create function public.queue_removed_social_photos() returns trigger
language plpgsql security definer set search_path = '' as $$
declare retained jsonb := '[]';
begin
  if old.images = '[]' or not exists (select 1 from auth.users u where u.id = old.user_id) then return null; end if;
  if tg_op = 'UPDATE' then
    if new.images is not distinct from old.images then return null; end if;
    retained := new.images;
  end if;
  insert into public.record_photo_cleanup(user_id,bucket_id,path)
  select old.user_id, 'social-images', photo->>'path' from jsonb_array_elements(old.images) photo
  where photo->>'path' is not null and not (retained @> jsonb_build_array(jsonb_build_object('path', photo->>'path')))
  on conflict do nothing;
  return null;
end;
$$;
create trigger social_queue_removed_photos after update of images or delete on public.social_record
  for each row execute function public.queue_removed_social_photos();

create function public.social_people(p_query text default '') returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(name order by last_seen desc, name collate "C"), '[]') from (
    select n.name, max(s.record_date) last_seen from public.social_record s cross join lateral unnest(s.people) n(name)
    where s.user_id = (select auth.uid()) and strpos(lower(n.name), lower(btrim(coalesce(p_query,'')))) > 0
    group by n.name order by last_seen desc, n.name collate "C" limit 16
  ) suggestions;
$$;

create function public.social_overview(p_today date, p_type text default null, p_person text default null,
  p_archived boolean default false, p_month_only boolean default false, p_page integer default 1)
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
    where not p_month_only or f.record_date >= b.month_start and f.record_date < b.next_month
  ), page_rows as (
    select * from listing order by record_date desc, created_at desc, id desc
    limit 30 offset ((greatest(coalesce(p_page, 1), 1)::bigint - 1) * 30)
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

revoke execute on function public.prepare_social_record(), public.validate_social_photos(), public.queue_removed_social_photos(),
  public.social_people(text), public.social_overview(date,text,text,boolean,boolean,integer) from public, anon, authenticated;
grant execute on function public.social_people(text), public.social_overview(date,text,text,boolean,boolean,integer) to authenticated;

commit;
