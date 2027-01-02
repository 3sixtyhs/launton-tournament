-- 024: the database's own scheduler. Releases unpaid reservations every 5 minutes and deletes players' details after the tournament.
create extension if not exists pg_cron;
select cron.unschedule(jobid) from cron.job where jobname in ('lyfc-release-holds', 'lyfc-purge-players');
select cron.schedule('lyfc-release-holds', '*/5 * * * *', $$select public.release_unpaid_holds(), public.release_sponsor_holds()$$);
select cron.schedule('lyfc-purge-players', '15 3 * * *', $$select public.purge_old_player_details()$$);
select jobname, schedule, active from cron.job order by jobname;
