-- 010: hold several years of tournaments. Each year has its own settings, age groups, fees, teams, fixtures and sponsors.
create table if not exists public.tournaments (
  id                     bigint generated always as identity primary key,
  year                   int  not null unique,
  name                   text not null,
  venue                  text not null,
  is_current             boolean not null default false,
  group_match_mins       int  not null default 8,
  knockout_match_mins    int  not null default 10,
  gap_mins               int  not null default 2,
  gap_before_semis_mins  int  not null default 10,
  gap_before_finals_mins int  not null default 10,
  am_start               time not null default '09:00',
  pm_start               time not null default '14:00',
  points_win             int  not null default 3,
  points_score_draw      int  not null default 2,
  points_draw            int  not null default 1,
  signup_open            boolean not null default false,
  external_signup_url    text,
  pitch_sponsor_pence    int  not null default 30000,
  age_group_sponsor_pence int not null default 5000,
  sponsor_form_url       text,
  refund_full_until      date,
  refund_half_until      date,
  created_at             timestamptz not null default now()
);
create unique index if not exists tournaments_one_current on public.tournaments ((true)) where is_current;

insert into public.tournaments (year, name, venue, is_current, group_match_mins, knockout_match_mins, gap_mins, gap_before_semis_mins, gap_before_finals_mins,
  am_start, pm_start, points_win, points_score_draw, points_draw, signup_open, external_signup_url, pitch_sponsor_pence, age_group_sponsor_pence, sponsor_form_url,
  refund_full_until, refund_half_until)
select 2027, name, venue, true, group_match_mins, knockout_match_mins, gap_mins, gap_before_semis_mins, gap_before_finals_mins,
  am_start, pm_start, points_win, points_score_draw, points_draw, signup_open, external_signup_url, pitch_sponsor_pence, age_group_sponsor_pence, sponsor_form_url,
  '2027-02-28', '2027-03-31'
from public.tournament_settings
on conflict (year) do nothing;

alter table public.tournaments enable row level security;
create policy "public read" on public.tournaments for select to anon, authenticated using (true);
create policy "admins manage" on public.tournaments for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select on public.tournaments to anon;
grant select, insert, update, delete on public.tournaments to authenticated;
grant all on public.tournaments to service_role;

alter table public.age_groups add column if not exists tournament_id bigint references public.tournaments(id) on delete cascade;
update public.age_groups set tournament_id = (select id from public.tournaments where year = 2027) where tournament_id is null;
alter table public.age_groups alter column tournament_id set not null;
alter table public.age_groups drop constraint if exists age_groups_name_key;
alter table public.age_groups add constraint age_groups_tournament_name_key unique (tournament_id, name);

alter table public.fee_tiers add column if not exists tournament_id bigint references public.tournaments(id) on delete cascade;
update public.fee_tiers set tournament_id = (select id from public.tournaments where year = 2027) where tournament_id is null;
alter table public.fee_tiers alter column tournament_id set not null;
alter table public.fee_tiers drop constraint if exists fee_tiers_valid_until_key;
alter table public.fee_tiers add constraint fee_tiers_tournament_valid_until_key unique (tournament_id, valid_until);

alter table public.sponsors add column if not exists tournament_id bigint references public.tournaments(id) on delete cascade;
update public.sponsors set tournament_id = (select id from public.tournaments where year = 2027) where tournament_id is null;
alter table public.sponsors alter column tournament_id set not null;
alter table public.sponsors drop constraint if exists sponsors_pitch_id_key;
alter table public.sponsors add constraint sponsors_tournament_pitch_key unique (tournament_id, pitch_id);

drop index if exists public.matches_match_code_key;
create unique index if not exists matches_age_group_code_key on public.matches (age_group_id, match_code) where match_code is not null;
drop view if exists public.standings;

