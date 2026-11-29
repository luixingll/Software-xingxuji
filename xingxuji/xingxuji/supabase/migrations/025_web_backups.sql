begin;

create table public.web_backups (
  user_id uuid not null references auth.users(id) on delete cascade,
  path text not null primary key,
  kind text not null check (kind in ('daily','before-import')),
  created_at timestamptz not null default now(),
  bytes bigint not null check (bytes > 0)
);
create index web_backups_owner_date on public.web_backups(user_id,kind,created_at desc,path desc);
create table public.web_backup_jobs (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  state text not null default 'pending' check (state in ('pending','complete','failed')),
  primary key(user_id,day)
);
create table public.web_backup_notices (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  dismissed boolean not null default false,
  primary key(user_id,day)
);
create table public.web_records_restore (
  batch uuid not null,
  entity text not null,
  row_data jsonb not null
);
create index web_records_restore_batch on public.web_records_restore(batch,entity);

alter table public.web_backups enable row level security;
alter table public.web_backup_jobs enable row level security;
alter table public.web_backup_notices enable row level security;
alter table public.web_records_restore enable row level security;
revoke all on public.web_backups,public.web_backup_jobs,public.web_backup_notices,public.web_records_restore from public,anon,authenticated;
grant all on public.web_backups,public.web_backup_jobs,public.web_backup_notices,public.web_records_restore to service_role;
grant select on public.web_backups,public.web_backup_notices to authenticated;
grant update(dismissed) on public.web_backup_notices to authenticated;
create policy web_backups_read on public.web_backups for select to authenticated using (user_id=(select auth.uid()));
create policy web_backup_notices_read on public.web_backup_notices for select to authenticated using (user_id=(select auth.uid()));
create policy web_backup_notices_dismiss on public.web_backup_notices for update to authenticated
using (user_id=(select auth.uid())) with check (user_id=(select auth.uid()));

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('backups','backups',false,33554432,array['application/gzip'])
on conflict(id) do update set public=false, file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

create function public.web_backup_payload(p_owner uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('schema_version',1,'tables',jsonb_build_object(
    'profiles',coalesce((select jsonb_agg(to_jsonb(p)) from public.profiles p where p.id=p_owner),'[]'),
    'entries',coalesce((select jsonb_agg(to_jsonb(e)-array['search_text','parent_kind','duration','duration_min','created_record_date'])
      from public.entries e where e.user_id=p_owner),'[]'),
    'tasks',coalesce((select jsonb_agg(to_jsonb(t)-array['is_completed']) from public.tasks t where t.user_id=p_owner),'[]'),
    'social_record',coalesce((select jsonb_agg(to_jsonb(s)) from public.social_record s where s.user_id=p_owner),'[]'),
    'diary_entry',coalesce((select jsonb_agg(to_jsonb(d)) from public.diary_entry d where d.user_id=p_owner),'[]'),
    'wishlist',coalesce((select jsonb_agg(to_jsonb(w)) from public.wishlist w where w.user_id=p_owner),'[]'),
    'wishlist_logs',coalesce((select jsonb_agg(to_jsonb(l)) from public.wishlist_logs l where l.user_id=p_owner),'[]')
  ))
$$;

create function public.merge_web_backup(p_owner uuid,p_payload jsonb) returns integer
language plpgsql security definer set search_path='' as $$
declare
  allowed text[] := array['profiles','tasks','entries','social_record','diary_entry','wishlist','wishlist_logs'];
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
      if entity_name<>'profiles' then item := item || jsonb_build_object('user_id',p_owner); end if;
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
revoke execute on function public.web_backup_payload(uuid),public.merge_web_backup(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.web_backup_payload(uuid),public.merge_web_backup(uuid,jsonb) to service_role;

commit;
