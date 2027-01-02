-- 029: one standard way of naming teams: club, team name, age group.
--      Boys: "Launton Yellow U13s". Girls: "Launton Yellow Girls U13s". One team in the age group: "Launton U13s".

-- A club's name with case, punctuation and endings like FC or Football Club taken off, for matching only
create or replace function public.club_key(p text)
returns text language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(regexp_replace(regexp_replace(lower(coalesce(p, '')), '[^a-z0-9]+', ' ', 'g'), '\m(a f c|f c|afc|fc|football club)\M', ' ', 'g'), '\s+', ' ', 'g'));
$$;
grant execute on function public.club_key(text) to anon, authenticated, service_role;

create or replace function public.standard_team_name(p_club text, p_part text, p_age_group text)
returns text language plpgsql immutable set search_path = '' as $$
declare v_part text := btrim(coalesce(p_part, '')); v_club text := btrim(coalesce(p_club, '')); v_suffix text := btrim(regexp_replace(coalesce(p_age_group, ''), '^\s*boys\s+', '', 'i'));
begin
  -- take off anything the manager repeated: the club name, the age group, "FC"
  if v_club <> '' and lower(v_part) like lower(v_club) || '%' then v_part := btrim(substr(v_part, length(v_club) + 1)); end if;
  v_part := regexp_replace(v_part, '\m(boys|girls)?\s*(u|under)[\s-]*\d{1,2}(''?s)?\M', ' ', 'gi');
  v_part := regexp_replace(v_part, '\m(a\.?f\.?c\.?|f\.?c\.?)(\s|$)', ' ', 'gi');
  v_part := btrim(regexp_replace(v_part, '\s+', ' ', 'g'), ' -,.');
  if v_part <> '' then v_part := upper(left(v_part, 1)) || substr(v_part, 2); end if;
  return btrim(v_club || ' ' || v_part) || ' ' || v_suffix;
end $$;
grant execute on function public.standard_team_name(text, text, text) to anon, authenticated, service_role;

