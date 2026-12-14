create table public.categories (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id text not null, module text not null check(module in ('book','movie','exercise','trip','social','essay','wish','diary','contact')),
  name text not null check(btrim(name)<>''), name_key text not null,
  sort integer not null default 0, is_system integer not null default 0 check(is_system in (0,1)),
  created_at bigint not null, primary key(user_id,id), unique(user_id,module,name_key),
  check (id like module || ':%'), check (name_key=lower(regexp_replace(name,'[[:space:]]+','','g')))
);
create index categories_sort on public.categories(user_id,module,sort);
alter table public.categories enable row level security;
grant select,insert,update,delete on public.categories to authenticated;
create policy categories_owner on public.categories for all to authenticated
  using(user_id=(select auth.uid())) with check(user_id=(select auth.uid()));
create function public.protect_category() returns trigger language plpgsql set search_path='' as $$
begin
  if tg_op='DELETE' then
    if old.is_system=1 and pg_trigger_depth()=1 then raise exception '系统分类不可删除'; end if;
    return old;
  end if;
  if (new.id,new.module,new.user_id,new.is_system) is distinct from (old.id,old.module,old.user_id,old.is_system) then raise exception '分类标识不可更改'; end if;
  return new;
end;
$$;
create trigger categories_protected before delete or update on public.categories for each row execute function public.protect_category();
alter table public.entries add column category_id text;
alter table public.entries add foreign key(user_id,category_id) references public.categories(user_id,id) on delete set null (category_id);
create index entries_category_idx on public.entries(user_id,category_id,is_archived);
alter table public.social_record add column category_id text;
alter table public.social_record add foreign key(user_id,category_id) references public.categories(user_id,id) on delete set null (category_id);
create index social_record_category_idx on public.social_record(user_id,category_id,is_archived);
alter table public.contacts add column category_id text;
alter table public.contacts add foreign key(user_id,category_id) references public.categories(user_id,id) on delete set null (category_id);
create index contacts_category_idx on public.contacts(user_id,category_id,is_archived);
alter table public.diary_entry add column category_id text;
alter table public.diary_entry add foreign key(user_id,category_id) references public.categories(user_id,id) on delete set null (category_id);
create index diary_entry_category_idx on public.diary_entry(user_id,category_id,is_archived);
alter table public.wishlist add column category_id text;
alter table public.wishlist add foreign key(user_id,category_id) references public.categories(user_id,id) on delete set null (category_id);
create index wishlist_category_idx on public.wishlist(user_id,category_id,is_archived);
alter table public.essay_record add column category_id text;
alter table public.essay_record add foreign key(user_id,category_id) references public.categories(user_id,id) on delete set null (category_id);
create index essay_record_category_idx on public.essay_record(user_id,category_id,is_archived);
with raw as (select user_id,id,case type when 'meal' then '聚餐' when 'meet' then '见面' when 'call' then '通话' else coalesce(nullif(trim(custom_type),''),'其他') end original from public.social_record), labels as (select user_id,id,trim(v) name,lower(regexp_replace(trim(v),'[[:space:]]+','','g')) key,i from raw cross join lateral unnest(array[original]) with ordinality s(v,i) where trim(v)<>'') insert into public.categories(user_id,module,id,name,name_key,is_system,sort,created_at)
select user_id,'social','social:'||key,min(name),key,1,100,0 from labels group by user_id,key on conflict do nothing;
with raw as (select user_id,id,case type when 'meal' then '聚餐' when 'meet' then '见面' when 'call' then '通话' else coalesce(nullif(trim(custom_type),''),'其他') end original from public.social_record), labels as (select user_id,id,trim(v) name,lower(regexp_replace(trim(v),'[[:space:]]+','','g')) key,i from raw cross join lateral unnest(array[original]) with ordinality s(v,i) where trim(v)<>''), chosen as (select distinct on(user_id,id) user_id,id,key from labels order by user_id,id,i)
update public.social_record r set category_id='social:'||c.key from chosen c where r.user_id=c.user_id and r.id=c.id;
with raw as (select user_id,id,case relation when 'family' then '家人' when 'friend' then '朋友' when 'classmate' then '同学' when 'colleague' then '同事' when 'teacher' then '师长' else '其他' end original from public.contacts), labels as (select user_id,id,trim(v) name,lower(regexp_replace(trim(v),'[[:space:]]+','','g')) key,i from raw cross join lateral unnest(array[original]) with ordinality s(v,i) where trim(v)<>'') insert into public.categories(user_id,module,id,name,name_key,is_system,sort,created_at)
select user_id,'contact','contact:'||key,min(name),key,1,100,0 from labels group by user_id,key on conflict do nothing;
with raw as (select user_id,id,case relation when 'family' then '家人' when 'friend' then '朋友' when 'classmate' then '同学' when 'colleague' then '同事' when 'teacher' then '师长' else '其他' end original from public.contacts), labels as (select user_id,id,trim(v) name,lower(regexp_replace(trim(v),'[[:space:]]+','','g')) key,i from raw cross join lateral unnest(array[original]) with ordinality s(v,i) where trim(v)<>''), chosen as (select distinct on(user_id,id) user_id,id,key from labels order by user_id,id,i)
update public.contacts r set category_id='contact:'||c.key from chosen c where r.user_id=c.user_id and r.id=c.id;
with raw as (select user_id,id,category original from public.wishlist), labels as (select user_id,id,trim(v) name,lower(regexp_replace(trim(v),'[[:space:]]+','','g')) key,i from raw cross join lateral unnest(array[original]) with ordinality s(v,i) where trim(v)<>'') insert into public.categories(user_id,module,id,name,name_key,is_system,sort,created_at)
select user_id,'wish','wish:'||key,min(name),key,1,100,0 from labels group by user_id,key on conflict do nothing;
with raw as (select user_id,id,category original from public.wishlist), labels as (select user_id,id,trim(v) name,lower(regexp_replace(trim(v),'[[:space:]]+','','g')) key,i from raw cross join lateral unnest(array[original]) with ordinality s(v,i) where trim(v)<>''), chosen as (select distinct on(user_id,id) user_id,id,key from labels order by user_id,id,i)
update public.wishlist r set category_id='wish:'||c.key from chosen c where r.user_id=c.user_id and r.id=c.id;
with raw as (select user_id,id,case when jsonb_typeof(payload->'genres')='array' then (select string_agg(v,',' order by pos) from jsonb_array_elements_text(payload->'genres') with ordinality g(v,pos)) else coalesce(nullif(payload->>'genres',''),nullif(type,'other')) end original from public.entries where kind='movie'), labels as (select user_id,id,trim(v) name,lower(regexp_replace(trim(v),'[[:space:]]+','','g')) key,i from raw cross join lateral regexp_split_to_table(original,'[,，、/]') with ordinality s(v,i) where trim(v)<>'') insert into public.categories(user_id,module,id,name,name_key,is_system,sort,created_at)
select user_id,'movie','movie:'||key,min(name),key,1,100,0 from labels group by user_id,key on conflict do nothing;
with raw as (select user_id,id,case when jsonb_typeof(payload->'genres')='array' then (select string_agg(v,',' order by pos) from jsonb_array_elements_text(payload->'genres') with ordinality g(v,pos)) else coalesce(nullif(payload->>'genres',''),nullif(type,'other')) end original from public.entries where kind='movie'), labels as (select user_id,id,trim(v) name,lower(regexp_replace(trim(v),'[[:space:]]+','','g')) key,i from raw cross join lateral regexp_split_to_table(original,'[,，、/]') with ordinality s(v,i) where trim(v)<>''), chosen as (select distinct on(user_id,id) user_id,id,key from labels order by user_id,id,i)
update public.entries r set category_id='movie:'||c.key from chosen c where r.user_id=c.user_id and r.id=c.id;
create or replace function public.normalize_wanxiang_entry() returns trigger language plpgsql set search_path='' as $$
begin
  new.status := case new.kind
    when 'book' then case when new.status='paused' then 'onhold' when new.status in ('finished','onhold') then new.status else 'reading' end
    when 'movie' then case when new.status in ('wishlist','watching') then new.status else 'watched' end
    when 'trip' then case when new.status='planned' then 'planned' else 'visited' end
    else new.status end;
  return new;
