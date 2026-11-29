-- Configure the Vault secrets before running this file on the hosted project.
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule('admin-asset-cleanup','*/10 * * * *',$job$
  with cfg as (select
    (select decrypted_secret from vault.decrypted_secrets where name='xingxuji_project_url') as url,
    (select decrypted_secret from vault.decrypted_secrets where name='xingxuji_admin_cleanup_secret') as secret)
  select net.http_post(url:=rtrim(url,'/')||'/functions/v1/admin-cleanup',
    headers:=jsonb_build_object('Content-Type','application/json','X-Admin-Cleanup',secret),
    body:='{}'::jsonb,timeout_milliseconds:=110000)
  from cfg where url is not null and secret is not null;
$job$);
