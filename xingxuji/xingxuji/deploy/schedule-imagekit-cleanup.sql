-- Enable pg_cron and pg_net before running in the Supabase SQL Editor.
-- Vault imagekit_cleanup_url is the deployed function URL.
-- Vault imagekit_cleanup_secret matches the Edge Function IMAGEKIT_CLEANUP_SECRET.
do $$
begin
  if exists (
    select 1 from (values ('imagekit_cleanup_url'),('imagekit_cleanup_secret')) as needed(name)
    where not exists (select 1 from vault.decrypted_secrets s where s.name=needed.name and length(s.decrypted_secret)>0)
  ) then
    raise exception 'Configure the ImageKit cleanup URL and secret in Vault first.';
  end if;
end;
$$;

select cron.schedule('xingxuji-imagekit-cleanup','*/5 * * * *',$job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name='imagekit_cleanup_url'),
    headers := jsonb_build_object('Content-Type','application/json','x-imagekit-cron',
      (select decrypted_secret from vault.decrypted_secrets where name='imagekit_cleanup_secret')),
    body := '{"action":"cleanup"}'::jsonb,
    timeout_milliseconds := 90000
  );
$job$);
