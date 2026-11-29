begin;

-- A daily summary has its own receipt. Its items can still get their timed reminders.
create or replace function public.notify_claim(p_owner uuid,p_hash text,p_mode text,p_items jsonb,p_retry uuid default null) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  now_at timestamptz := clock_timestamp();
  day_at date := (now_at at time zone 'Asia/Shanghai')::date;
  day_start timestamptz := day_at::timestamp at time zone 'Asia/Shanghai';
  settings public.notify_settings;
  delivery uuid;
  fresh jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended('notify-owner:'||p_owner::text,0));
  perform pg_advisory_xact_lock(hashtextextended('notify-robot:'||p_hash,0));
  select * into settings from public.notify_settings where user_id=p_owner for update;
  if settings.key_hash is distinct from p_hash or (p_mode<>'test' and not (settings.enabled and settings.wechat_enabled)) then
    return jsonb_build_object('state','disabled');
  end if;
  if exists(select 1 from public.notify_deliveries where user_id=p_owner and state='sending' and created_at>now_at-interval '2 minutes') then
    return jsonb_build_object('state','busy');
  end if;
  if exists(select 1 from public.notify_deliveries where key_hash=p_hash and retry_at>now_at) or
      (select count(*) from public.notify_deliveries where key_hash=p_hash and created_at>now_at-interval '1 minute')>=3 then
    return jsonb_build_object('state','rate');
  end if;
  if p_mode='test' then
    if exists(select 1 from public.notify_deliveries where user_id=p_owner and mode='test' and created_at>now_at-interval '1 minute')
      or (select count(*) from public.notify_deliveries where user_id=p_owner and mode='test' and created_at>=day_start)>=10 then
      return jsonb_build_object('state','test_limit');
    end if;
  end if;
  select coalesce(jsonb_agg(i.value order by i.n),'[]') into fresh
  from jsonb_array_elements(p_items) with ordinality i(value,n)
  where (p_mode='digest' and i.n>1) or not exists(select 1 from public.notify_logs l where l.user_id=p_owner and l.notify_type=i.value->>'type'
    and l.ref_id=i.value->>'id' and l.send_date=(i.value->>'day')::date
    and not ((l.status='skipped' and coalesce(l.retry_at<=now_at,false))
      or (p_retry is not null and l.status='failed' and l.retryable and l.delivery_id=p_retry)));
  if fresh='[]'::jsonb then return jsonb_build_object('state','duplicate'); end if;
  if p_mode='digest' and ((fresh->0->>'type')<>'digest' or jsonb_array_length(fresh)<2) then
    return jsonb_build_object('state','duplicate');
  end if;
  insert into public.notify_deliveries(user_id,key_hash,mode,items,created_at) values(p_owner,p_hash,p_mode,fresh,now_at) returning id into delivery;
  insert into public.notify_logs(user_id,delivery_id,notify_type,ref_id,title,plan_time,send_date,status,error_msg,deferred_reason,created_at)
    select p_owner,delivery,i->>'type',i->>'id',left(i->>'title',300),to_timestamp((i->>'at')::double precision / 1000),
      (i->>'day')::date,'skipped','发送处理中',nullif(i->>'reason',''),now_at from jsonb_array_elements(fresh) i
    where p_mode<>'digest' or i->>'type'='digest'
    on conflict(user_id,notify_type,ref_id,send_date) do update set delivery_id=excluded.delivery_id,status='skipped',
      errcode=null,error_msg='发送处理中',retry_at=null,retryable=false,created_at=now_at;
  return jsonb_build_object('state','claimed','id',delivery,'items',fresh);
end;
$$;

commit;
