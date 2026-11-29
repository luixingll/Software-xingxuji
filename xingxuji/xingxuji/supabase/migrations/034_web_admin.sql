begin;

alter table public.profiles add column role text not null default 'user' check (role in ('user','admin'));
create index profiles_role_idx on public.profiles(role);
revoke update(role) on public.profiles from public,anon,authenticated;

create function public.is_site_admin() returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.profiles where id=(select auth.uid()) and role='admin');
$$;
revoke all on function public.is_site_admin() from public,anon;
grant execute on function public.is_site_admin() to authenticated;

create policy profile_read_admin on public.profiles for select to authenticated using (
  (select public.is_site_admin()) and coalesce(nullif(current_setting('request.headers',true),''),'{}')::jsonb->>'x-xingxuji-admin-read'='true');
do $$
declare rel text;
begin
  foreach rel in array array['entries','tasks','social_record','diary_entry','wishlist','wishlist_logs','archive_sync_records'] loop
    execute format($policy$create policy admin_read on public.%I for select to authenticated using (
      (select public.is_site_admin()) and coalesce(nullif(current_setting('request.headers',true),''),'{}')::jsonb->>'x-xingxuji-admin-read'='true')$policy$,rel);
  end loop;
end;
$$;

-- Managed photo paths must still be checked against the caller after expanding
-- SELECT policies. Existing owner policies continue to control all writes.
create table public.admin_audit_logs (
  id uuid primary key default gen_random_uuid(), actor_id uuid, target_user_id uuid,
  action text not null check(action in ('view_detail','export_package','send_notice','purge_old','delete_account','access_denied')),
  target_date_from date, target_date_to date, record_count bigint, photo_count bigint,
  before_data jsonb, after_data jsonb, ip text, created_at timestamptz not null default now()
);
create index admin_audit_target_date_idx on public.admin_audit_logs(target_user_id,created_at desc);
alter table public.admin_audit_logs enable row level security;
revoke all on public.admin_audit_logs from public,anon,authenticated;
grant select on public.admin_audit_logs to authenticated;
grant select,insert on public.admin_audit_logs to service_role;
create policy admin_audit_read on public.admin_audit_logs for select to authenticated using ((select public.is_site_admin()));

create table public.user_messages (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  type text not null check(type in ('storage_notice','system')), title text not null, body text not null,
  data jsonb, read_at timestamptz, created_at timestamptz not null default now()
);
create index user_messages_read_idx on public.user_messages(user_id,read_at);
create index user_messages_recent_idx on public.user_messages(user_id,type,created_at desc);
alter table public.user_messages enable row level security;
revoke all on public.user_messages from public,anon,authenticated;
grant select,update(read_at) on public.user_messages to authenticated;
grant select,insert on public.user_messages to service_role;
create policy inbox_read on public.user_messages for select to authenticated using (user_id=(select auth.uid()));
create policy inbox_mark_read on public.user_messages for update to authenticated
  using (user_id=(select auth.uid())) with check (user_id=(select auth.uid()));

create table public.admin_exports (
  id uuid primary key, actor_id uuid not null, target_user_id uuid not null, path text not null unique,
  fingerprint text not null, bytes bigint not null check(bytes>0), record_count bigint not null,
  photo_count bigint not null, created_at timestamptz not null default now(), expires_at timestamptz not null
);
create index admin_exports_target_idx on public.admin_exports(target_user_id,created_at desc);
create table public.admin_asset_jobs (
  bucket_id text not null, path text not null, target_user_id uuid not null, bytes bigint not null default 0,
  attempts integer not null default 0, available_at timestamptz not null default now(),
  primary key(bucket_id,path)
);
create index admin_asset_jobs_ready_idx on public.admin_asset_jobs(available_at);
alter table public.admin_exports enable row level security;
alter table public.admin_asset_jobs enable row level security;
revoke all on public.admin_exports,public.admin_asset_jobs from public,anon,authenticated;
grant select,insert,update,delete on public.admin_exports,public.admin_asset_jobs to service_role;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('admin_exports','admin_exports',false,48000000,array['application/zip'])
on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

