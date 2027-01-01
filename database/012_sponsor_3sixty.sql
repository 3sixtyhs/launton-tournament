-- 012: 3Sixty Health and Safety as a tournament (general) sponsor for 2027
insert into public.sponsors (kind, name, website, logo_url, status, tournament_id, sort_order)
select 'general', '3Sixty Health and Safety', 'https://www.3sixtyhealthandsafety.com', 'sponsors/3sixty-health-and-safety.png', 'approved', t.id, 0
from public.tournaments t
where t.year = 2027
  and not exists (select 1 from public.sponsors s where s.tournament_id = t.id and s.name = '3Sixty Health and Safety');
select kind, name, status, pitch_id, age_group_id from public.sponsors
where tournament_id = (select id from public.tournaments where year = 2027) and name is not null order by id;
