-- 013: checking teams in on the day, and walkovers (byes) for teams that do not turn up
alter table public.teams add column if not exists attendance text not null default 'expected';
alter table public.teams add column if not exists checked_in_at timestamptz;
do $$ begin
  alter table public.teams add constraint teams_attendance_check check (attendance in ('expected', 'arrived', 'absent'));
exception when duplicate_object then null; end $$;
alter table public.matches add column if not exists walkover boolean not null default false;
select (select count(*) from public.teams where attendance = 'expected') as teams_expected,
       (select count(*) from public.matches where walkover) as walkovers;