-- For the organisers' "add a team by hand" form: the club this name belongs to, if we already have it
create or replace function public.find_club(p_name text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', c.id, 'name', c.name) from public.clubs c where public.club_key(c.name) = public.club_key(p_name) order by (c.logo_url is not null) desc, c.id limit 1;
$$;
revoke all on function public.find_club(text) from public, anon;
grant execute on function public.find_club(text) to authenticated, service_role;

create or replace function public.enter_teams(
  p_club text, p_manager text, p_email text, p_mobile text, p_eligible boolean, p_teams jsonb
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_t record; v_fee record; v_club_id bigint; v_item jsonb; v_ag record; v_taken int; v_status text; v_team_id bigint; v_name text;
  v_out jsonb := '[]'::jsonb; v_due int := 0; v_tid bigint; v_token uuid := pg_catalog.gen_random_uuid();
  v_hold timestamptz := now() + interval '45 minutes'; v_from text := public.request_fingerprint(); v_n int; v_club_name text;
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
  -- no more than 3 teams in one age group on one entry
  if exists (select 1 from jsonb_array_elements(p_teams) e group by e->>'age_group_id' having count(*) > 3) then
    raise exception 'You can enter up to 3 teams in one age group at a time. Please email the committee if you need more.' using errcode = 'P0001';
  end if;

  select a.tournament_id into v_tid from public.age_groups a where a.id = ((p_teams->0)->>'age_group_id')::bigint;
  select * into v_t from public.tournaments where id = v_tid;
  if not found then raise exception 'Unknown age group.' using errcode = 'P0001'; end if;
  if not v_t.signup_open then raise exception 'Entries are not open on this site yet.' using errcode = 'P0001'; end if;
  select * into v_fee from public.fee_tiers where tournament_id = v_tid and valid_until >= current_date order by valid_until limit 1;
  if not found then raise exception 'Entries have closed.' using errcode = 'P0001'; end if;

  perform public.release_unpaid_holds();   -- free any places that were reserved but never paid for

  -- Limits on reservations that have not been paid for yet
  select count(distinct p.entry_token) into v_n from public.team_private p join public.teams t on t.id = p.team_id
   where p.email = p_email and p.payment_status = 'unpaid' and t.status = 'pending' and p.hold_expires_at > now() and p.offer_expires_at is null;
  if v_n >= 1 then raise exception 'You already have an entry waiting to be paid for. Please pay for it using the link in your email, or wait 45 minutes for it to clear.' using errcode = 'P0001'; end if;
  if v_from is not null then
    select count(distinct p.entry_token) into v_n from public.team_private p join public.teams t on t.id = p.team_id
     where p.hold_from = v_from and p.payment_status = 'unpaid' and t.status = 'pending' and p.hold_expires_at > now() and p.offer_expires_at is null;
    if v_n >= 2 then raise exception 'There are already unpaid entries from this connection. Please pay for those first, or try again in 45 minutes.' using errcode = 'P0001'; end if;
  end if;
  select count(distinct p.entry_token) into v_n from public.team_private p join public.teams t on t.id = p.team_id
   where p.payment_status = 'unpaid' and t.status = 'pending' and p.hold_expires_at > now() and p.offer_expires_at is null;
  if v_n >= 25 then raise exception 'A lot of people are entering right now. Please try again in a few minutes.' using errcode = 'P0001'; end if;

  -- the club is matched ignoring case and endings such as FC, so every team from a club carries the same club name
  select id, name into v_club_id, v_club_name from public.clubs where public.club_key(name) = public.club_key(p_club) order by (logo_url is not null) desc, id limit 1;
  if v_club_id is null then insert into public.clubs (name) values (p_club) returning id, name into v_club_id, v_club_name; end if;

  for v_item in select * from jsonb_array_elements(p_teams) loop
    select * into v_ag from public.age_groups where id = (v_item->>'age_group_id')::bigint and tournament_id = v_tid for update;
    if not found then raise exception 'Unknown age group.' using errcode = 'P0001'; end if;
    -- every team is named the same way: club, team name, age group
    v_name := public.standard_team_name(v_club_name, v_item->>'name', v_ag.name);
    if length(v_name) > 80 then raise exception 'That team name is too long. Please shorten it.' using errcode = 'P0001'; end if;
    if not v_ag.entries_open then raise exception 'Entries for % are closed.', v_ag.name using errcode = 'P0001'; end if;
    if exists (select 1 from public.teams t where t.age_group_id = v_ag.id and lower(t.name) = lower(v_name) and t.status <> 'withdrawn') then
      raise exception '% is already entered. If your club has more than one team in %, give each a team name, such as Yellow or Blue.', v_name, v_ag.name using errcode = 'P0001';
    end if;
    -- a withdrawn team of the same name must not block a fresh entry
    update public.teams t set name = left(t.name, 60) || ' (withdrawn ' || t.id || ')' where t.age_group_id = v_ag.id and lower(t.name) = lower(v_name) and t.status = 'withdrawn';
    select count(*) into v_taken from public.teams t where t.age_group_id = v_ag.id and t.status in ('pending', 'confirmed');
    -- a free place goes to the waiting list first, in order, so a new entry joins the back of that list
    if v_taken < v_ag.team_cap and not exists (select 1 from public.teams w where w.age_group_id = v_ag.id and w.status = 'waiting_list') then
      v_status := 'pending'; v_due := v_due + v_fee.price_pence;
    elsif v_ag.waiting_list then v_status := 'waiting_list';
    else raise exception '% is full.', v_ag.name using errcode = 'P0001';
    end if;
    insert into public.teams (club_id, age_group_id, name, status) values (v_club_id, v_ag.id, v_name, v_status) returning id into v_team_id;
    insert into public.team_private (team_id, manager_name, email, mobile, eligibility_confirmed, payment_status, entry_token, hold_expires_at, hold_from)
      values (v_team_id, p_manager, p_email, p_mobile, true, 'unpaid', v_token, case when v_status = 'pending' then v_hold end, v_from);
    v_out := v_out || jsonb_build_object('team_id', v_team_id, 'name', v_name, 'age_group', v_ag.name, 'status', v_status);
  end loop;
  return jsonb_build_object('teams', v_out, 'fee_pence', v_fee.price_pence, 'total_due_pence', v_due, 'entry_token', v_token, 'pay_by', case when v_due > 0 then v_hold end);
end;
$$;

-- A manager renaming their team changes only the team-name part; the club and age group stay standard
create or replace function public.rename_team(p_token uuid, p_team_id bigint, p_name text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r record; v_new text;
begin
  select t.id, t.age_group_id, t.status, a.match_date, a.name as ag_name, c.name as club_name into r
    from public.team_private p join public.teams t on t.id = p.team_id join public.age_groups a on a.id = t.age_group_id left join public.clubs c on c.id = t.club_id
   where p.entry_token = p_token and t.id = p_team_id;
  if not found then raise exception 'That team is not on this entry.' using errcode = 'P0001'; end if;
  if r.status = 'withdrawn' then raise exception 'This team has been withdrawn.' using errcode = 'P0001'; end if;
  if r.match_date is not null and r.match_date <= current_date then raise exception 'The team name can no longer be changed online. Please speak to the control hub.' using errcode = 'P0001'; end if;
  v_new := public.standard_team_name(r.club_name, p_name, r.ag_name);
  if length(v_new) > 80 then raise exception 'That team name is too long. Please shorten it.' using errcode = 'P0001'; end if;
  if exists (select 1 from public.teams t where t.age_group_id = r.age_group_id and lower(t.name) = lower(v_new) and t.id <> p_team_id) then
    raise exception 'There is already a team called % in this age group.', v_new using errcode = 'P0001'; end if;
  update public.teams set name = v_new where id = p_team_id;
  return jsonb_build_object('name', v_new);
end $$;
revoke all on function public.rename_team(uuid, bigint, text) from public;
grant execute on function public.rename_team(uuid, bigint, text) to anon, authenticated;

select public.standard_team_name('Launton', 'yellow', 'Boys U13s') as boys, public.standard_team_name('Launton', 'Launton Yellow U13', 'Girls U13s') as girls,
       public.standard_team_name('Abingdon Town', '', 'Boys U9s') as one_team, public.club_key('Abingdon Town F.C.') as key1, public.club_key('Abingdon Town Football Club') as key2,
       (select string_agg(name || ' -> ' || coalesce(logo_url, 'no badge'), ' | ') from public.clubs where name ilike 'launton%') as launton_clubs;
