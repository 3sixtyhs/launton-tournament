-- Launton Youth FC tournament: core schema (001)

create table public.age_groups (
  id            bigint generated always as identity primary key,
  name          text not null unique,
  gender        text not null check (gender in ('boys','girls')),
  age           int  not null,
  team_cap      int  not null check (team_cap >= 0),
  group_count   int  not null default 2,
  match_date    date,
  session       text check (session in ('AM','PM')),
  pitch_format  text,
  waiting_list  boolean not null default true,
  entries_open  boolean not null default true,
  sort_order    int not null default 0
);

create table public.fee_tiers (
  id           bigint generated always as identity primary key,
  label        text not null,
  price_pence  int  not null check (price_pence >= 0),
  valid_until  date not null unique
);

create table public.clubs (
  id           bigint generated always as identity primary key,
  name         text not null unique,
  logo_url     text,
  logo_status  text not null default 'none' check (logo_status in ('none','suggested','confirmed')),
  created_at   timestamptz not null default now()
);

create table public.groups (
  id            bigint generated always as identity primary key,
  age_group_id  bigint not null references public.age_groups(id) on delete cascade,
  name          text not null,
  sort_order    int not null default 0,
  unique (age_group_id, name)
);

create table public.teams (
  id            bigint generated always as identity primary key,
  club_id       bigint references public.clubs(id) on delete set null,
  age_group_id  bigint not null references public.age_groups(id),
  group_id      bigint references public.groups(id) on delete set null,
  name          text not null,
  status        text not null default 'pending' check (status in ('pending','confirmed','waiting_list','withdrawn')),
  is_host_team  boolean not null default false,
  created_at    timestamptz not null default now(),
  unique (age_group_id, name)
);
create index teams_age_group_idx on public.teams(age_group_id);
create index teams_group_idx on public.teams(group_id);

-- Contact and payment details: never readable by the public
create table public.team_private (
  team_id               bigint primary key references public.teams(id) on delete cascade,
  manager_name          text,
  email                 text,
  mobile                text,
  eligibility_confirmed boolean not null default false,
  payment_status        text not null default 'unpaid' check (payment_status in ('unpaid','paid','free','refunded')),
  payment_source        text check (payment_source in ('stripe','mollie','manual','free')),
  amount_paid_pence     int,
  stripe_session_id     text,
  stripe_payment_intent text,
  paid_at               timestamptz,
  notes                 text
);

create table public.pitches (
  id          bigint generated always as identity primary key,
  name        text not null unique,
  pitch_format text,
  sort_order  int not null default 0
);

create table public.matches (
  id                bigint generated always as identity primary key,
  age_group_id      bigint not null references public.age_groups(id) on delete cascade,
  stage             text not null default 'group' check (stage in ('group','cup_sf','cup_final','plate_sf','plate_final')),
  group_id          bigint references public.groups(id) on delete cascade,
  match_code        text,
  home_team_id      bigint references public.teams(id) on delete set null,
  away_team_id      bigint references public.teams(id) on delete set null,
  home_placeholder  text,
  away_placeholder  text,
  pitch_id          bigint references public.pitches(id) on delete set null,
  kickoff           timestamptz,
  duration_mins     int not null default 10,
  home_score        int check (home_score >= 0),
  away_score        int check (away_score >= 0),
  home_pens         int check (home_pens >= 0),
  away_pens         int check (away_pens >= 0),
  status            text not null default 'scheduled' check (status in ('scheduled','in_play','final')),
  manually_edited   boolean not null default false,
  updated_at        timestamptz not null default now()
);
create index matches_age_group_idx on public.matches(age_group_id);
create index matches_group_idx on public.matches(group_id);
create index matches_kickoff_idx on public.matches(kickoff);

create table public.info_pages (
  slug        text primary key,
  title       text not null,
  body        text not null default '',
  sort_order  int not null default 0,
  updated_at  timestamptz not null default now()
);

create table public.admins (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  email       text,
  created_at  timestamptz not null default now()
);

create or replace function public.is_admin()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (select 1 from public.admins a where a.user_id = (select auth.uid()));
$$;
revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated, service_role;

