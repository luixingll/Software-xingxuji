begin;

alter table public.admin_audit_logs drop constraint admin_audit_logs_action_check;
alter table public.admin_audit_logs add constraint admin_audit_logs_action_check
  check(action in ('view_detail','export_package','send_notice','purge_old','purge_all','delete_account','access_denied'));

-- A null cutoff selects all history. Pending tasks scheduled for today or
-- later are still active, while completed and abandoned tasks are history.
create function public.admin_history_targets(p_user uuid,p_cutoff date)
returns table(module text,id uuid,images jsonb)
language sql stable security definer set search_path='' as $$
  select r.module,r.id,r.images from public.admin_records(p_user) r
  where r.purgeable and (
    (p_cutoff is not null and r.day<p_cutoff)
    or (p_cutoff is null and (
      r.module<>'task' or exists(select 1 from public.tasks t where t.user_id=p_user and t.id=r.id
        and (t.status<>'pending' or t.plan_date<(now() at time zone 'Asia/Shanghai')::date))
    ))
  );
$$;
revoke all on function public.admin_history_targets(uuid,date) from public,anon,authenticated;

create or replace function public.admin_metrics(p_user uuid,p_detail boolean default false) returns jsonb
language sql stable security definer set search_path='' as $$
  with records as (select * from public.admin_records(p_user)),
  modules as (select module,count(*) as total,count(*) filter(where day>=public.admin_cutoff() and day<public.admin_cutoff()+7) as recent,
      count(*) filter(where day<public.admin_cutoff()) as older from records group by module)
  select jsonb_build_object('total',(select count(*) from records),
    'recent',(select count(*) from records where day>=public.admin_cutoff() and day<public.admin_cutoff()+7),
    'older',(select count(*) from records where day<public.admin_cutoff()),
    'purgeable',(select count(*) from records where day<public.admin_cutoff() and purgeable),
    'purgeable_all',case when p_detail then (select count(*) from public.admin_history_targets(p_user,null)) else 0 end,
    'photos',(select count(distinct asset_key) from public.admin_assets(p_user) where bucket_id not in ('backups','avatars')),
    'bytes',(select coalesce(sum(bytes),0) from public.admin_assets(p_user)),
    'modules',case when p_detail then (select coalesce(jsonb_agg(to_jsonb(m) order by module),'[]') from modules m) else '[]'::jsonb end);
$$;

create or replace function public.admin_notice(p_actor uuid,p_user uuid,p_export uuid,p_url text,p_ip text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare package public.admin_exports; cleanup_action text; body text; message_id uuid;
begin
  perform public.admin_assert(p_actor);
  perform pg_advisory_xact_lock(hashtextextended(p_user::text,0));
  select * into package from public.admin_exports e where e.target_user_id=p_user and e.id=p_export and e.expires_at>now()
    and exists(select 1 from storage.objects o where o.bucket_id='admin_exports' and o.name=e.path);
  if not found then return jsonb_build_object('error','export_required'); end if;
  if exists(select 1 from public.user_messages where user_id=p_user and type='storage_notice' and created_at>now()-interval '24 hours') then
    return jsonb_build_object('error','notice_recent');
  end if;
  select action into cleanup_action from public.admin_audit_logs
    where target_user_id=p_user and action in ('purge_old','purge_all')
      and after_data->>'package_id'=p_export::text and record_count>0
    order by created_at desc limit 1;
  body := '你好，云版本目前使用免费额度，存储空间有限。'||case cleanup_action
    when 'purge_all' then '我们已为你清理全部云端历史记录，账号与当前项目仍保留。'
    when 'purge_old' then '我们已为你清理最近 7 天之外的历史记录，最近 7 天的数据仍保留在云端。'
    else '你的云端记录已为你打包。' end||
    ' 数据包可在下方下载。想长期留存，建议到我的 GitHub 仓库下载本地版，把数据包导入本地端即可继续使用。';
  insert into public.user_messages(user_id,type,title,body,data) values(p_user,'storage_notice','星序集 · 存储空间提醒',body,
    jsonb_build_object('download_url',p_url,'exported_at',package.created_at,'expires_at',package.expires_at,
      'record_count',package.record_count,'bytes',package.bytes,'github_url','https://github.com/luixingll/xingxuji')) returning id into message_id;
  insert into public.admin_audit_logs(actor_id,target_user_id,action,after_data,ip)
    values(p_actor,p_user,'send_notice',jsonb_build_object('message_id',message_id,'package_id',p_export),p_ip);
  return jsonb_build_object('id',message_id);
end;
$$;

create or replace function public.admin_remove(p_actor uuid,p_user uuid,p_mode text,p_export uuid,p_ip text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare package public.admin_exports; before_stats jsonb; after_stats jsonb;
  cutoff date := public.admin_cutoff(); targets jsonb; file_count bigint; file_bytes bigint; removed bigint;
begin
  perform public.admin_assert(p_actor);
  if (p_user=p_actor and p_mode='delete_account') or p_mode is null or p_mode not in ('purge_old','purge_all','delete_account') then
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
  select coalesce(jsonb_agg(to_jsonb(r)),'[]') into targets
    from public.admin_history_targets(p_user,case when p_mode='purge_old' then cutoff end) r
    where p_mode<>'delete_account';
  with historical_refs as (
    select distinct i->>'path' as path from jsonb_to_recordset(targets) r(images jsonb)
    cross join lateral jsonb_array_elements(case when jsonb_typeof(r.images)='array' then r.images else '[]' end) i
    where i->>'path' is not null
  ), keep as (
    select distinct i->>'path' as path from public.admin_records(p_user) r
    cross join lateral jsonb_array_elements(case when jsonb_typeof(r.images)='array' then r.images else '[]' end) i
    where i->>'path' is not null and not exists(
      select 1 from jsonb_to_recordset(targets) t(module text,id uuid) where t.module=r.module and t.id=r.id
    )
  ), selected as (
    select a.* from public.admin_assets(p_user) a
    where p_mode='delete_account' or (
      a.bucket_id in ('archive-thumbnails','record-thumbnails','movie-images','travel-images','social-images','diary-images','wishlist-images')
      and exists(select 1 from historical_refs h where h.path=a.path
        or (a.bucket_id='archive-thumbnails' and split_part(h.path,'/',3)=a.asset_key||'.webp'))
      and not exists(select 1 from keep k where k.path=a.path
        or (a.bucket_id='archive-thumbnails' and split_part(k.path,'/',3)=a.asset_key||'.webp'))
    )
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

commit;
