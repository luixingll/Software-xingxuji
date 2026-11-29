-- Deploy notify-dispatch and add xingxuji_notify_cron_secret and xingxuji_project_url to Vault first.
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule('wechat-notify','* * * * *',$job$
  with settings as (select
    (select decrypted_secret from vault.decrypted_secrets where name='xingxuji_project_url') as url,
    (select decrypted_secret from vault.decrypted_secrets where name='xingxuji_notify_cron_secret') as secret)
  select net.http_post(url:=rtrim(url,'/')||'/functions/v1/notify-dispatch',
    headers:=jsonb_build_object('Content-Type','application/json','X-Notify-Cron',secret),
    body:='{}'::jsonb,timeout_milliseconds:=120000)
  from settings where url is not null and secret is not null;
$job$);
