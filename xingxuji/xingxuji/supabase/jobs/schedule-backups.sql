-- Deploy the Edge Function and set WEB_BACKUP_ORIGIN and WEB_BACKUP_CRON_SECRET first.
-- Vault entries: xingxuji_project_url and xingxuji_backup_cron_secret.
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule('xingxuji-web-backups','0 19 * * *',$job$
  with params as (select (now() at time zone 'Asia/Shanghai')::date day,
    (select decrypted_secret from vault.decrypted_secrets where name='xingxuji_project_url') as url,
    (select decrypted_secret from vault.decrypted_secrets where name='xingxuji_backup_cron_secret') as secret),
  jobs as (
    insert into public.web_backup_jobs(user_id,day) select u.id,p.day
    from auth.users u cross join params p where u.email_confirmed_at is not null
    on conflict do nothing returning user_id,day
  )
  select net.http_post(url:=rtrim(p.url,'/')||'/functions/v1/web-backups',
    headers:=jsonb_build_object('Content-Type','application/json','X-Archive-Cron',p.secret),
    body:=jsonb_build_object('action','daily','owner',j.user_id,'day',j.day),
    timeout_milliseconds:=120000)
  from jobs j cross join params p where p.url is not null and p.secret is not null;
$job$);

select cron.schedule('xingxuji-web-backup-notices','30 19 * * *',$job$
  with missed as (
    update public.web_backup_jobs set state='failed'
    where day=(now() at time zone 'Asia/Shanghai')::date and state='pending'
    returning user_id,day
  )
  insert into public.web_backup_notices(user_id,day)
    select user_id,day from missed on conflict do nothing;
  delete from public.web_backup_jobs where day<(now() at time zone 'Asia/Shanghai')::date-30;
  delete from public.web_backup_notices where day<(now() at time zone 'Asia/Shanghai')::date-30;
$job$);
