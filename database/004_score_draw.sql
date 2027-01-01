-- 004: score-draw bonus (3 win, 2 scoring draw, 1 goalless draw)
alter table public.tournament_settings add column if not exists points_score_draw int not null default 2;
-- standings view recreated to read points from tournament_settings:
--   win = points_win, scoring draw = points_score_draw, goalless draw = points_draw
-- (full view definition as run in the Supabase SQL editor on 2027-01-01)
