begin;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('record-thumbnails','record-thumbnails',false,30000,array['image/webp'])
on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
create policy record_thumbnails_owner on storage.objects for all to authenticated
using (bucket_id='record-thumbnails' and split_part(name,'/',1)=(select auth.uid())::text)
with check (bucket_id='record-thumbnails' and split_part(name,'/',1)=(select auth.uid())::text and
  name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.webp$');
do $$
begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime')
    and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='profiles') then
    alter publication supabase_realtime add table public.profiles;
  end if;
end;
$$;
commit;