-- Entries: the tournament comes from the age groups chosen
create or replace function public.enter_teams(
  p_club text, p_manager text, p_email text, p_mobile text, p_eligible boolean, p_teams jsonb
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_t record; v_fee record; v_club_id bigint; v_item jsonb; v_ag record; v_taken int; v_status text; v_team_id bigint; v_name text;
  v_out jsonb := '[]'::jsonb; v_due int := 0; v_tid bigint;
begin
  if not coalesce(p_eligible, false) then raise exception 'Please confirm your team is eligible to enter.' using errcode = 'P0001'; end if;
  p_club := btrim(coalesce(p_club, '')); p_manager := btrim(coalesce(p_manager, ''));
  p_email := lower(btrim(coalesce(p_email, ''))); p_mobile := btrim(coalesce(p_mobile, ''));
  if length(p_club) < 2 or length(p_club) > 80 then raise exception 'Please enter your club name.' using errcode = 'P0001'; end if;
  if length(p_manager) < 2 or length(p_manager) > 80 then raise exception 'Please enter the manager''s name.' using errcode = 'P0001'; end if;
  if p_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(p_email) > 120 then raise exception 'Please enter a valid email address.' using errcode = 'P0001'; end if;
  if p_mobile !~ '^[0-9+() -]{7,20}$' then raise exception 'Please enter a valid mobile number.' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_teams) <> 'array' or jsonb_array_length(p_teams) < 1 or jsonb_array_length(p_teams) > 10 then
    raise exception 'Please add between 1 and 10 teams.' using errcode = 'P0001';
  end if;

  select a.tournament_id into v_tid from public.age_groups a where a.id = ((p_teams->0)->>'age_group_id')::bigint;
  select * into v_t from public.tournaments where id = v_tid;
  if not found then raise exception 'Unknown age group.' using errcode = 'P0001'; end if;
  if not v_t.signup_open then raise exception 'Entries are not open on this site yet.' using errcode = 'P0001'; end if;
  select * into v_fee from public.fee_tiers where tournament_id = v_tid and valid_until >= current_date order by valid_until limit 1;
  if not found then raise exception 'Entries have closed.' using errcode = 'P0001'; end if;

  select id into v_club_id from public.clubs where lower(name) = lower(p_club) limit 1;
  if v_club_id is null then insert into public.clubs (name) values (p_club) returning id into v_club_id; end if;

  for v_item in select * from jsonb_array_elements(p_teams) loop
    v_name := btrim(coalesce(v_item->>'name', ''));
    if length(v_name) < 2 or length(v_name) > 80 then raise exception 'Please enter a name for every team.' using errcode = 'P0001'; end if;
    select * into v_ag from public.age_groups where id = (v_item->>'age_group_id')::bigint and tournament_id = v_tid for update;
    if not found then raise exception 'Unknown age group.' using errcode = 'P0001'; end if;
    if not v_ag.entries_open then raise exception 'Entries for % are closed.', v_ag.name using errcode = 'P0001'; end if;
    if exists (select 1 from public.teams t where t.age_group_id = v_ag.id and lower(t.name) = lower(v_name) and t.status <> 'withdrawn') then
      raise exception '% is already entered in %.', v_name, v_ag.name using errcode = 'P0001';
    end if;
    select count(*) into v_taken from public.teams t where t.age_group_id = v_ag.id and t.status in ('pending', 'confirmed');
    if v_taken < v_ag.team_cap then v_status := 'pending'; v_due := v_due + v_fee.price_pence;
    elsif v_ag.waiting_list then v_status := 'waiting_list';
    else raise exception '% is full.', v_ag.name using errcode = 'P0001';
    end if;
    insert into public.teams (club_id, age_group_id, name, status) values (v_club_id, v_ag.id, v_name, v_status) returning id into v_team_id;
    insert into public.team_private (team_id, manager_name, email, mobile, eligibility_confirmed, payment_status)
      values (v_team_id, p_manager, p_email, p_mobile, true, 'unpaid');
    v_out := v_out || jsonb_build_object('team_id', v_team_id, 'name', v_name, 'age_group', v_ag.name, 'status', v_status);
  end loop;
  return jsonb_build_object('teams', v_out, 'fee_pence', v_fee.price_pence, 'total_due_pence', v_due);
end;
$$;

-- Start a new year by copying the settings, age groups, groups and fee tiers from an existing year (dates moved on 52 weeks)
create or replace function public.start_tournament(p_year int, p_from_year int)
returns bigint
language plpgsql security definer
set search_path = ''
as $$
declare v_from record; v_new bigint; v_ag record; v_new_ag bigint;
begin
  if not public.is_admin() then raise exception 'Admins only.' using errcode = 'P0001'; end if;
  if p_year < 2020 or p_year > 2100 then raise exception 'Please enter a sensible year.' using errcode = 'P0001'; end if;
  if exists (select 1 from public.tournaments where year = p_year) then raise exception 'There is already a % tournament.', p_year using errcode = 'P0001'; end if;
  select * into v_from from public.tournaments where year = p_from_year;
  if not found then raise exception 'No % tournament to copy from.', p_from_year using errcode = 'P0001'; end if;
  insert into public.tournaments (year, name, venue, is_current, group_match_mins, knockout_match_mins, gap_mins, gap_before_semis_mins, gap_before_finals_mins,
    am_start, pm_start, points_win, points_score_draw, points_draw, signup_open, external_signup_url, pitch_sponsor_pence, age_group_sponsor_pence, sponsor_form_url,
    refund_full_until, refund_half_until)
  values (p_year, replace(v_from.name, v_from.year::text, p_year::text), v_from.venue, false, v_from.group_match_mins, v_from.knockout_match_mins, v_from.gap_mins,
    v_from.gap_before_semis_mins, v_from.gap_before_finals_mins, v_from.am_start, v_from.pm_start, v_from.points_win, v_from.points_score_draw, v_from.points_draw,
    false, null, v_from.pitch_sponsor_pence, v_from.age_group_sponsor_pence, v_from.sponsor_form_url,
    v_from.refund_full_until + (p_year - v_from.year) * 364, v_from.refund_half_until + (p_year - v_from.year) * 364)
  returning id into v_new;
  for v_ag in select * from public.age_groups where tournament_id = v_from.id order by sort_order loop
    insert into public.age_groups (tournament_id, name, gender, age, team_cap, group_count, match_date, session, pitch_format, waiting_list, entries_open, sort_order)
    values (v_new, v_ag.name, v_ag.gender, v_ag.age, v_ag.team_cap, v_ag.group_count, v_ag.match_date + (p_year - v_from.year) * 364, v_ag.session, v_ag.pitch_format, v_ag.waiting_list, true, v_ag.sort_order)
    returning id into v_new_ag;
    insert into public.groups (age_group_id, name, sort_order) select v_new_ag, g.name, g.sort_order from public.groups g where g.age_group_id = v_ag.id;
  end loop;
  insert into public.fee_tiers (tournament_id, label, price_pence, valid_until)
    select v_new, f.label, f.price_pence, f.valid_until + (p_year - v_from.year) * 364 from public.fee_tiers f where f.tournament_id = v_from.id;
  return v_new;
end;
$$;
revoke execute on function public.start_tournament(int, int) from public, anon;
grant execute on function public.start_tournament(int, int) to authenticated, service_role;

drop table if exists public.tournament_settings;