create function public.admin_account_exists() returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from auth.users where id=(select auth.uid()));
$$;
revoke all on function public.admin_account_exists() from public,anon;
grant execute on function public.admin_account_exists() to authenticated;
create policy admin_storage_account_active on storage.objects as restrictive for all to authenticated
  using ((select public.admin_account_exists())) with check ((select public.admin_account_exists()));

create function public.admin_asset_is_pending(p_bucket text,p_path text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.admin_asset_jobs where bucket_id=p_bucket and path=p_path and bucket_id<>'admin_exports');
$$;
revoke all on function public.admin_asset_is_pending(text,text) from public,anon;
grant execute on function public.admin_asset_is_pending(text,text) to authenticated,service_role;
create policy admin_storage_pending_insert on storage.objects as restrictive for insert to authenticated
  with check (not public.admin_asset_is_pending(bucket_id,name));
create policy admin_storage_pending_update on storage.objects as restrictive for update to authenticated
  using (not public.admin_asset_is_pending(bucket_id,name)) with check (not public.admin_asset_is_pending(bucket_id,name));

create or replace function public.archive_thumbnail_exists(p_owner uuid,p_path text) returns boolean
language sql stable security invoker set search_path='' as $$
  select exists(select 1 from storage.objects where owner_id=p_owner::text and not public.admin_asset_is_pending(bucket_id,name)
    and ((bucket_id='archive-thumbnails' and name=p_owner::text||'/'||replace(split_part(p_path,'/',3),'.webp','_thumb.webp'))
      or (bucket_id='record-thumbnails' and name=p_path)));
$$;

create function public.admin_assert(p_actor uuid) returns void language plpgsql stable security definer set search_path='' as $$
begin
  if not exists(select 1 from public.profiles where id=p_actor and role='admin') then
    raise exception 'admin required' using errcode='42501';
  end if;
end;
$$;

create function public.admin_cutoff(p_now timestamptz default now()) returns date language sql stable set search_path='' as $$
  select (p_now at time zone 'Asia/Shanghai')::date - 6;
$$;

create function public.admin_records(p_user uuid) returns table(module text,id uuid,day date,images jsonb,purgeable boolean)
language sql stable security definer set search_path='' as $$
  select e.kind,e.id,coalesce(e.record_date,(e.created_at at time zone 'Asia/Shanghai')::date),e.images,
    e.kind in ('focus','book','exercise','movie','trip','checkin') from public.entries e where e.user_id=p_user
  union all select 'task',t.id,coalesce((t.completed_at at time zone 'Asia/Shanghai')::date,t.plan_date),null,true
    from public.tasks t where t.user_id=p_user
  union all select 'social',s.id,coalesce(s.record_date,(s.created_at at time zone 'Asia/Shanghai')::date),s.images,true
    from public.social_record s where s.user_id=p_user
  union all select 'diary',d.id,d.entry_date,d.images,true from public.diary_entry d where d.user_id=p_user
  union all select 'wishlist',w.id,(w.created_at at time zone 'Asia/Shanghai')::date,
    jsonb_build_array(jsonb_build_object('path',w.cover_path)),false from public.wishlist w where w.user_id=p_user
  union all select 'wish_log',l.id,(l.created_at at time zone 'Asia/Shanghai')::date,l.image_urls,true
    from public.wishlist_logs l where l.user_id=p_user
  union all select 'contacts',c.uuid,(c.changed_at at time zone 'Asia/Shanghai')::date,null,false
    from public.archive_sync_records c where c.user_id=p_user and c.entity='contacts' and c.deleted_at is null;
$$;

