begin;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  nickname text check (nickname is null or char_length(btrim(nickname)) between 2 and 20),
  avatar_url text check (avatar_url is null or (char_length(avatar_url) <= 2048 and avatar_url ~* '^https?://[^/[:space:]]+[^[:space:]]*$')),
  bio text check (char_length(bio) <= 200),
  motto text check (char_length(motto) <= 40),
  birthday date,
  location text check (char_length(location) <= 120),
  theme text not null default 'light' check (theme in ('light','dark')),
  duration_mode text not null default 'smart' check (duration_mode in ('smart','hm')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
revoke all on public.profiles from public, anon, authenticated;
grant select on public.profiles to authenticated;
grant update(nickname,avatar_url,bio,motto,birthday,location,theme,duration_mode) on public.profiles to authenticated;
create policy profile_read_own on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy profile_update_own on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create function public.prepare_profile_update() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  new.nickname := regexp_replace(new.nickname,'^[[:space:]]+|[[:space:]]+$','','g');
  new.updated_at := clock_timestamp();
  return new;
end;
$$;
create trigger profiles_prepare before update on public.profiles for each row execute function public.prepare_profile_update();

create function public.create_account_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles(id,created_at)
  values (new.id,coalesce((to_jsonb(new)->>'created_at')::timestamptz,now()))
  on conflict (id) do nothing;
  return new;
end;
$$;
create trigger create_profile_after_registration after insert on auth.users
  for each row execute function public.create_account_profile();
insert into public.profiles(id,created_at)
  select u.id,coalesce((to_jsonb(u)->>'created_at')::timestamptz,now()) from auth.users u
  on conflict (id) do nothing;

-- Public bucket URLs can read the file; metadata listing and mutations stay owner-only.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('avatars','avatars',true,100000,array['image/webp','image/jpeg'])
on conflict (id) do update set public = true,file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy avatar_owner_metadata on storage.objects for select to authenticated using (
  bucket_id = 'avatars' and name = (select auth.uid()::text) || '/avatar.webp'
);
create policy avatar_owner_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'avatars' and name = (select auth.uid()::text) || '/avatar.webp'
);
create policy avatar_owner_update on storage.objects for update to authenticated using (
  bucket_id = 'avatars' and name = (select auth.uid()::text) || '/avatar.webp'
) with check (
  bucket_id = 'avatars' and name = (select auth.uid()::text) || '/avatar.webp'
);
create policy avatar_owner_delete on storage.objects for delete to authenticated using (
  bucket_id = 'avatars' and name = (select auth.uid()::text) || '/avatar.webp'
);

create function public.profile_record_count() returns bigint
language sql stable security invoker set search_path = '' as $$
  with account as (select (select auth.uid()) as id)
  select (select count(*) from public.entries e where e.user_id = a.id and not e.is_archived)
    + (select count(*) from public.tasks t where t.user_id = a.id and not t.is_archived)
    + (select count(*) from public.social_record s where s.user_id = a.id and not s.is_archived)
    + (select count(*) from public.wishlist w where w.user_id = a.id and not w.is_archived)
  from account a;
$$;

revoke execute on function public.prepare_profile_update(), public.create_account_profile(), public.profile_record_count()
  from public, anon, authenticated;
grant execute on function public.profile_record_count() to authenticated;

commit;