end;
$$;
alter table public.entries drop constraint entries_wanxiang_status_valid;
alter table public.entries add constraint entries_wanxiang_status_valid check (
  case kind
    when 'book' then status is not null and status in ('reading','finished','onhold')
    when 'movie' then status is not null and status in ('watched','wishlist','watching')
    when 'trip' then status is not null and status in ('visited','planned')
    else true end);
create or replace function public.save_directory_contact(p_row jsonb,p_expected timestamptz default null)
returns public.contacts language plpgsql security invoker set search_path='' as $$
declare
  owner_id uuid := auth.uid();
  input public.contacts;
  saved public.contacts;
  event_id uuid;
begin
  if owner_id is null then raise exception 'sign in required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text,0));
  input := jsonb_populate_record(null::public.contacts,p_row);
  select c.birthday_event_id into event_id from public.contacts c where c.user_id=owner_id and c.id=input.id;
  if p_expected is not null and not found then
    raise exception '好友已删除，请重新打开好友录。' using errcode='40001';
  end if;
  if input.birthday_sync and input.birthday is not null then event_id := coalesce(event_id,gen_random_uuid()); end if;
  insert into public.contacts as target(id,user_id,name,nickname,relation,birthday,birthday_calendar,birthday_sync,birthday_event_id,
    category_id,phone,address,images,note,tags,is_archived)
  values(input.id,owner_id,input.name,input.nickname,input.relation,input.birthday,input.birthday_calendar,
    input.birthday_sync,event_id,input.category_id,input.phone,input.address,input.images,input.note,input.tags,input.is_archived)
  on conflict(id) do update set category_id=case when p_row ? 'category_id' then excluded.category_id else target.category_id end,name=excluded.name,nickname=excluded.nickname,relation=excluded.relation,birthday=excluded.birthday,
    birthday_calendar=excluded.birthday_calendar,birthday_sync=excluded.birthday_sync,birthday_event_id=excluded.birthday_event_id,
    phone=excluded.phone,address=excluded.address,images=excluded.images,note=excluded.note,tags=excluded.tags,is_archived=excluded.is_archived
  where target.user_id=owner_id and (p_expected is null or target.updated_at=p_expected)
  returning * into saved;
  if not found then raise exception '好友资料已在别处更新，请重新打开。' using errcode='40001'; end if;
  if saved.birthday_sync and saved.birthday is not null then
    insert into public.entries as event(id,user_id,kind,title,record_date,end_date,mode,type,repeat_type,payload,is_archived)
    values(event_id,owner_id,'countdown',saved.name||'生日',saved.birthday,saved.birthday,'countdown','birthday','yearly',
      jsonb_build_object('calendar_date',saved.birthday_calendar,'contact_id',saved.id),false)
    on conflict(user_id,id) do update set title=excluded.title,record_date=excluded.record_date,end_date=excluded.end_date,
      mode=excluded.mode,type=excluded.type,repeat_type=excluded.repeat_type,is_archived=false,
      payload=event.payload||excluded.payload where event.kind='countdown' and event.payload->>'contact_id'=saved.id::text;
    if not found then raise exception '生日对应的记录标识已被使用。'; end if;
  elsif event_id is not null then
    update public.entries set is_archived=true where user_id=owner_id and id=event_id
      and kind='countdown' and payload->>'contact_id'=saved.id::text and not is_archived;
  end if;
  return saved;
