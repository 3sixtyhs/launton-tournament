-- 008: score entry, league confirmation and shoot-out order for level teams
alter table public.age_groups add column if not exists tables_confirmed_at timestamptz;
alter table public.teams add column if not exists manual_rank int;       -- order decided by a shoot-out between level teams (1 = highest)
alter table public.teams add column if not exists final_position int;    -- position in the group once the tables are confirmed
create unique index if not exists matches_match_code_key on public.matches (match_code) where match_code is not null;
