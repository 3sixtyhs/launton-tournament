-- 002: six-a-side everywhere, match timings
update public.age_groups set pitch_format = '6-a-side';
update public.pitches set pitch_format = '6-a-side';

create table public.tournament_settings (
  id                    boolean primary key default true check (id),
  name                  text not null default 'Launton Youth FC Tournament 2027',
  venue                 text not null default 'Launton Sports & Social, Bicester Road, Launton, Bicester',
  group_match_mins      int  not null default 10,
  knockout_match_mins   int  not null default 12,
  gap_mins              int  not null default 2,
  gap_before_semis_mins int  not null default 10,
  gap_before_finals_mins int not null default 10,
  am_start              time not null default '09:00',
  pm_start              time not null default '14:00',
  points_win            int  not null default 3,
  points_draw           int  not null default 1
);
insert into public.tournament_settings default values;
alter table public.tournament_settings enable row level security;
create policy "public read" on public.tournament_settings for select to anon, authenticated using (true);
create policy "admins manage" on public.tournament_settings for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select on public.tournament_settings to anon;
grant select, insert, update, delete on public.tournament_settings to authenticated;
grant all on public.tournament_settings to service_role;