end;
$$;
create or replace function public.directory_contacts_filtered(p_query text default '',p_relation text default null,
  p_archived boolean default false,p_page integer default 1,p_category_id text default null,p_from date default null,p_to date default null)
returns jsonb language sql stable security invoker set search_path='' as $$
  with matches as (
    select c.* from public.contacts c where c.user_id=(select auth.uid()) and c.is_archived=p_archived and (p_category_id is null or c.category_id=p_category_id) and (p_from is null or c.created_at::date>=p_from) and (p_to is null or c.created_at::date<=p_to)
      and (p_relation is null or c.relation=p_relation)
      and strpos(lower(concat_ws(' ',c.name,c.nickname,array_to_string(c.tags,' '))),lower(trim(p_query)))>0
  ), listing as (
    select * from matches order by name,id limit 20 offset (greatest(p_page-1,0)::bigint*20)
  )
  select jsonb_build_object('total',(select count(*) from matches),
    'rows',coalesce((select jsonb_agg(to_jsonb(l)-'user_id' order by l.name,l.id) from listing l),'[]'));
$$;
revoke all on function public.directory_contacts_filtered(text,text,boolean,integer,text,date,date) from public,anon;
grant execute on function public.directory_contacts_filtered(text,text,boolean,integer,text,date,date) to authenticated;
create or replace function public.social_overview_filtered(p_today date, p_type text default null, p_person text default null,
  p_archived boolean default false, p_month_only boolean default false, p_page integer default 1, p_from date default null, p_to date default null,p_category_id text default null)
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
    select * from person_records where (p_type is null or type=p_type) and (p_category_id is null or category_id=p_category_id)
  ), listing as (
    select f.* from filtered f cross join bounds b
    where (not p_month_only or f.record_date >= b.month_start and f.record_date < b.next_month)
      and (p_from is null or f.record_date>=p_from) and (p_to is null or f.record_date<=p_to)
  ), page_rows as (
    select * from listing order by record_date desc, created_at desc, id desc
    limit 20 offset ((greatest(coalesce(p_page, 1), 1)::bigint - 1) * 20)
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
revoke all on function public.social_overview_filtered(date,text,text,boolean,boolean,integer,date,date,text) from public,anon;
grant execute on function public.social_overview_filtered(date,text,text,boolean,boolean,integer,date,date,text) to authenticated;
create or replace function public.diary_overview_filtered(p_today date,p_month date,p_query text default '',p_filter text default 'all',
  p_page integer default 1,p_archive_page integer default null,p_category_id text default null,p_from date default null,p_to date default null)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with params as (
    select (select auth.uid()) owner, lower(left(btrim(coalesce(p_query,'')),100)) term,
      date_trunc('month',p_today::timestamp)::date current_month,
      date_trunc('month',p_month::timestamp)::date viewed_month
  ), matched as (
    select d.id,d.entry_date,d.title,d.mood,d.weather,d.images,d.tags,d.word_count,d.is_archived,d.updated_at,
      case when p.term = '' then 0 else strpos(lower(d.content),p.term) end hit
    from public.diary_entry d cross join params p where d.user_id = p.owner
       and (p_category_id is null or d.category_id=p_category_id) and (p_from is null or d.entry_date>=p_from) and (p_to is null or d.entry_date<=p_to) and (p_filter <> 'photos' or d.images <> '[]')
      and (p_filter <> 'tags' or cardinality(d.tags) > 0)
      and (p.term = '' or strpos(lower(coalesce(d.title,'')),p.term) > 0 or strpos(lower(d.content),p.term) > 0)
  ), selected as (
    (select m.* from matched m where not m.is_archived order by m.entry_date desc
      limit(case when p_page is null then 0 else 20 end) offset ((greatest(coalesce(p_page,1),1)::bigint-1)*20))
    union all
    (select m.* from matched m where m.is_archived order by m.entry_date desc
      limit(case when p_archive_page is null then 0 else 20 end)
      offset ((greatest(coalesce(p_archive_page,1),1)::bigint-1)*20))
  ), cards as (
    select s.is_archived,s.entry_date,
      (to_jsonb(s) - 'hit') || jsonb_build_object('excerpt',
        (case when s.hit > 21 then '…' else '' end)
        || substring(d.content from greatest(s.hit - 20,1) for 58)
        || (case when char_length(d.content) >= greatest(s.hit - 20,1) + 58 then '…' else '' end)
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
revoke all on function public.diary_overview_filtered(date,date,text,text,integer,integer,text,date,date) from public,anon;
grant execute on function public.diary_overview_filtered(date,date,text,text,integer,integer,text,date,date) to authenticated;
create or replace function public.wishlist_overview_filtered(p_today date,p_category text default null,p_pages jsonb default '{}',p_category_id text default null,p_from date default null,p_to date default null,p_archived boolean default null,p_status text default null)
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
    from wishes w where (p_category is null or w.category=p_category) and (p_category_id is null or w.category_id=p_category_id) and (p_from is null or w.created_at::date>=p_from) and (p_to is null or w.created_at::date<=p_to) and (p_archived is null or w.is_archived=p_archived) and (p_status is null or w.status=p_status)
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
    where r.list_position between greatest(coalesce((p_pages->>r.group_key)::bigint,0),0) * 20 - 19
      and greatest(coalesce((p_pages->>r.group_key)::bigint,0),0) * 20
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
revoke all on function public.wishlist_overview_filtered(date,text,jsonb,text,date,date,boolean,text) from public,anon;
grant execute on function public.wishlist_overview_filtered(date,text,jsonb,text,date,date,boolean,text) to authenticated;