-- Live league tables, worked out from final group scores
create view public.standings with (security_invoker = true) as
with res as (
  select m.home_team_id as team_id, m.home_score as gf, m.away_score as ga
    from public.matches m
   where m.stage = 'group' and m.status = 'final' and m.home_score is not null and m.away_score is not null
  union all
  select m.away_team_id, m.away_score, m.home_score
    from public.matches m
   where m.stage = 'group' and m.status = 'final' and m.home_score is not null and m.away_score is not null
)
select t.id as team_id, t.name as team_name, t.club_id, t.age_group_id, t.group_id,
       count(r.team_id)::int                                   as played,
       (count(*) filter (where r.gf > r.ga))::int              as won,
       (count(*) filter (where r.gf = r.ga))::int              as drawn,
       (count(*) filter (where r.gf < r.ga))::int              as lost,
       coalesce(sum(r.gf), 0)::int                             as goals_for,
       coalesce(sum(r.ga), 0)::int                             as goals_against,
       coalesce(sum(r.gf - r.ga), 0)::int                      as goal_difference,
       coalesce(sum(case when r.gf > r.ga then 3 when r.gf = r.ga then 1 else 0 end), 0)::int as points
  from public.teams t
  left join res r on r.team_id = t.id
 where t.group_id is not null and t.status = 'confirmed'
 group by t.id;

-- Row level security
do $$
declare t text;
begin
  foreach t in array array['age_groups','fee_tiers','clubs','groups','teams','team_private','pitches','matches','info_pages','admins'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "admins manage" on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
  foreach t in array array['age_groups','fee_tiers','clubs','groups','teams','pitches','matches','info_pages'] loop
    execute format('create policy "public read" on public.%I for select to anon, authenticated using (true)', t);
    execute format('grant select on public.%I to anon', t);
  end loop;
end $$;
grant select on public.standings to anon, authenticated, service_role;

-- Seed: age groups and caps as set in Tournify (Launton 2027)
insert into public.age_groups (name, gender, age, team_cap, group_count, match_date, session, pitch_format, sort_order) values
  ('Boys U7s',  'boys',  7, 12, 2, '2027-06-13', 'PM', '5v5',   1),
  ('Boys U8s',  'boys',  8, 18, 3, '2027-06-19', 'PM', '5v5',   2),
  ('Boys U9s',  'boys',  9, 18, 3, '2027-06-12', 'PM', '7v7',   3),
  ('Boys U10s', 'boys', 10, 18, 3, '2027-06-19', 'PM', '7v7',   4),
  ('Boys U11s', 'boys', 11, 18, 3, '2027-06-12', 'PM', '9v9',   5),
  ('Boys U12s', 'boys', 12, 18, 3, '2027-06-13', 'AM', '9v9',   6),
  ('Boys U13s', 'boys', 13, 18, 3, '2027-06-13', 'AM', '11v11', 7),
  ('Boys U14s', 'boys', 14, 12, 2, '2027-06-13', 'PM', '11v11', 8),
  ('Boys U15s', 'boys', 15, 12, 2, '2027-06-13', 'PM', '11v11', 9),
  ('Girls U9s',  'girls',  9, 12, 2, '2027-06-12', 'AM', '7v7',   10),
  ('Girls U10s', 'girls', 10, 12, 2, '2027-06-19', 'AM', '7v7',   11),
  ('Girls U11s', 'girls', 11, 12, 2, '2027-06-12', 'AM', '9v9',   12),
  ('Girls U12s', 'girls', 12, 12, 2, '2027-06-19', 'AM', '9v9',   13),
  ('Girls U13s', 'girls', 13, 12, 2, '2027-06-12', 'AM', '11v11', 14),
  ('Girls U14s', 'girls', 14, 12, 2, '2027-06-19', 'AM', '11v11', 15);

insert into public.groups (age_group_id, name, sort_order)
select ag.id, 'Group ' || chr(64 + g), g
  from public.age_groups ag, generate_series(1, ag.group_count) g;

insert into public.fee_tiers (label, price_pence, valid_until) values
  ('Early entry', 4000, '2026-11-30'),
  ('Standard',    4500, '2027-01-31'),
  ('Spring',      5000, '2027-04-30'),
  ('Late entry',  5500, '2027-05-31');

insert into public.pitches (name, sort_order)
select 'Pitch ' || g, g from generate_series(1, 6) g;
