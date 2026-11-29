begin;

-- public.entries is the writable store for movie and travel records.
alter table public.entries
  add column images jsonb not null default '[]'::jsonb,
  add column poster_url text;

alter table public.entries disable trigger entries_touch_timestamp;
update public.entries e
set images = (
  select coalesce(jsonb_agg(jsonb_build_object('url', btrim(i.value #>> '{}'), 'path', null, 'caption', '') order by i.position), '[]')
  from jsonb_array_elements(case when jsonb_typeof(e.payload->'images') = 'array' then e.payload->'images' else '[]'::jsonb end)
    with ordinality i(value, position)
  where jsonb_typeof(i.value) = 'string' and btrim(i.value #>> '{}') ~* '^https?://[^/[:space:]]+[^[:space:]]*$'
)
where e.kind = 'trip' and e.payload ? 'images';
update public.entries
set poster_url = btrim(coalesce(payload->>'poster_url', payload->>'poster'))
where kind = 'movie' and btrim(coalesce(payload->>'poster_url', payload->>'poster')) ~* '^https?://[^/[:space:]]+[^[:space:]]*$';
alter table public.entries enable trigger entries_touch_timestamp;

alter table public.entries
  add constraint entries_image_array check (
    jsonb_typeof(images) = 'array' and (kind in ('movie', 'trip') or images = '[]'::jsonb)
  ),
  add constraint entries_movie_poster check (
    poster_url is null or (kind = 'movie' and poster_url ~* '^https?://[^/[:space:]]+[^[:space:]]*$')
  );

create or replace view public.movie with (security_invoker = true) as
  select * from public.entries where kind = 'movie' and is_archived = false;
create or replace view public.travel with (security_invoker = true) as
  select * from public.entries where kind = 'trip' and is_archived = false;
create view public.movie_record with (security_invoker = true) as
  select * from public.entries where kind = 'movie' and is_archived = false;
revoke all on public.movie_record from public, anon, authenticated;
grant select on public.movie_record to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('movie-images', 'movie-images', false, 500000, array['image/webp']),
  ('travel-images', 'travel-images', false, 500000, array['image/webp'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create function public.record_photo_path_is_valid(p_path text, p_user uuid, p_record uuid default null)
returns boolean
language sql immutable security invoker set search_path = ''
as $$
  select p_path ~ '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/){2}[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]webp$'
    and split_part(p_path, '/', 1) = p_user::text
    and (p_record is null or split_part(p_path, '/', 2) = p_record::text);
$$;

-- File removal is handled via Storage API so the underlying object is deleted too.
create table public.record_photo_cleanup (
  user_id uuid not null references auth.users(id) on delete cascade,
  bucket_id text not null check (bucket_id in ('movie-images', 'travel-images')),
  path text not null check (public.record_photo_path_is_valid(path, user_id)),
  queued_at timestamptz not null default statement_timestamp(),
  primary key (user_id, bucket_id, path)
);
create index idx_record_photo_cleanup_owner_queued on public.record_photo_cleanup(user_id, queued_at);
alter table public.record_photo_cleanup enable row level security;
revoke all on public.record_photo_cleanup from public, anon, authenticated;
grant select, delete on public.record_photo_cleanup to authenticated;

create policy record_photo_cleanup_read_own on public.record_photo_cleanup
for select to authenticated using (user_id = (select auth.uid()));
create policy record_photo_cleanup_acknowledge on public.record_photo_cleanup
for delete to authenticated using (
  user_id = (select auth.uid()) and not exists (
    select 1 from storage.objects o
    where o.bucket_id = record_photo_cleanup.bucket_id and o.name = record_photo_cleanup.path
  )
);

create function public.record_photo_is_linked(p_user uuid, p_bucket text, p_path text)
returns boolean
language sql stable security invoker set search_path = ''
as $$
  select exists (
    select 1 from public.entries e
    where e.user_id = p_user and e.id::text = split_part(p_path, '/', 2)
      and e.kind = case p_bucket when 'movie-images' then 'movie' when 'travel-images' then 'trip' end
      and e.images @> jsonb_build_array(jsonb_build_object('path', p_path))
  );
$$;

create policy record_photos_read_own on storage.objects for select to authenticated
using (
  bucket_id in ('movie-images', 'travel-images')
  and owner_id = (select auth.uid()::text)
  and public.record_photo_path_is_valid(name, (select auth.uid()))
);
create policy record_photos_upload_own on storage.objects for insert to authenticated
with check (
  bucket_id in ('movie-images', 'travel-images')
  and owner_id = (select auth.uid()::text)
  and public.record_photo_path_is_valid(name, (select auth.uid()))
  and not exists (
    select 1 from public.record_photo_cleanup q
    where q.user_id = (select auth.uid()) and q.bucket_id = objects.bucket_id and q.path = objects.name
  )
);
create policy record_photos_remove_queued on storage.objects for delete to authenticated
using (
  bucket_id in ('movie-images', 'travel-images')
  and owner_id = (select auth.uid()::text)
  and public.record_photo_path_is_valid(name, (select auth.uid()))
  and exists (
    select 1 from public.record_photo_cleanup q
    where q.user_id = (select auth.uid()) and q.bucket_id = objects.bucket_id and q.path = objects.name
  )
  and not public.record_photo_is_linked((select auth.uid()), bucket_id, name)
);

create function public.validate_entry_photos()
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
        or not exists (select 1 from storage.objects o
          where o.bucket_id = bucket and o.name = photo_path and o.owner_id = new.user_id::text) then
        raise exception '照片文件不存在或正在删除，请重新上传。' using errcode = '22023';
      end if;
    end if;
  end loop;
  return new;
end;
$$;
create trigger entries_validate_photos before insert or update of images, user_id, id, kind on public.entries
for each row execute function public.validate_entry_photos();

create function public.queue_removed_entry_photos()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  retained_images jsonb := '[]';
begin
  if old.kind not in ('movie', 'trip') or old.images = '[]'::jsonb
    or not exists (select 1 from auth.users u where u.id = old.user_id) then
    return null;
  end if;
  if tg_op = 'UPDATE' and new.kind = old.kind and new.id = old.id and new.user_id = old.user_id then
    if new.images is not distinct from old.images then return null; end if;
    retained_images := new.images;
  end if;

  insert into public.record_photo_cleanup (user_id, bucket_id, path)
  select old.user_id, case old.kind when 'movie' then 'movie-images' else 'travel-images' end, photo->>'path'
  from jsonb_array_elements(old.images) photo
  where photo->>'path' is not null and not (retained_images @> jsonb_build_array(jsonb_build_object('path', photo->>'path')))
  on conflict do nothing;
  return null;
end;
$$;
create trigger entries_queue_removed_photos after update of images, user_id, id, kind or delete on public.entries
for each row execute function public.queue_removed_entry_photos();

-- A discarded upload may never have belonged to a row. Skip any path already attached,
-- including when an earlier save actually succeeded but its response was interrupted.
create function public.queue_record_photo_cleanup(p_bucket_id text, p_paths text[])
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  owner uuid := auth.uid();
  photo_path text;
  queued integer := 0;
  changed integer;
begin
  if owner is null or p_bucket_id is null or p_bucket_id not in ('movie-images', 'travel-images')
    or coalesce(cardinality(p_paths), 0) > 100 then
    raise exception '照片清理请求无效。' using errcode = '22023';
  end if;
  for photo_path in select distinct path from unnest(p_paths) p(path) order by path loop
    if public.record_photo_path_is_valid(photo_path, owner) is not true then
      raise exception '照片路径无效。' using errcode = '22023';
    end if;
    perform pg_advisory_xact_lock(hashtextextended(p_bucket_id || '/' || photo_path, 37008));
    if not public.record_photo_is_linked(owner, p_bucket_id, photo_path) then
      insert into public.record_photo_cleanup(user_id, bucket_id, path)
      values (owner, p_bucket_id, photo_path) on conflict do nothing;
      get diagnostics changed = row_count;
      queued := queued + changed;
    end if;
  end loop;
  return queued;
end;
$$;

revoke execute on function public.record_photo_path_is_valid(text,uuid,uuid), public.record_photo_is_linked(uuid,text,text),
  public.validate_entry_photos(), public.queue_removed_entry_photos(), public.queue_record_photo_cleanup(text,text[])
  from public, anon, authenticated;
grant execute on function public.record_photo_path_is_valid(text,uuid,uuid), public.record_photo_is_linked(uuid,text,text),
  public.queue_record_photo_cleanup(text,text[]) to authenticated;

commit;