create function public.admin_assets(p_user uuid) returns table(bucket_id text,path text,bytes bigint,asset_key text)
language sql stable security definer set search_path='' as $$
  select o.bucket_id,o.name,case when (to_jsonb(o)->'metadata'->>'size') ~ '^[0-9]{1,15}$'
    then (to_jsonb(o)->'metadata'->>'size')::bigint else 0 end,
    regexp_replace(regexp_replace(o.name,'^.*/',''),'(_thumb)?\.webp$','')
  from storage.objects o where o.bucket_id<>'admin_exports' and
    (o.owner_id=p_user::text or to_jsonb(o)->>'owner'=p_user::text or
      (o.bucket_id in ('avatars','archive-thumbnails','record-thumbnails','movie-images','travel-images','social-images',
        'wishlist-images','wishlist-covers','diary-images','backups') and split_part(o.name,'/',1)=p_user::text));
$$;

create function public.admin_metrics(p_user uuid,p_detail boolean default false) returns jsonb
language sql stable security definer set search_path='' as $$
  with records as (select * from public.admin_records(p_user)),
  modules as (select module,count(*) as total,count(*) filter(where day>=public.admin_cutoff() and day<public.admin_cutoff()+7) as recent,
      count(*) filter(where day<public.admin_cutoff()) as older from records group by module)
  select jsonb_build_object('total',(select count(*) from records),
    'recent',(select count(*) from records where day>=public.admin_cutoff() and day<public.admin_cutoff()+7),
    'older',(select count(*) from records where day<public.admin_cutoff()),
    'purgeable',(select count(*) from records where day<public.admin_cutoff() and purgeable),
    'photos',(select count(distinct asset_key) from public.admin_assets(p_user) where bucket_id not in ('backups','avatars')),
    'bytes',(select coalesce(sum(bytes),0) from public.admin_assets(p_user)),
    'modules',case when p_detail then (select coalesce(jsonb_agg(to_jsonb(m) order by module),'[]') from modules m) else '[]'::jsonb end);
$$;

create function public.admin_account_info(p_user uuid) returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('user_id',u.id,'email',to_jsonb(u)->>'email','nickname',p.nickname,'avatar_url',p.avatar_url,
    'role',coalesce(p.role,'user'),'created_at',coalesce(to_jsonb(u)->>'created_at',p.created_at::text),
    'last_sign_in_at',to_jsonb(u)->>'last_sign_in_at','status',case
      when (to_jsonb(u)->>'banned_until')::timestamptz>now() then 'banned'
      when to_jsonb(u) ? 'email_confirmed_at' and to_jsonb(u)->>'email_confirmed_at' is null then 'unconfirmed' else 'active' end)
  from auth.users u left join public.profiles p on p.id=u.id where u.id=p_user;
$$;

