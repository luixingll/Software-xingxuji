-- Permit deleting default categories and initialize each module only once.
create or replace function public.protect_category() returns trigger language plpgsql set search_path='' as $$
begin
  if tg_op='DELETE' then return old; end if;
  if (new.id,new.module,new.user_id,new.is_system) is distinct from (old.id,old.module,old.user_id,old.is_system) then
    raise exception '分类标识不可更改';
  end if;
  return new;
end;
$$;

create table public.category_defaults (
  user_id uuid not null references auth.users(id) on delete cascade,
  module text not null check(module in ('book','movie','exercise','trip','social','essay','wish','diary','contact')),
  primary key(user_id,module)
);
alter table public.category_defaults enable row level security;
grant select,insert on public.category_defaults to authenticated;
create policy category_defaults_owner_read on public.category_defaults for select to authenticated
  using(user_id=(select auth.uid()));
create policy category_defaults_owner_insert on public.category_defaults for insert to authenticated
  with check(user_id=(select auth.uid()));

create function public.initialize_category_defaults(p_module text) returns void
language plpgsql security invoker set search_path='' as $$
declare
  owner_id uuid := auth.uid();
begin
  insert into public.category_defaults(user_id,module) values(owner_id,p_module) on conflict do nothing;
  if not found then return; end if;
  insert into public.categories(user_id,id,module,name,name_key,sort,is_system,created_at)
  select owner_id,d.module||':'||lower(n.name),d.module,n.name,lower(n.name),n.position-1,1,
    (extract(epoch from now())*1000)::bigint
  from (values
    ('book',array['文学','科幻','社科','历史','技术','其他']),
    ('movie',array['剧情','科幻','喜剧','动画','纪录片']),
    ('exercise',array['训练','比赛','休闲']),
    ('trip',array['城市','自然','人文','美食','自驾']),
    ('social',array['聚餐','喝茶','出游','通话']),
    ('essay',array['随想','复盘','计划','摘录']),
    ('wish',array['想做','想去','想拥有']),
    ('diary',array['日常','心情','复盘','摘录']),
    ('contact',array['家人','朋友','同学','同事','其他'])
  ) d(module,names) cross join lateral unnest(d.names) with ordinality n(name,position)
  where d.module=p_module
  on conflict do nothing;
end;
$$;
revoke all on function public.initialize_category_defaults(text) from public,anon;
grant execute on function public.initialize_category_defaults(text) to authenticated;

-- Preserve existing films when consolidating the viewing statuses.
create or replace function public.normalize_wanxiang_entry() returns trigger language plpgsql set search_path='' as $$
begin
  new.status := case new.kind
    when 'book' then case when new.status='paused' then 'onhold' when new.status in ('finished','onhold') then new.status else 'reading' end
    when 'movie' then case when new.status in ('wishlist','watching') then 'wishlist' else 'watched' end
    when 'trip' then case when new.status='planned' then 'planned' else 'visited' end
    else new.status end;
  return new;
end;
$$;
update public.entries set status='wishlist' where kind='movie' and status='watching';
alter table public.entries drop constraint entries_wanxiang_status_valid;
alter table public.entries add constraint entries_wanxiang_status_valid check (
  case kind
    when 'book' then status is not null and status in ('reading','finished','onhold')
    when 'movie' then status is not null and status in ('watched','wishlist')
    when 'trip' then status is not null and status in ('visited','planned')
    else true end);

create function public.wanxiang_filtered_overview(p_kind text,p_from date,p_to date,p_monthly boolean,p_archived boolean, p_status text, p_category_id text)
returns jsonb language sql stable security invoker set search_path='' as $$
  with rows as (
    select e.status,e.record_date,e.duration_sec,e.calories,
      case when e.payload->>'distance' ~ '^[0-9]+([.][0-9]+)?$' then (e.payload->>'distance')::numeric end as distance
    from public.entries e where e.user_id=(select auth.uid()) and e.kind=p_kind and e.is_archived=p_archived
      and (p_status is null or e.status=p_status) and (p_category_id is null or e.category_id=p_category_id)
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
revoke all on function public.wanxiang_filtered_overview(text,date,date,boolean,boolean,text,text) from public,anon;
grant execute on function public.wanxiang_filtered_overview(text,date,date,boolean,boolean,text,text) to authenticated;
