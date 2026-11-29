begin;

create table public.diary_entry (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  entry_date date not null,
  title text check (char_length(title) <= 160),
  content text not null default '' check (char_length(content) <= 60000),
  mood text check (mood in ('great','good','calm','low','down')),
  weather text check (weather in ('sunny','cloudy','overcast','rain','snow','windy')),
  images jsonb not null default '[]' check (jsonb_typeof(images) = 'array' and jsonb_array_length(images) <= 9),
  tags text[] not null default '{}',
  is_private boolean not null default true,
  is_archived boolean not null default false,
  word_count integer not null default 0 check (word_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id,entry_date)
);

-- The unique constraint supplies the (user_id, entry_date) index.
create index idx_diary_user_archive_date on public.diary_entry(user_id,is_archived,entry_date desc);
alter table public.diary_entry enable row level security;
revoke all on public.diary_entry from public, anon, authenticated;
grant select, insert, update, delete on public.diary_entry to authenticated;
create policy diary_own on public.diary_entry for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create function public.diary_word_count(p_content text) returns integer
language sql immutable strict security invoker set search_path = '' as $$
  select count(*)::integer from regexp_matches(
    p_content collate "C",
    U&'[\3007\3400-\4DBF\4E00-\9FFF\F900-\FAFF\+020000-\+02FFFF\+030000-\+0323AF]|[A-Za-z]+(?:[''\2019][A-Za-z]+)*',
    'g'
  );
