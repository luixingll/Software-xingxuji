create table public.book_meta (
  isbn text primary key check (isbn ~ '^97[89][0-9]{10}$'),
  title text not null, subtitle text, author text, translator text, publisher text,
  published_date text, pages integer, binding text, summary text, cover_source text,
  source text not null, origin text not null, hit_count bigint not null default 0,
  completeness integer not null default 0, payload jsonb not null default '{}',
  aliases text[] not null default '{}', expires_at timestamptz not null
);
create table public.screen_meta (
  ext_id text primary key check (ext_id ~ '^screen:(tmdb(?:-tv)?|bgm|manual):[a-z0-9-]+$'),
  title text not null, original_title text, year integer, director text,
  "cast" text[] not null default '{}', genres text[] not null default '{}',
  countries text[] not null default '{}', runtime integer, seasons integer, episodes integer,
  summary text, poster_source text, source text not null, origin text not null,
  hit_count bigint not null default 0, completeness integer not null default 0,
  payload jsonb not null default '{}', aliases text[] not null default '{}', expires_at timestamptz not null
);
create table public.lookup_ledger (
  id uuid primary key default gen_random_uuid(), source text not null,
  lookup_key text not null, provider_ref text,
  billed_units integer check (billed_units between 0 and 100),
  status text not null default 'pending' check (status in ('pending','charged','free','unknown','quota')),
  estimated_cost_cny numeric(12,4) not null default 0,
  attempted_at timestamptz not null default clock_timestamp(), completed_at timestamptz
);
create index lookup_ledger_key on public.lookup_ledger(source,lookup_key,attempted_at desc);
create index lookup_ledger_month on public.lookup_ledger(source,attempted_at);
create index book_meta_aliases on public.book_meta using gin(aliases);
create index screen_meta_aliases on public.screen_meta using gin(aliases);
alter table public.book_meta enable row level security;
alter table public.screen_meta enable row level security;
alter table public.lookup_ledger enable row level security;
revoke all on public.book_meta,public.screen_meta,public.lookup_ledger from anon,authenticated;
grant select,insert,update,delete on public.book_meta,public.screen_meta,public.lookup_ledger to service_role;

-- Reserve before contacting the billable provider. The lock covers all regions and
-- callers, and the ledger keeps ambiguous timeouts until reconciliation.
create function public.reserve_book_lookup(p_isbn text,p_monthly_limit integer,p_unit_cost numeric)
returns jsonb language plpgsql set search_path='' as $$
declare
  call_id uuid;
  previous public.lookup_ledger;
  month_start timestamptz := date_trunc('month',now() at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai';
begin
  if p_isbn !~ '^97[89][0-9]{10}$' then raise exception 'Invalid ISBN'; end if;
  perform pg_advisory_xact_lock(hashtext('media-showapi-monthly'));
  select * into previous from public.lookup_ledger
    where source='showapi' and lookup_key=p_isbn order by attempted_at desc limit 1;
  if found and previous.attempted_at > now()-interval '24 hours' then
    return jsonb_build_object('status',case when previous.status='pending' then 'busy' when previous.status='quota' then 'quota' else 'recent' end);
  end if;
  if (select coalesce(sum(coalesce(billed_units,1)),0) from public.lookup_ledger where source='showapi' and attempted_at>=month_start
    and status in ('pending','charged','unknown')) >= greatest(0,p_monthly_limit) then
    return jsonb_build_object('status','quota');
  end if;
  insert into public.lookup_ledger(source,lookup_key,estimated_cost_cny) values('showapi',p_isbn,p_unit_cost) returning id into call_id;
  return jsonb_build_object('status','reserved','id',call_id);
end;
$$;
revoke all on function public.reserve_book_lookup(text,integer,numeric) from public,anon,authenticated;
grant execute on function public.reserve_book_lookup(text,integer,numeric) to service_role;

create function public.media_lookup_report(p_month date)
returns table(source text, charged bigint, billed_units bigint, unconfirmed bigint, estimated_cny numeric)
language sql stable set search_path='' as $$
  select l.source, count(*) filter(where l.status='charged'), coalesce(sum(l.billed_units),0),
    count(*) filter(where l.status in ('pending','unknown')),
    coalesce(sum(l.estimated_cost_cny) filter(where l.status in ('pending','unknown','charged')),0)
  from public.lookup_ledger l
  where l.attempted_at >= (p_month::timestamp at time zone 'Asia/Shanghai')
    and l.attempted_at < ((p_month + interval '1 month') at time zone 'Asia/Shanghai')
  group by l.source;
$$;
revoke all on function public.media_lookup_report(date) from public,anon,authenticated;
grant execute on function public.media_lookup_report(date) to service_role;
