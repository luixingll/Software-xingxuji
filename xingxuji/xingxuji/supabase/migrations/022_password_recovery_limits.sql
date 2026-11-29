begin;

create table public.password_recovery_limits (
  email_key text primary key check (email_key ~ '^[0-9a-f]{64}$'),
  attempts timestamptz[] not null default '{}'
);

alter table public.password_recovery_limits enable row level security;
revoke all on public.password_recovery_limits from public, anon, authenticated;
grant select, insert, update, delete on public.password_recovery_limits to service_role;

create function public.reserve_password_recovery(p_email_key text)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  requested_at timestamptz;
  recent timestamptz[];
  retry_seconds integer;
begin
  insert into public.password_recovery_limits(email_key) values(p_email_key) on conflict do nothing;
  select attempts into recent from public.password_recovery_limits where email_key = p_email_key for update;
  requested_at := clock_timestamp();

  select coalesce(array_agg(attempt order by attempt), '{}') into recent
  from unnest(recent) as attempt
  where attempt > requested_at - interval '1 hour';

  retry_seconds := greatest(0, ceil(extract(epoch from
    (recent[cardinality(recent)] + interval '60 seconds' - requested_at)))::integer);
  if cardinality(recent) >= 3 then
    retry_seconds := greatest(retry_seconds, ceil(extract(epoch from
      (recent[1] + interval '1 hour' - requested_at)))::integer);
  end if;
  if retry_seconds > 0 then return retry_seconds; end if;

  update public.password_recovery_limits
  set attempts = array_append(recent, requested_at) where email_key = p_email_key;
  return 0;
end;
$$;

revoke execute on function public.reserve_password_recovery(text) from public, anon, authenticated;
grant execute on function public.reserve_password_recovery(text) to service_role;
commit;