$$;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('diary-images','diary-images',false,500000,array['image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

alter table public.record_photo_cleanup drop constraint record_photo_cleanup_bucket_id_check,
  add constraint record_photo_cleanup_bucket_id_check check (bucket_id in
    ('movie-images','travel-images','social-images','wishlist-images','wishlist-covers','diary-images'));

create or replace function public.record_photo_is_linked(p_user uuid, p_bucket text, p_path text)
returns boolean language sql stable security invoker set search_path = '' as $$
  select case p_bucket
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
    ('movie-images','travel-images','social-images','wishlist-images','wishlist-covers','diary-images')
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

create policy diary_photo_read on storage.objects for select to authenticated using (
  bucket_id = 'diary-images' and owner_id = (select auth.uid()::text)
  and public.record_photo_path_is_valid(name,(select auth.uid()))
);
create policy diary_photo_upload on storage.objects for insert to authenticated with check (
  bucket_id = 'diary-images' and owner_id = (select auth.uid()::text)
  and public.record_photo_path_is_valid(name,(select auth.uid()))
  and not exists (select 1 from public.record_photo_cleanup q
    where q.user_id = (select auth.uid()) and q.bucket_id = objects.bucket_id and q.path = objects.name)
);
create policy diary_photo_remove on storage.objects for delete to authenticated using (
  bucket_id = 'diary-images' and owner_id = (select auth.uid()::text)
  and public.record_photo_path_is_valid(name,(select auth.uid()))
  and exists (select 1 from public.record_photo_cleanup q
    where q.user_id = (select auth.uid()) and q.bucket_id = objects.bucket_id and q.path = objects.name)
  and not public.record_photo_is_linked((select auth.uid()),bucket_id,name)
);

create function public.prepare_diary_entry() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  previous jsonb := '[]';
  photo jsonb;
  photo_path text;
begin
  if auth.uid() is not null and auth.uid() is distinct from new.user_id then
    raise exception '无法修改这篇日记。' using errcode = '42501';
  end if;
  new.title := nullif(btrim(new.title),'');
  if cardinality(new.tags) > 20 or exists (
    select 1 from unnest(new.tags) t where t is null or char_length(btrim(t)) not between 1 and 30
  ) then raise exception '最多添加 20 个标签，每个标签最多 30 字。'; end if;

  if tg_op = 'UPDATE' then
    if new.id <> old.id or new.user_id <> old.user_id or new.entry_date <> old.entry_date then
      raise exception '日记的归属日期和标识不可修改。';
    end if;
    new.created_at := old.created_at;
    new.updated_at := greatest(clock_timestamp(),old.updated_at + interval '1 microsecond');
    new.word_count := case when new.content is distinct from old.content then public.diary_word_count(new.content) else old.word_count end;
    if new.images is not distinct from old.images then return new; end if;
    previous := old.images;
  else
    new.created_at := clock_timestamp();
    new.updated_at := new.created_at;
    new.word_count := public.diary_word_count(new.content);
  end if;

  if jsonb_typeof(new.images) is distinct from 'array' or jsonb_array_length(new.images) > 9 then
    raise exception '每篇日记最多 9 张照片。';
  end if;
  for photo in select value from jsonb_array_elements(new.images) order by value->>'path' loop
    photo_path := photo->>'path';
    if jsonb_typeof(photo) is distinct from 'object' or jsonb_typeof(photo->'path') is distinct from 'string'
      or jsonb_typeof(photo->'caption') is distinct from 'string' or char_length(photo->>'caption') > 240
      or coalesce(jsonb_typeof(photo->'url'),'null') not in ('string','null')
      or (nullif(photo->>'url','') is not null and photo->>'url' !~* '^https?://[^/[:space:]]+[^[:space:]]*$') then
      raise exception '照片或说明无效。';
    end if;
    if not (previous @> jsonb_build_array(jsonb_build_object('path',photo_path))) then
      perform public.validate_wishlist_photo('diary-images',new.user_id,new.id,photo_path);
    end if;
  end loop;
  return new;
end;
$$;
create trigger diary_prepare before insert or update on public.diary_entry for each row execute function public.prepare_diary_entry();

create function public.queue_removed_diary_photos() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  retained jsonb := '[]';
begin
  if not exists (select 1 from auth.users u where u.id = old.user_id) then return null; end if;
  if tg_op = 'UPDATE' then retained := new.images; end if;
  insert into public.record_photo_cleanup(user_id,bucket_id,path)
  select old.user_id,'diary-images',photo->>'path' from jsonb_array_elements(old.images) photo
  where not (retained @> jsonb_build_array(jsonb_build_object('path',photo->>'path')))
  on conflict do nothing;
  return null;
end;
$$;
create trigger diary_queue_removed_photos after update of images or delete on public.diary_entry
  for each row execute function public.queue_removed_diary_photos();

create function public.diary_streak(p_today date) returns integer
language sql stable security invoker set search_path = '' as $$
  with recursive days(entry_date) as (
    select d.entry_date from public.diary_entry d
    where d.user_id = (select auth.uid()) and not d.is_archived and d.entry_date = p_today
    union all
    select d.entry_date from days x join public.diary_entry d on d.entry_date = x.entry_date - 1
    where d.user_id = (select auth.uid()) and not d.is_archived
  )
  select count(*)::integer from days;
$$;

create function public.diary_overview(p_today date,p_month date,p_query text default '',p_filter text default 'all',
  p_page integer default 1,p_archive_page integer default null)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with params as (
    select (select auth.uid()) owner, lower(left(btrim(coalesce(p_query,'')),100)) term,
      date_trunc('month',p_today::timestamp)::date current_month,
      date_trunc('month',p_month::timestamp)::date viewed_month
  ), matched as (
    select d.id,d.entry_date,d.title,d.mood,d.weather,d.images,d.tags,d.word_count,d.is_archived,
      case when p.term = '' then 0 else strpos(lower(d.content),p.term) end hit
    from public.diary_entry d cross join params p where d.user_id = p.owner
      and (p_filter <> 'photos' or d.images <> '[]')
      and (p_filter <> 'tags' or cardinality(d.tags) > 0)
      and (p.term = '' or strpos(lower(coalesce(d.title,'')),p.term) > 0 or strpos(lower(d.content),p.term) > 0)
  ), selected as (
    (select m.* from matched m where not m.is_archived order by m.entry_date desc
      limit(case when p_page is null then 0 else 30 end) offset ((greatest(coalesce(p_page,1),1)::bigint-1)*30))
    union all
    (select m.* from matched m where m.is_archived order by m.entry_date desc
      limit(case when p_archive_page is null then 0 else 30 end)
      offset ((greatest(coalesce(p_archive_page,1),1)::bigint-1)*30))
  ), cards as (
    select s.is_archived,s.entry_date,
      (to_jsonb(s) - 'hit') || jsonb_build_object('excerpt',
        (case when s.hit > 37 then '…' else '' end)
        || substring(d.content from greatest(s.hit - 36,1) for 220)
        || (case when char_length(d.content) >= greatest(s.hit - 36,1) + 220 then '…' else '' end)
      ) item
    from selected s join public.diary_entry d on d.id = s.id
  ), totals as (
    select count(*) filter (where not is_archived) active,count(*) filter (where is_archived) archived from matched
  ), stats as (
    select count(*) filter (where d.entry_date >= p.current_month and d.entry_date < p.current_month + interval '1 month') monthly,
      count(*) total,coalesce(sum(d.word_count),0) words
    from public.diary_entry d cross join params p where d.user_id = p.owner and not d.is_archived
  )
  select jsonb_build_object(
    'today',(select jsonb_build_object('id',d.id,'word_count',d.word_count,'is_archived',d.is_archived)
      from public.diary_entry d cross join params p where d.user_id = p.owner and d.entry_date = p_today),
    'dates',coalesce((select jsonb_agg(d.entry_date order by d.entry_date) from public.diary_entry d cross join params p
      where d.user_id = p.owner and not d.is_archived
        and d.entry_date >= p.viewed_month and d.entry_date < p.viewed_month + interval '1 month'),'[]'),
    'active',jsonb_build_object('total',t.active,'rows',coalesce((select jsonb_agg(c.item order by c.entry_date desc) from cards c where not c.is_archived),'[]')),
    'archived',jsonb_build_object('total',t.archived,'rows',coalesce((select jsonb_agg(c.item order by c.entry_date desc) from cards c where c.is_archived),'[]')),
    'stats',jsonb_build_object('monthly',s.monthly,'streak',public.diary_streak(p_today),'total',s.total,'words',s.words)
  ) from totals t cross join stats s;
$$;

revoke execute on function public.prepare_diary_entry(), public.queue_removed_diary_photos(), public.diary_word_count(text),
  public.diary_streak(date), public.diary_overview(date,date,text,text,integer,integer) from public, anon, authenticated;
grant execute on function public.diary_streak(date), public.diary_overview(date,date,text,text,integer,integer) to authenticated;

-- The feed projects a fixed message and never selects personal diary fields.
create or replace function public.dashboard_stats_v2(p_page integer default 1) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with day as (select (statement_timestamp() at time zone 'Asia/Shanghai')::date as today),
  events as (
    select e.id, e.kind, e.created_at, to_jsonb(e) - 'user_id' - 'parent_kind' - 'search_text' as item
    from public.entries e cross join day where e.user_id = (select auth.uid()) and not e.is_archived and e.created_record_date = day.today
    union all
    select t.id, 'task', t.created_at, public.task_backup_row(t)
    from public.tasks t cross join day where t.user_id = (select auth.uid()) and not t.is_archived
      and t.created_at >= (day.today::timestamp at time zone 'Asia/Shanghai')
      and t.created_at < ((day.today + 1)::timestamp at time zone 'Asia/Shanghai')
    union all
    select s.id, 'social', s.created_at, (to_jsonb(s) - 'user_id') || jsonb_build_object('kind','social')
    from public.social_record s cross join day where s.user_id = (select auth.uid()) and not s.is_archived
      and s.created_at >= (day.today::timestamp at time zone 'Asia/Shanghai')
      and s.created_at < ((day.today + 1)::timestamp at time zone 'Asia/Shanghai')
    union all
    select d.id, 'diary', d.created_at, jsonb_build_object(
      'id',d.id,'kind','diary','title','写了一篇日记','created_at',d.created_at)
    from public.diary_entry d cross join day where d.user_id = (select auth.uid())
      and d.entry_date = day.today and not d.is_archived and not d.is_private
  ), page as (
    select * from events order by created_at desc, id desc
    limit 30 offset ((greatest(coalesce(p_page, 1), 1)::bigint - 1) * 30)
  )
  select jsonb_build_object(
    'focus', public.focus_stats_v2(),
    'checkinCount', (select count(*) from public.entries e cross join day
      where e.user_id = (select auth.uid()) and e.kind = 'checkin' and not e.is_archived and e.record_date = day.today),
    'newRecords', (select count(*) from events where kind in ('book','exercise','movie','trip','social')),
    'recentTotal', (select count(*) from events),
    'recent', coalesce((select jsonb_agg(item order by created_at desc, id desc) from page), '[]')
  );
$$;

commit;
