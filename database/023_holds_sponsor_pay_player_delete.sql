-- 023: (1) an entry is only a short reservation until it is paid, then the place is released
--      (2) sponsors can reserve a pitch or age group and pay by card
--      (3) players' details can be deleted after the tournament

-- ---------- 1. Unpaid entries are released ----------
alter table public.team_private add column if not exists hold_expires_at timestamptz;

-- Removes website entries that were never paid within their reservation time. Entries added or restored by the
-- organisers have no reservation time, so they are never touched; nor are paid, free, waiting-list or drawn teams.
create or replace function public.release_unpaid_holds()
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  delete from public.teams t using public.team_private p
   where p.team_id = t.id and p.hold_expires_at is not null and p.hold_expires_at < now()
     and p.payment_status = 'unpaid' and t.status = 'pending' and t.group_id is null;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.release_unpaid_holds() from public, anon, authenticated;
grant execute on function public.release_unpaid_holds() to service_role;

create or replace function public.enter_teams(
  p_club text, p_manager text, p_email text, p_mobile text, p_eligible boolean, p_teams jsonb
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_t record; v_fee record; v_club_id bigint; v_item jsonb; v_ag record; v_taken int; v_status text; v_team_id bigint; v_name text;
  v_out jsonb := '[]'::jsonb; v_due int := 0; v_tid bigint; v_token uuid := pg_catalog.gen_random_uuid();
  v_hold timestamptz := now() + interval '45 minutes';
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

  perform public.release_unpaid_holds();   -- free any places that were reserved but never paid for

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
    insert into public.team_private (team_id, manager_name, email, mobile, eligibility_confirmed, payment_status, entry_token, hold_expires_at)
      values (v_team_id, p_manager, p_email, p_mobile, true, 'unpaid', v_token, case when v_status = 'pending' then v_hold end);
    v_out := v_out || jsonb_build_object('team_id', v_team_id, 'name', v_name, 'age_group', v_ag.name, 'status', v_status);
  end loop;
  return jsonb_build_object('teams', v_out, 'fee_pence', v_fee.price_pence, 'total_due_pence', v_due, 'entry_token', v_token, 'pay_by', case when v_due > 0 then v_hold end);
end;
$$;

create or replace function public.get_entry(p_token uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_teams jsonb; v_tid bigint; v_fee int; v_due int; v_t record; v_by timestamptz;
begin
  perform public.release_unpaid_holds();
  select jsonb_agg(jsonb_build_object('team_id', t.id, 'name', t.name, 'age_group', a.name, 'status', t.status, 'payment_status', p.payment_status,
           'match_date', a.match_date, 'session', a.session) order by a.sort_order, t.name), max(a.tournament_id),
         min(p.hold_expires_at) filter (where t.status = 'pending' and p.payment_status = 'unpaid')
    into v_teams, v_tid, v_by
    from public.team_private p join public.teams t on t.id = p.team_id join public.age_groups a on a.id = t.age_group_id
   where p.entry_token = p_token;
  if v_teams is null then return null; end if;
  select * into v_t from public.tournaments where id = v_tid;
  select price_pence into v_fee from public.fee_tiers where tournament_id = v_tid and valid_until >= current_date order by valid_until limit 1;
  select count(*) * coalesce(v_fee, 0) into v_due from public.team_private p join public.teams t on t.id = p.team_id
   where p.entry_token = p_token and t.status = 'pending' and p.payment_status = 'unpaid';
  return jsonb_build_object('teams', v_teams, 'fee_pence', v_fee, 'total_due_pence', v_due, 'year', v_t.year, 'tournament', v_t.name,
    'can_pay', v_fee is not null and v_due > 0, 'pay_by', v_by);
end $$;
revoke all on function public.get_entry(uuid) from public;
grant execute on function public.get_entry(uuid) to anon, authenticated;

-- ---------- 2. Sponsors pay by card ----------
alter table public.sponsor_private add column if not exists pay_token uuid;
alter table public.sponsor_private add column if not exists hold_expires_at timestamptz;
alter table public.sponsor_private add column if not exists invoice_address text;
alter table public.sponsor_private add column if not exists logo_path text;
alter table public.sponsor_private add column if not exists paid_at timestamptz;
alter table public.sponsor_private add column if not exists stripe_payment_intent text;
alter table public.sponsor_private add column if not exists invoice_url text;
alter table public.sponsor_private add column if not exists invoice_number text;
create unique index if not exists sponsor_private_pay_token_idx on public.sponsor_private (pay_token);

create or replace function public.release_sponsor_holds()
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  delete from public.sponsors s using public.sponsor_private p
   where p.sponsor_id = s.id and p.hold_expires_at is not null and p.hold_expires_at < now() and p.payment_status = 'unpaid' and s.status = 'pending';
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.release_sponsor_holds() from public, anon, authenticated;
grant execute on function public.release_sponsor_holds() to service_role;

-- Which pitches and age groups are taken or being paid for right now (no names or contact details)
create or replace function public.sponsor_slots_taken(p_tournament_id bigint)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'pitches', coalesce(jsonb_agg(s.pitch_id) filter (where s.pitch_id is not null), '[]'::jsonb),
    'age_groups', coalesce(jsonb_agg(s.age_group_id) filter (where s.age_group_id is not null), '[]'::jsonb))
    from public.sponsors s left join public.sponsor_private p on p.sponsor_id = s.id
   where s.tournament_id = p_tournament_id
     and not (s.status = 'pending' and coalesce(p.payment_status, 'unpaid') = 'unpaid' and p.hold_expires_at is not null and p.hold_expires_at < now());
$$;
revoke all on function public.sponsor_slots_taken(bigint) from public;
grant execute on function public.sponsor_slots_taken(bigint) to anon, authenticated;

-- Reserve a pitch or age group for 45 minutes while the sponsor pays. Returns the private reference for the payment.
create or replace function public.sponsor_reserve(p_kind text, p_target bigint, p_name text, p_contact text, p_email text, p_phone text, p_website text, p_address text, p_logo_path text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_tid bigint; v_label text; v_price int; v_id bigint; v_token uuid := pg_catalog.gen_random_uuid(); v_t record;
begin
  p_name := btrim(coalesce(p_name, '')); p_contact := btrim(coalesce(p_contact, '')); p_email := lower(btrim(coalesce(p_email, '')));
  p_phone := btrim(coalesce(p_phone, '')); p_website := nullif(btrim(coalesce(p_website, '')), ''); p_address := nullif(left(btrim(coalesce(p_address, '')), 300), '');
  if length(p_name) < 2 or length(p_name) > 80 then raise exception 'Please enter your business name.' using errcode = 'P0001'; end if;
  if length(p_contact) < 2 or length(p_contact) > 80 then raise exception 'Please enter a contact name.' using errcode = 'P0001'; end if;
  if p_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(p_email) > 120 then raise exception 'Please enter a valid email address.' using errcode = 'P0001'; end if;
  if p_phone <> '' and p_phone !~ '^[0-9+() -]{7,20}$' then raise exception 'Please enter a valid phone number.' using errcode = 'P0001'; end if;
  if p_website is not null and (p_website !~* '^https?://[^\s<>"'']{3,200}$') then raise exception 'Please enter the website address in full, starting with https://' using errcode = 'P0001'; end if;
  if p_logo_path is not null and p_logo_path !~ '^pending/[a-f0-9-]{36}\.(png|jpg|webp)$' then p_logo_path := null; end if;
  select * into v_t from public.tournaments where is_current and not archived limit 1;
  if not found then raise exception 'Sponsorship is not open at the moment.' using errcode = 'P0001'; end if;
  v_tid := v_t.id;
  perform public.release_sponsor_holds();
  if p_kind = 'pitch' then
    select name into v_label from public.pitches where id = p_target;
    v_price := v_t.pitch_sponsor_pence;
  elsif p_kind = 'age_group' then
    select name into v_label from public.age_groups where id = p_target and tournament_id = v_tid;
    v_price := v_t.age_group_sponsor_pence;
  else raise exception 'Please choose a pitch or an age group.' using errcode = 'P0001'; end if;
  if v_label is null then raise exception 'Please choose a pitch or an age group.' using errcode = 'P0001'; end if;
  if coalesce(v_price, 0) <= 0 then raise exception 'This sponsorship cannot be bought online. Please email the committee.' using errcode = 'P0001'; end if;
  begin
    insert into public.sponsors (tournament_id, kind, pitch_id, age_group_id, name, website, status)
      values (v_tid, p_kind, case when p_kind = 'pitch' then p_target end, case when p_kind = 'age_group' then p_target end, p_name, p_website, 'pending')
      returning id into v_id;
  exception when unique_violation then
    raise exception 'Sorry, % has just been taken. Please choose another.', v_label using errcode = 'P0001';
  end;
  insert into public.sponsor_private (sponsor_id, contact_name, email, phone, payment_status, pay_token, hold_expires_at, invoice_address, logo_path)
    values (v_id, p_contact, p_email, nullif(p_phone, ''), 'unpaid', v_token, now() + interval '45 minutes', p_address, p_logo_path);
  return jsonb_build_object('pay_token', v_token, 'label', v_label, 'price_pence', v_price);
end $$;
revoke all on function public.sponsor_reserve(text, bigint, text, text, text, text, text, text, text) from public;
grant execute on function public.sponsor_reserve(text, bigint, text, text, text, text, text, text, text) to anon, authenticated;

-- What a sponsor sees when they come back from paying
create or replace function public.get_sponsorship(p_token uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('name', s.name, 'kind', s.kind, 'label', coalesce(pi.name, a.name), 'payment_status', p.payment_status,
           'amount_paid_pence', p.amount_paid_pence, 'invoice_url', p.invoice_url, 'has_logo', p.logo_path is not null or s.logo_url is not null)
    from public.sponsor_private p join public.sponsors s on s.id = p.sponsor_id
    left join public.pitches pi on pi.id = s.pitch_id left join public.age_groups a on a.id = s.age_group_id
   where p.pay_token = p_token;
$$;
revoke all on function public.get_sponsorship(uuid) from public;
grant execute on function public.get_sponsorship(uuid) to anon, authenticated;

-- ---------- 3. Players' details are deleted after the tournament ----------
alter table public.tournaments add column if not exists players_deleted_at timestamptz;

create or replace function public.delete_player_details(p_tournament_id bigint)
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not public.is_admin() then raise exception 'Organisers only.' using errcode = '42501'; end if;
  delete from public.team_players tp using public.teams t, public.age_groups a
   where tp.team_id = t.id and a.id = t.age_group_id and a.tournament_id = p_tournament_id;
  get diagnostics n = row_count;
  update public.tournaments set players_deleted_at = now() where id = p_tournament_id;
  return n;
end $$;
revoke all on function public.delete_player_details(bigint) from public, anon;
grant execute on function public.delete_player_details(bigint) to authenticated;

-- Run every day by the scheduler: deletes players' details 14 days after a tournament's last day
create or replace function public.purge_old_player_details()
returns int language plpgsql security definer set search_path = '' as $$
declare r record; n int; total int := 0;
begin
  for r in select y.id from public.tournaments y
            where y.players_deleted_at is null
              and (select max(a.match_date) from public.age_groups a where a.tournament_id = y.id) < current_date - 14 loop
    delete from public.team_players tp using public.teams t, public.age_groups a
     where tp.team_id = t.id and a.id = t.age_group_id and a.tournament_id = r.id;
    get diagnostics n = row_count; total := total + n;
    update public.tournaments set players_deleted_at = now() where id = r.id;
  end loop;
  return total;
end $$;
revoke all on function public.purge_old_player_details() from public, anon, authenticated;
grant execute on function public.purge_old_player_details() to service_role;

select (select count(*) from public.team_private where hold_expires_at is not null) as entries_on_hold,
       (select count(*) from public.sponsors) as sponsors,
       (select count(*) from public.team_players) as player_rows;
