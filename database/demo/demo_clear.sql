-- Removes all demo data (teams, fixtures, scores and demo clubs)
delete from public.matches where id > 0;
delete from public.teams where club_id in (select id from public.clubs where demo);
delete from public.clubs where demo;
update public.age_groups set tables_confirmed_at = null where id > 0;
select (select count(*) from public.teams) as teams, (select count(*) from public.clubs) as clubs, (select count(*) from public.matches) as matches;
