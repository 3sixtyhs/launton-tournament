-- 020: team sheets. Players' details are children's personal data: only the organisers, and the manager through
-- their private entry link, can read them. Nothing here is visible on the public site.
create table if not exists public.team_players (
  id            bigint generated always as identity primary key,
  team_id       bigint not null references public.teams(id) on delete cascade,
  full_name     text not null check (length(full_name) between 2 and 80),
  fan           text check (fan is null or fan ~ '^[0-9]{5,10}$'),
  dob           date not null,
  shirt_number  int check (shirt_number is null or shirt_number between 0 and 99),
  is_guest      boolean not null default false,
  guest_club    text check (guest_club is null or length(guest_club) <= 80),
  created_at    timestamptz not null default now()
);
create index if not exists team_players_team_idx on public.team_players (team_id);
alter table public.team_players enable row level security;
drop policy if exists "admins manage" on public.team_players;
create policy "admins manage" on public.team_players for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.team_players to authenticated;
grant all on public.team_players to service_role;
alter table public.team_private add column if not exists sheet_submitted_at timestamptz;

-- The earliest date of birth allowed for an age group. Under 8s in the 2027 tournament means under 8 on 31 August 2026,
-- so born on or after 1 September 2018.
create or replace function public.age_cutoff(p_age_group text, p_year int)
returns date language sql immutable set search_path = '' as $$
  select case when p_age_group ~* 'U[0-9]+' then make_date(p_year - 1 - (substring(p_age_group from '[Uu]([0-9]+)'))::int, 9, 1) end;
$$;

-- A manager's team sheets, through their private entry link
create or replace function public.get_team_sheets(p_token uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_out jsonb;
begin
  select jsonb_agg(jsonb_build_object('team_id', t.id, 'name', t.name, 'age_group', a.name, 'status', t.status, 'match_date', a.match_date,
      'submitted_at', p.sheet_submitted_at, 'born_on_or_after', public.age_cutoff(a.name, y.year),
      'locked', a.match_date is not null and a.match_date < current_date,
      'players', coalesce((select jsonb_agg(jsonb_build_object('full_name', pl.full_name, 'fan', pl.fan, 'dob', pl.dob, 'shirt_number', pl.shirt_number, 'is_guest', pl.is_guest, 'guest_club', pl.guest_club) order by pl.id)
                 from public.team_players pl where pl.team_id = t.id), '[]'::jsonb)) order by a.sort_order, t.name)
    into v_out
    from public.team_private p join public.teams t on t.id = p.team_id join public.age_groups a on a.id = t.age_group_id join public.tournaments y on y.id = a.tournament_id
   where p.entry_token = p_token;
  return coalesce(v_out, '[]'::jsonb);
end $$;

-- Save one team's sheet: up to 8 players, no more than 2 of them guests
create or replace function public.save_team_sheet(p_token uuid, p_team_id bigint, p_players jsonb, p_declared boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_team record; v_item jsonb; v_name text; v_fan text; v_dob date; v_guest boolean; v_shirt int; v_club text; v_guests int := 0; v_n int := 0;
begin
  if not coalesce(p_declared, false) then raise exception 'Please tick the declaration before saving.' using errcode = 'P0001'; end if;
  select t.id, t.status, a.match_date into v_team
    from public.team_private p join public.teams t on t.id = p.team_id join public.age_groups a on a.id = t.age_group_id
   where p.entry_token = p_token and t.id = p_team_id;
  if not found then raise exception 'That team is not on this entry.' using errcode = 'P0001'; end if;
  if v_team.status not in ('pending', 'confirmed') then raise exception 'This team does not have a place, so it does not need a team sheet yet.' using errcode = 'P0001'; end if;
  if v_team.match_date is not null and v_team.match_date < current_date then raise exception 'The tournament day has passed, so the team sheet can no longer be changed.' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_players) <> 'array' or jsonb_array_length(p_players) < 1 then raise exception 'Please add at least one player.' using errcode = 'P0001'; end if;
  if jsonb_array_length(p_players) > 8 then raise exception 'A team sheet can have up to 8 players.' using errcode = 'P0001'; end if;
  -- check everything first, then replace the old sheet in one go
  for v_item in select * from jsonb_array_elements(p_players) loop
    v_n := v_n + 1;
    v_name := btrim(regexp_replace(coalesce(v_item->>'full_name', ''), '\s+', ' ', 'g'));
    v_fan := nullif(regexp_replace(coalesce(v_item->>'fan', ''), '\D', '', 'g'), '');
    if length(v_name) < 2 or length(v_name) > 80 then raise exception 'Please enter a name for player %.', v_n using errcode = 'P0001'; end if;
    if v_fan is null or v_fan !~ '^[0-9]{5,10}$' then raise exception 'Please enter the FAN number for %. It is the number on their FA registration.', v_name using errcode = 'P0001'; end if;
    begin v_dob := (v_item->>'dob')::date; exception when others then v_dob := null; end;
    if v_dob is null or v_dob > current_date - interval '4 years' or v_dob < current_date - interval '19 years' then raise exception 'Please check the date of birth for %.', v_name using errcode = 'P0001'; end if;
    if coalesce((v_item->>'is_guest')::boolean, false) then v_guests := v_guests + 1; end if;
  end loop;
  if v_guests > 2 then raise exception 'A team can have no more than 2 guest players.' using errcode = 'P0001'; end if;
  if (select count(distinct regexp_replace(coalesce(x->>'fan', ''), '\D', '', 'g')) from jsonb_array_elements(p_players) x) < jsonb_array_length(p_players) then
    raise exception 'Two players have the same FAN number. Please check them.' using errcode = 'P0001'; end if;
  delete from public.team_players where team_id = p_team_id;
  for v_item in select * from jsonb_array_elements(p_players) loop
    v_guest := coalesce((v_item->>'is_guest')::boolean, false);
    begin v_shirt := nullif(v_item->>'shirt_number', '')::int; exception when others then v_shirt := null; end;
    if v_shirt is not null and (v_shirt < 0 or v_shirt > 99) then v_shirt := null; end if;
    v_club := nullif(left(btrim(coalesce(v_item->>'guest_club', '')), 80), '');
    insert into public.team_players (team_id, full_name, fan, dob, shirt_number, is_guest, guest_club)
    values (p_team_id, btrim(regexp_replace(v_item->>'full_name', '\s+', ' ', 'g')), regexp_replace(v_item->>'fan', '\D', '', 'g'), (v_item->>'dob')::date, v_shirt, v_guest, case when v_guest then v_club end);
  end loop;
  update public.team_private set sheet_submitted_at = now() where team_id = p_team_id;
  return jsonb_build_object('saved', jsonb_array_length(p_players), 'guests', v_guests);
end $$;
revoke all on function public.get_team_sheets(uuid) from public;
revoke all on function public.save_team_sheet(uuid, bigint, jsonb, boolean) from public;
grant execute on function public.get_team_sheets(uuid) to anon, authenticated;
grant execute on function public.save_team_sheet(uuid, bigint, jsonb, boolean) to anon, authenticated;
grant execute on function public.age_cutoff(text, int) to anon, authenticated;
select public.age_cutoff('Boys U8s', 2027) as u8_born_on_or_after, public.age_cutoff('Girls U15s', 2027) as u15_born_on_or_after, (select count(*) from public.team_players) as players;
