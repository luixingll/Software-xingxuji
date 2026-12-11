update public.lookup_ledger
set cached_until = coalesce(completed_at,attempted_at) + interval '7 days'
where source = 'jisu'
  and lookup_key like 'title:%'
  and status = 'free'
  and cached_until > now()
  and case when jsonb_typeof(result) = 'array' then jsonb_array_length(result) > 0 else false end;
