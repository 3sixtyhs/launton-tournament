-- 026: every 5 minutes, ask the website's email function to work through the waiting list (offers, lapses and their emails).
-- The key below is the site's public key, the same one every visitor's browser uses.
create extension if not exists pg_net;
select cron.unschedule(jobid) from cron.job where jobname = 'lyfc-waiting-list';
select cron.schedule('lyfc-waiting-list', '*/5 * * * *', $$select net.http_post(
  url := 'https://eahoomuipwcafqbydqzv.supabase.co/functions/v1/emails',
  headers := '{"Content-Type":"application/json","apikey":"sb_publishable_8EwWM8k2gK6b45jaH4D-2A_rSRe9HpH"}'::jsonb,
  body := '{"action":"waiting_list"}'::jsonb)$$);
select jobname, schedule, active from cron.job order by jobname;
