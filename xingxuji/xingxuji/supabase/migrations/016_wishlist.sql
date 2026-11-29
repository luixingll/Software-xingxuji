begin;

create table public.wishlist (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 160),
  category text not null check (category in ('想做','想去','想拥有')),
  description text not null default '',
  time_type text not null default 'someday' check (time_type in ('someday','dated')),
  target_month text check (target_month ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$'),
  cover_url text check (cover_url ~* '^https?://[^/[:space:]]+[^[:space:]]*$'),
  cover_path text check (cover_path is null or public.record_photo_path_is_valid(cover_path,user_id,id)),
  priority text not null default 'normal' check (priority in ('low','normal','high')),
  status text not null default 'pending' check (status in ('pending','fulfilled','abandoned')),
  fulfilled_at timestamptz,
  fulfilled_note text not null default '',
  is_archived boolean not null default false,
  created_at timestamptz not null default now(),
  unique (id,user_id),
  check ((time_type = 'dated') = (target_month is not null)),
  check ((status = 'fulfilled') = (fulfilled_at is not null)),
  check (status <> 'abandoned' or is_archived),
  check (char_length(description) <= 6000 and char_length(fulfilled_note) <= 6000)
);

create table public.wishlist_logs (
  id uuid primary key default gen_random_uuid(),
  wish_id uuid not null,
  user_id uuid not null default auth.uid(),
  content text not null default '' check (char_length(content) <= 6000),
  image_urls jsonb not null default '[]' check (jsonb_typeof(image_urls) = 'array' and jsonb_array_length(image_urls) <= 9),
  kind text not null default 'progress' check (kind in ('progress','fulfilled')),
  created_at timestamptz not null default now(),
  foreign key (wish_id,user_id) references public.wishlist(id,user_id) on delete cascade,
  check (kind = 'fulfilled' or btrim(content) <> '' or jsonb_array_length(image_urls) > 0)
);

create index idx_wishlist_user_status_archive on public.wishlist(user_id,status,is_archived);
create index idx_wishlist_logs_wish_created on public.wishlist_logs(wish_id,created_at desc,id desc);
create unique index idx_wishlist_single_fulfillment on public.wishlist_logs(wish_id) where kind = 'fulfilled';

