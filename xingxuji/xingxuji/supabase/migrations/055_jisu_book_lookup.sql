alter table public.lookup_ledger
  add column result jsonb,
  add column cached_until timestamptz;

create function public.reserve_jisu_book_lookup(p_key text, p_trial_limit integer)
returns jsonb language plpgsql set search_path='' as $$
declare
  previous public.lookup_ledger;
  call_id uuid;
begin
  if length(p_key) > 180 or p_key !~ '^(title:.+|isbn:97[89][0-9]{10})$' then
    raise exception 'Invalid book lookup key';
  end if;
  perform pg_advisory_xact_lock(hashtext('media-jisu-book-trial'));
  select * into previous from public.lookup_ledger
    where source='jisu' and lookup_key=p_key order by attempted_at desc limit 1;
  if found then
    if previous.cached_until > now() and previous.result is not null then
      return jsonb_build_object('status','cached','candidates',previous.result);
    end if;
    if previous.status='pending' and previous.attempted_at > now()-interval '15 seconds' then
      return jsonb_build_object('status','busy');
    end if;
    if previous.status in ('unknown','pending') and previous.attempted_at > now()-interval '1 minute' then
      return jsonb_build_object('status','unavailable');
    end if;
  end if;
  if (select count(*) from public.lookup_ledger where source='jisu') >= greatest(0,p_trial_limit) then
    return jsonb_build_object('status','quota');
  end if;
  insert into public.lookup_ledger(source,lookup_key) values('jisu',p_key) returning id into call_id;
  return jsonb_build_object('status','reserved','id',call_id);
end;
$$;

revoke all on function public.reserve_jisu_book_lookup(text,integer) from public,anon,authenticated;
grant execute on function public.reserve_jisu_book_lookup(text,integer) to service_role;
