-- 009: 8 and 10 minute games for all fixtures; quarter-finals for three-group age groups
update public.tournament_settings set group_match_mins = 8, knockout_match_mins = 10 where id;
alter table public.matches drop constraint if exists matches_stage_check;
alter table public.matches add constraint matches_stage_check check (stage in ('group','cup_qf','plate_qf','cup_sf','cup_final','plate_sf','plate_final'));