alter table public.wishlist enable row level security;
alter table public.wishlist_logs enable row level security;
revoke all on public.wishlist, public.wishlist_logs from public, anon, authenticated;
grant select, insert, update, delete on public.wishlist, public.wishlist_logs to authenticated;
create policy wishlist_own on public.wishlist for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy wishlist_logs_own on public.wishlist_logs for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types) values
  ('wishlist-images','wishlist-images',false,500000,array['image/webp']),
  ('wishlist-covers','wishlist-covers',false,500000,array['image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

alter table public.record_photo_cleanup drop constraint record_photo_cleanup_bucket_id_check,
  add constraint record_photo_cleanup_bucket_id_check check (bucket_id in
    ('movie-images','travel-images','social-images','wishlist-images','wishlist-covers'));

create or replace function public.record_photo_is_linked(p_user uuid, p_bucket text, p_path text)
returns boolean language sql stable security invoker set search_path = '' as $$
  select case p_bucket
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
    ('movie-images','travel-images','social-images','wishlist-images','wishlist-covers')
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

create policy wishlist_photo_read on storage.objects for select to authenticated using (
  bucket_id in ('wishlist-images','wishlist-covers') and owner_id = (select auth.uid()::text)
  and public.record_photo_path_is_valid(name,(select auth.uid()))
);
create policy wishlist_photo_upload on storage.objects for insert to authenticated with check (
  bucket_id in ('wishlist-images','wishlist-covers') and owner_id = (select auth.uid()::text)
  and public.record_photo_path_is_valid(name,(select auth.uid()))
  and not exists (select 1 from public.record_photo_cleanup q
    where q.user_id = (select auth.uid()) and q.bucket_id = objects.bucket_id and q.path = objects.name)
);
create policy wishlist_photo_remove on storage.objects for delete to authenticated using (
  bucket_id in ('wishlist-images','wishlist-covers') and owner_id = (select auth.uid()::text)
  and public.record_photo_path_is_valid(name,(select auth.uid()))
  and exists (select 1 from public.record_photo_cleanup q
    where q.user_id = (select auth.uid()) and q.bucket_id = objects.bucket_id and q.path = objects.name)
  and not public.record_photo_is_linked((select auth.uid()),bucket_id,name)
);

create function public.validate_wishlist_photo(p_bucket text,p_owner uuid,p_id uuid,p_path text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if public.record_photo_path_is_valid(p_path,p_owner,p_id) is not true then
    raise exception '照片路径无效。' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_bucket || '/' || p_path,37008));
  if exists (select 1 from public.record_photo_cleanup q where q.user_id = p_owner and q.bucket_id = p_bucket and q.path = p_path)
    or not exists (select 1 from storage.objects o where o.bucket_id = p_bucket and o.owner_id = p_owner::text and o.name = p_path) then
    raise exception '照片无法读取，请重新上传。' using errcode = '22023';
  end if;
end;
$$;

create function public.prepare_wishlist() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.title := btrim(new.title);
  if auth.uid() is not null and auth.uid() <> new.user_id then raise exception '无法修改这条愿望。'; end if;
  if tg_op = 'UPDATE' then
    if new.id <> old.id or new.user_id <> old.user_id then raise exception '愿望标识不可修改。'; end if;
    if new.cover_path is not distinct from old.cover_path then return new; end if;
  end if;
  if new.cover_path is not null then
    perform public.validate_wishlist_photo('wishlist-covers',new.user_id,new.id,new.cover_path);
  end if;
  return new;
end;
$$;
create trigger wishlist_prepare before insert or update on public.wishlist for each row execute function public.prepare_wishlist();

create function public.prepare_wishlist_log() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  previous jsonb := '[]';
  photo jsonb;
  photo_path text;
begin
  if auth.uid() is not null and auth.uid() <> new.user_id then raise exception '无法修改这条记录。'; end if;
  if tg_op = 'UPDATE' then
    if new.id <> old.id or new.user_id <> old.user_id or new.wish_id <> old.wish_id
      or new.kind <> old.kind or new.created_at <> old.created_at then raise exception '记录标识不可修改。'; end if;
    if new.image_urls is not distinct from old.image_urls then return new; end if;
    previous := old.image_urls;
  elsif new.kind = 'fulfilled' and not exists (
    select 1 from public.wishlist w where w.id = new.wish_id and w.user_id = new.user_id
      and w.status = 'fulfilled' and w.fulfilled_at = new.created_at
  ) then
    raise exception '请通过实现愿望添加这条记录。';
  end if;
  if jsonb_typeof(new.image_urls) is distinct from 'array' or jsonb_array_length(new.image_urls) > 9 then
    raise exception '每条记录最多 9 张照片。';
  end if;
  for photo in select value from jsonb_array_elements(new.image_urls) order by value->>'path' loop
    photo_path := photo->>'path';
    if jsonb_typeof(photo) is distinct from 'object' or jsonb_typeof(photo->'path') is distinct from 'string'
      or jsonb_typeof(photo->'caption') is distinct from 'string' or char_length(photo->>'caption') > 240 then
      raise exception '照片或说明无效。';
    end if;
    if not (previous @> jsonb_build_array(jsonb_build_object('path',photo_path))) then
      perform public.validate_wishlist_photo('wishlist-images',new.user_id,new.id,photo_path);
    end if;
  end loop;
  return new;
end;
$$;
create trigger wishlist_log_prepare before insert or update on public.wishlist_logs for each row execute function public.prepare_wishlist_log();

create function public.clean_removed_wishlist_photos() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  retained jsonb := '[]';
begin
  if not exists (select 1 from auth.users u where u.id = old.user_id) then return null; end if;
  if tg_table_name = 'wishlist' then
    if old.cover_path is null then return null; end if;
    if tg_op = 'UPDATE' and new.cover_path is not distinct from old.cover_path then return null; end if;
    insert into public.record_photo_cleanup(user_id,bucket_id,path)
    values(old.user_id,'wishlist-covers',old.cover_path) on conflict do nothing;
  else
    if tg_op = 'UPDATE' then retained := new.image_urls; end if;
    insert into public.record_photo_cleanup(user_id,bucket_id,path)
    select old.user_id,'wishlist-images',photo->>'path' from jsonb_array_elements(old.image_urls) photo
    where not (retained @> jsonb_build_array(jsonb_build_object('path',photo->>'path')))
    on conflict do nothing;
  end if;
  return null;
end;
$$;
create trigger wishlist_queue_removed_cover after update of cover_path or delete on public.wishlist
  for each row execute function public.clean_removed_wishlist_photos();
create trigger wishlist_queue_removed_photos after update of image_urls or delete on public.wishlist_logs
  for each row execute function public.clean_removed_wishlist_photos();

create function public.sync_wishlist_fulfilled_note() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if old.kind = 'fulfilled' then
    update public.wishlist set fulfilled_note = case when tg_op = 'DELETE' then '' else new.content end
    where id = old.wish_id and user_id = old.user_id and status = 'fulfilled';
  end if;
  return null;
end;
$$;
create trigger wishlist_sync_fulfilled_note after update of content or delete on public.wishlist_logs
  for each row execute function public.sync_wishlist_fulfilled_note();

create function public.fulfill_wish(p_wish_id uuid,p_log_id uuid,p_content text default '',p_image_urls jsonb default '[]')
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  wish public.wishlist;
  log public.wishlist_logs;
  achieved_at timestamptz := statement_timestamp();
begin
  select * into wish from public.wishlist w where w.id = p_wish_id and w.user_id = (select auth.uid()) for update;
  if wish.id is null then raise exception '找不到这条愿望。'; end if;
  if wish.status = 'fulfilled' then
    select * into log from public.wishlist_logs l where l.wish_id = wish.id and l.id = p_log_id and l.kind = 'fulfilled';
    if found then return to_jsonb(log) - 'user_id'; end if;
  end if;
  if wish.status <> 'pending' or wish.is_archived then raise exception '这条愿望当前无法标记为实现。'; end if;

  update public.wishlist set status = 'fulfilled', fulfilled_at = achieved_at, fulfilled_note = btrim(coalesce(p_content,''))
  where id = wish.id;
  insert into public.wishlist_logs(id,wish_id,user_id,content,image_urls,kind,created_at)
  values(p_log_id,wish.id,wish.user_id,btrim(coalesce(p_content,'')),p_image_urls,'fulfilled',achieved_at)
  returning * into log;
  return to_jsonb(log) - 'user_id';
end;
$$;

create function public.wishlist_overview(p_today date,p_category text default null,p_pages jsonb default '{}')
returns jsonb language sql stable security invoker set search_path = '' as $$
  with wishes as (
    select w.*, case
      when w.is_archived then 'archived'
      when w.status = 'fulfilled' then 'fulfilled'
      when w.time_type = 'someday' then 'someday'
      when w.target_month < to_char(p_today,'YYYY-MM') then 'past'
      else 'upcoming' end group_key
    from public.wishlist w where w.user_id = (select auth.uid())
  ), ranked as (
    select w.*, row_number() over (partition by group_key order by
      case when group_key = 'upcoming' then target_month end asc,
      case when group_key = 'past' then target_month end desc,
      case when group_key = 'fulfilled' then fulfilled_at end desc,
      created_at desc, id desc) list_position
    from wishes w where p_category is null or w.category = p_category
  ), totals as (
    select group_key,count(*) total from ranked group by group_key
  ), shown as (
    select r.group_key, r.list_position,
      (to_jsonb(r) - 'user_id' - 'group_key' - 'list_position') || jsonb_build_object(
        'latestContent',feeling.content,'latestPhotos',coalesce(photos.image_urls,'[]')
      ) item
    from ranked r
    left join lateral (
      select l.content from public.wishlist_logs l where l.wish_id = r.id and l.content <> ''
      order by l.created_at desc,l.id desc limit 1
    ) feeling on true
    left join lateral (
      select l.image_urls from public.wishlist_logs l where l.wish_id = r.id and l.image_urls <> '[]'
      order by l.created_at desc,l.id desc limit 1
    ) photos on true
    where r.list_position between greatest(coalesce((p_pages->>r.group_key)::bigint,0),0) * 30 - 29
      and greatest(coalesce((p_pages->>r.group_key)::bigint,0),0) * 30
  ), pages as (
    select group_key, jsonb_agg(item order by list_position) rows from shown group by group_key
  ), eligible as (
    select count(*) count, min(id::text) first_id from wishes
    where status = 'pending' and time_type = 'someday' and not is_archived
  )
  select jsonb_build_object(
    'stats', (select jsonb_build_object(
      'total',count(*), 'fulfilled',count(*) filter (where status = 'fulfilled'),
      'categories',jsonb_build_object('想做',count(*) filter (where category = '想做'),
        '想去',count(*) filter (where category = '想去'),'想拥有',count(*) filter (where category = '想拥有')),
      'randomCount',(select count from eligible),
      'onlyRandomId',(select case when count = 1 then first_id end from eligible)
    ) from wishes),
    'groups',coalesce((select jsonb_object_agg(t.group_key,jsonb_build_object('total',t.total,'rows',coalesce(p.rows,'[]')))
      from totals t left join pages p using(group_key)),'{}')
  );
$$;

create function public.draw_wish(p_previous uuid default null)
returns jsonb language sql volatile security invoker set search_path = '' as $$
  select jsonb_build_object('id',w.id,'title',w.title,'category',w.category,'created_at',w.created_at)
  from public.wishlist w where w.user_id = (select auth.uid()) and w.status = 'pending'
    and w.time_type = 'someday' and not w.is_archived and w.id is distinct from p_previous
  order by random() limit 1;
$$;

revoke execute on function public.validate_wishlist_photo(text,uuid,uuid,text), public.prepare_wishlist(),
  public.prepare_wishlist_log(), public.clean_removed_wishlist_photos(), public.sync_wishlist_fulfilled_note(),
  public.fulfill_wish(uuid,uuid,text,jsonb), public.wishlist_overview(date,text,jsonb), public.draw_wish(uuid)
  from public, anon, authenticated;
grant execute on function public.fulfill_wish(uuid,uuid,text,jsonb), public.wishlist_overview(date,text,jsonb), public.draw_wish(uuid)
  to authenticated;

commit;