create function public.admin_list_users(p_actor uuid,p_page integer,p_search text,p_start date,p_end date,p_status text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  perform public.admin_assert(p_actor);
  with candidates as materialized (
    select u.id, public.admin_account_info(u.id) as account
      from auth.users u left join public.profiles p on p.id=u.id
      where strpos(lower(coalesce(to_jsonb(u)->>'email','')||' '||coalesce(p.nickname,'')),lower(coalesce(p_search,'')))>0
  ), filtered as materialized (
    select * from candidates where (coalesce(p_status,'')='' or account->>'status'=p_status)
      and (p_start is null or ((account->>'created_at')::timestamptz at time zone 'Asia/Shanghai')::date>=p_start)
      and (p_end is null or ((account->>'created_at')::timestamptz at time zone 'Asia/Shanghai')::date<=p_end)
  ), paged as (select * from filtered order by (account->>'created_at')::timestamptz desc nulls last,id
    limit 20 offset ((greatest(1,least(p_page,100000))-1)::bigint*20))
  select jsonb_build_object('total',(select count(*) from filtered), 'rows',
    coalesce((select jsonb_agg(account||public.admin_metrics(id) order by (account->>'created_at')::timestamptz desc nulls last,id) from paged),'[]')) into result;
  return result;
end;
$$;

create function public.admin_snapshot(p_actor uuid,p_user uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare files jsonb; tables jsonb; clean jsonb;
begin
  perform public.admin_assert(p_actor);
  if not exists(select 1 from auth.users where id=p_user) then return null; end if;
  files := public.web_backup_payload(p_user)->'tables';
  select jsonb_object_agg(key, data) into tables from (
    select key,(select coalesce(jsonb_agg(item - array['role','user_id'] order by item->>'id'),'[]')
      from jsonb_array_elements(value) item) as data from jsonb_each(files)
    union all select 'contacts',coalesce((select jsonb_agg(c.payload||jsonb_build_object('id',c.uuid) order by c.uuid)
      from public.archive_sync_records c where c.user_id=p_user and c.entity='contacts' and c.deleted_at is null),'[]')
  ) parts;
  clean := jsonb_build_object('tables',tables,'record_count',(select count(*) from public.admin_records(p_user)));
  return clean||jsonb_build_object('fingerprint',md5(tables::text));
end;
$$;

create function public.admin_user_detail(p_actor uuid,p_user uuid,p_ip text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare account jsonb; stats jsonb; package public.admin_exports;
begin
  perform public.admin_assert(p_actor);
  account := public.admin_account_info(p_user);
  if account is null then return null; end if;
  stats := public.admin_metrics(p_user,true);
  select * into package from public.admin_exports e where e.target_user_id=p_user and e.expires_at>now()
    and exists(select 1 from storage.objects o where o.bucket_id='admin_exports' and o.name=e.path)
    order by e.created_at desc limit 1;
  insert into public.admin_audit_logs(actor_id,target_user_id,action,record_count,photo_count,ip)
    values(p_actor,p_user,'view_detail',(stats->>'total')::bigint,(stats->>'photos')::bigint,p_ip);
  return account||stats||jsonb_build_object('cutoff',public.admin_cutoff(),
    'purge_ready',coalesce(package.fingerprint=public.admin_snapshot(p_actor,p_user)->>'fingerprint',false),
    'package',case when package.id is null then null else to_jsonb(package)-array['actor_id','target_user_id','path','fingerprint'] end);
end;
$$;

create function public.admin_register_export(p_actor uuid,p_user uuid,p_id uuid,p_fingerprint text,p_bytes bigint,
  p_records bigint,p_photos bigint,p_ip text) returns public.admin_exports language plpgsql security definer set search_path='' as $$
declare e public.admin_exports;
begin
  perform public.admin_assert(p_actor);
  insert into public.admin_exports(id,actor_id,target_user_id,path,fingerprint,bytes,record_count,photo_count,expires_at)
    values(p_id,p_actor,p_user,p_user::text||'/'||p_id::text||'.zip',p_fingerprint,p_bytes,p_records,p_photos,now()+interval '7 days')
    returning * into e;
  insert into public.admin_asset_jobs(bucket_id,path,target_user_id,bytes,available_at)
    values('admin_exports',e.path,p_user,p_bytes,e.expires_at)
    on conflict(bucket_id,path) do update set available_at=excluded.available_at;
  insert into public.admin_audit_logs(actor_id,target_user_id,action,record_count,photo_count,after_data,ip)
    values(p_actor,p_user,'export_package',p_records,p_photos,jsonb_build_object('package_id',p_id,'bytes',p_bytes),p_ip);
  return e;
end;
$$;

create function public.admin_notice(p_actor uuid,p_user uuid,p_export uuid,p_url text,p_ip text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare package public.admin_exports; cleared boolean; body text; message_id uuid;
begin
  perform public.admin_assert(p_actor);
  perform pg_advisory_xact_lock(hashtextextended(p_user::text,0));
  select * into package from public.admin_exports e where e.target_user_id=p_user and e.id=p_export and e.expires_at>now()
    and exists(select 1 from storage.objects o where o.bucket_id='admin_exports' and o.name=e.path);
  if not found then return jsonb_build_object('error','export_required'); end if;
  if exists(select 1 from public.user_messages where user_id=p_user and type='storage_notice' and created_at>now()-interval '24 hours') then
    return jsonb_build_object('error','notice_recent');
  end if;
  cleared := exists(select 1 from public.admin_audit_logs where target_user_id=p_user and action='purge_old'
    and after_data->>'package_id'=p_export::text and record_count>0);
  body := '你好，云版本目前使用免费额度，存储空间有限。'||case when cleared then
    '我们已为你清理最近 7 天之外的历史记录，最近 7 天的数据仍保留在云端。' else '你的云端记录已为你打包。' end||
    ' 数据包可在下方下载。想长期留存，建议到我的 GitHub 仓库下载本地版，把数据包导入本地端即可继续使用。';
  insert into public.user_messages(user_id,type,title,body,data) values(p_user,'storage_notice','星序集 · 存储空间提醒',body,
    jsonb_build_object('download_url',p_url,'exported_at',package.created_at,'expires_at',package.expires_at,
      'record_count',package.record_count,'bytes',package.bytes,'github_url','https://github.com/luixingll/xingxuji')) returning id into message_id;
  insert into public.admin_audit_logs(actor_id,target_user_id,action,after_data,ip)
    values(p_actor,p_user,'send_notice',jsonb_build_object('message_id',message_id,'package_id',p_export),p_ip);
  return jsonb_build_object('id',message_id);
end;
$$;

create function public.admin_remove(p_actor uuid,p_user uuid,p_mode text,p_export uuid,p_ip text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare package public.admin_exports; before_stats jsonb; after_stats jsonb;
  cutoff date := public.admin_cutoff(); targets jsonb; file_count bigint; file_bytes bigint; removed bigint;
begin
  perform public.admin_assert(p_actor);
  if (p_user=p_actor and p_mode='delete_account') or p_mode not in ('purge_old','delete_account') then
    return jsonb_build_object('error','forbidden');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user::text,0));
  if not exists(select 1 from auth.users where id=p_user) then return jsonb_build_object('error','missing'); end if;
  select * into package from public.admin_exports e where e.id=p_export and e.target_user_id=p_user and e.expires_at>now()
    and exists(select 1 from storage.objects o where o.bucket_id='admin_exports' and o.name=e.path);
  if not found then return jsonb_build_object('error','export_required'); end if;
  if package.fingerprint is distinct from public.admin_snapshot(p_actor,p_user)->>'fingerprint' then
    return jsonb_build_object('error','export_stale');
  end if;
  before_stats := public.admin_metrics(p_user,true);
  select coalesce(jsonb_agg(to_jsonb(r)),'[]') into targets from public.admin_records(p_user) r where r.purgeable and r.day<cutoff;
  with historical_refs as (
    select distinct i->>'path' as path from jsonb_array_elements(targets) r
    cross join lateral jsonb_array_elements(case when jsonb_typeof(r->'images')='array' then r->'images' else '[]' end) i
    where i->>'path' is not null
  ), keep as (
    select distinct split_part(i->>'path','/',3) as name from public.admin_records(p_user) r
    cross join lateral jsonb_array_elements(case when jsonb_typeof(r.images)='array' then r.images else '[]' end) i
    where (not r.purgeable or r.day>=cutoff) and i->>'path' is not null
  ), selected as (
    select a.* from public.admin_assets(p_user) a where p_mode='delete_account' or a.bucket_id in
      ('archive-thumbnails','record-thumbnails','movie-images','travel-images','social-images','diary-images','wishlist-images')
    and (exists(select 1 from historical_refs h where h.path=a.path)
      or a.bucket_id='archive-thumbnails' and exists(select 1 from historical_refs h
        where split_part(h.path,'/',3)=a.asset_key||'.webp')
        and not exists(select 1 from keep k where k.name=a.asset_key||'.webp'))
  ), enqueued as (
    insert into public.admin_asset_jobs(bucket_id,path,target_user_id,bytes)
      select bucket_id,path,p_user,bytes from selected on conflict(bucket_id,path) do update set available_at=now()
      returning bytes,bucket_id
  ) select count(*) filter(where bucket_id<>'backups'),coalesce(sum(bytes),0) into file_count,file_bytes from enqueued;

  if p_mode='delete_account' then
    -- Deprecated UUID ownership can still have an Auth FK. Keep the operational
    -- owner_id and physical object intact for the Storage API cleanup worker.
    if exists(select 1 from pg_attribute where attrelid='storage.objects'::regclass and attname='owner' and not attisdropped) then
      execute 'update storage.objects set owner=null where owner=$1' using p_user;
    end if;
    delete from auth.users where id=p_user;
    after_stats := jsonb_build_object('total',0,'photos',0,'bytes',0);
  else
    delete from public.entries where user_id=p_user and id in (select (r->>'id')::uuid from jsonb_array_elements(targets) r
      where r->>'module' in ('focus','book','exercise','movie','trip','checkin'));
    delete from public.tasks where user_id=p_user and id in (select (r->>'id')::uuid from jsonb_array_elements(targets) r where r->>'module'='task');
    delete from public.social_record where user_id=p_user and id in (select (r->>'id')::uuid from jsonb_array_elements(targets) r where r->>'module'='social');
    delete from public.diary_entry where user_id=p_user and id in (select (r->>'id')::uuid from jsonb_array_elements(targets) r where r->>'module'='diary');
    delete from public.wishlist_logs where user_id=p_user and id in (select (r->>'id')::uuid from jsonb_array_elements(targets) r where r->>'module'='wish_log');
    after_stats := public.admin_metrics(p_user,true);
  end if;
  removed := (before_stats->>'total')::bigint-(after_stats->>'total')::bigint;
  insert into public.admin_audit_logs(actor_id,target_user_id,action,target_date_to,record_count,photo_count,before_data,after_data,ip)
    values(p_actor,p_user,p_mode,case when p_mode='purge_old' then cutoff-1 else null end,removed,file_count,before_stats,
      after_stats||jsonb_build_object('package_id',p_export,'queued_bytes',file_bytes),p_ip);
  return jsonb_build_object('removed',removed,'photo_count',file_count,'bytes',file_bytes);
end;
$$;

revoke all on function public.admin_assert(uuid),public.admin_cutoff(timestamptz),public.admin_records(uuid),public.admin_assets(uuid),
  public.admin_metrics(uuid,boolean),public.admin_account_info(uuid),public.admin_list_users(uuid,integer,text,date,date,text),
  public.admin_snapshot(uuid,uuid),public.admin_user_detail(uuid,uuid,text),
  public.admin_register_export(uuid,uuid,uuid,text,bigint,bigint,bigint,text),public.admin_notice(uuid,uuid,uuid,text,text),
  public.admin_remove(uuid,uuid,text,uuid,text) from public,anon,authenticated;
grant execute on function public.admin_assert(uuid),public.admin_list_users(uuid,integer,text,date,date,text),
  public.admin_snapshot(uuid,uuid),public.admin_user_detail(uuid,uuid,text),
  public.admin_register_export(uuid,uuid,uuid,text,bigint,bigint,bigint,text),public.admin_notice(uuid,uuid,uuid,text,text),
  public.admin_remove(uuid,uuid,text,uuid,text) to service_role;

create or replace function public.web_backup_payload(p_owner uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('schema_version',1,'tables',jsonb_build_object(
    'profiles',coalesce((select jsonb_agg(to_jsonb(p)-'role') from public.profiles p where p.id=p_owner),'[]'),
    'entries',coalesce((select jsonb_agg(to_jsonb(e)-array['search_text','parent_kind','duration','duration_min','created_record_date'])
      from public.entries e where e.user_id=p_owner),'[]'),
    'tasks',coalesce((select jsonb_agg(to_jsonb(t)-array['is_completed']) from public.tasks t where t.user_id=p_owner),'[]'),
    'social_record',coalesce((select jsonb_agg(to_jsonb(s)) from public.social_record s where s.user_id=p_owner),'[]'),
    'diary_entry',coalesce((select jsonb_agg(to_jsonb(d)) from public.diary_entry d where d.user_id=p_owner),'[]'),
    'wishlist',coalesce((select jsonb_agg(to_jsonb(w)) from public.wishlist w where w.user_id=p_owner),'[]'),
    'wishlist_logs',coalesce((select jsonb_agg(to_jsonb(l)) from public.wishlist_logs l where l.user_id=p_owner),'[]')
  ))
$$;

create or replace function public.merge_web_backup(p_owner uuid,p_payload jsonb) returns integer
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

commit;
