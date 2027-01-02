-- 025: (1) limits on unpaid reservations  (2) the waiting list is offered places automatically, in order
--      (3) managers can correct their own details  (4) card refunds are recorded

-- ---------- shared: who is asking (a one-way fingerprint of the network address, never the address itself) ----------
create or replace function public.request_fingerprint()
returns text language plpgsql stable security definer set search_path = '' as $$
declare h text; ip text;
begin
  begin h := current_setting('request.headers', true); exception when others then h := null; end;
  if h is null or h = '' then return null; end if;
  ip := btrim(split_part(coalesce(h::json->>'cf-connecting-ip', h::json->>'x-real-ip', h::json->>'x-forwarded-for', ''), ',', 1));
  if ip = '' then return null; end if;
  return pg_catalog.md5('lyfc-2027:' || ip);
end $$;
revoke all on function public.request_fingerprint() from public, anon, authenticated;

alter table public.team_private add column if not exists hold_from text;
alter table public.team_private add column if not exists offer_expires_at timestamptz;
alter table public.team_private add column if not exists offer_email_sent_at timestamptz;
alter table public.team_private add column if not exists lapsed_email_sent_at timestamptz;
alter table public.team_private add column if not exists stripe_refund_id text;
alter table public.sponsor_private add column if not exists hold_from text;
alter table public.team_private drop constraint if exists team_private_refund_status_check;
alter table public.team_private add constraint team_private_refund_status_check check (refund_status is null or refund_status in ('none', 'due', 'paid'));

-- Unpaid website reservations are removed when their time runs out. A waiting-list offer is handled separately (below),
-- so the team can be told its offer has lapsed.
create or replace function public.release_unpaid_holds()
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  delete from public.teams t using public.team_private p
   where p.team_id = t.id and p.hold_expires_at is not null and p.hold_expires_at < now() and p.offer_expires_at is null
     and p.payment_status = 'unpaid' and t.status = 'pending' and t.group_id is null;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.release_unpaid_holds() from public, anon, authenticated;
grant execute on function public.release_unpaid_holds() to service_role;

-- ---------- 1. Entering: limits so places cannot be blocked without paying ----------
create or replace function public.enter_teams(
  p_club text, p_manager text, p_email text, p_mobile text, p_eligible boolean, p_teams jsonb
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_t record; v_fee record; v_club_id bigint; v_item jsonb; v_ag record; v_taken int; v_status text; v_team_id bigint; v_name text;
  v_out jsonb := '[]'::jsonb; v_due int := 0; v_tid bigint; v_token uuid := pg_catalog.gen_random_uuid();
  v_hold timestamptz := now() + interval '45 minutes'; v_from text := public.request_fingerprint(); v_n int;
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

-- Sponsors: one unpaid reservation per email, two per connection, ten across the site at once
create or replace function public.sponsor_reserve(p_kind text, p_target bigint, p_name text, p_contact text, p_email text, p_phone text, p_website text, p_address text, p_logo_path text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_tid bigint; v_label text; v_price int; v_id bigint; v_token uuid := pg_catalog.gen_random_uuid(); v_t record; v_from text := public.request_fingerprint(); v_n int;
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
  select count(*) into v_n from public.sponsor_private p where p.payment_status = 'unpaid' and p.hold_expires_at > now() and (p.email = p_email or (v_from is not null and p.hold_from = v_from));
  if v_n >= 1 then raise exception 'You already have a sponsorship waiting to be paid for. Please pay for it, or wait 45 minutes for it to clear.' using errcode = 'P0001'; end if;
  select count(*) into v_n from public.sponsor_private p where p.payment_status = 'unpaid' and p.hold_expires_at > now();
  if v_n >= 10 then raise exception 'A lot of people are on this page right now. Please try again in a few minutes.' using errcode = 'P0001'; end if;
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
  insert into public.sponsor_private (sponsor_id, contact_name, email, phone, payment_status, pay_token, hold_expires_at, invoice_address, logo_path, hold_from)
    values (v_id, p_contact, p_email, nullif(p_phone, ''), 'unpaid', v_token, now() + interval '45 minutes', p_address, p_logo_path, v_from);
  return jsonb_build_object('pay_token', v_token, 'label', v_label, 'price_pence', v_price);
end $$;
revoke all on function public.sponsor_reserve(text, bigint, text, text, text, text, text, text, text) from public;
grant execute on function public.sponsor_reserve(text, bigint, text, text, text, text, text, text, text) to anon, authenticated;

-- ---------- 2. The waiting list ----------
-- Run every few minutes. First, offers that were not paid for within 24 hours lapse (the team comes off the list).
-- Then every free place is offered to the longest-waiting team, which has 24 hours to pay.
create or replace function public.process_waiting_list()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_lapsed int := 0; v_offered int := 0; r record; w record; v_taken int; n int;
begin
  update public.teams t set status = 'withdrawn'
    from public.team_private p
   where p.team_id = t.id and p.offer_expires_at is not null and p.hold_expires_at is not null and p.hold_expires_at < now()
     and p.payment_status = 'unpaid' and t.status = 'pending';
  get diagnostics v_lapsed = row_count;
  update public.team_private p set hold_expires_at = null, withdraw_reason = coalesce(p.withdraw_reason, 'Waiting list offer not taken up within 24 hours')
    from public.teams t where t.id = p.team_id and t.status = 'withdrawn' and p.offer_expires_at is not null and p.hold_expires_at is not null and p.payment_status = 'unpaid';
  perform public.release_unpaid_holds();

  for r in select a.id, a.team_cap from public.age_groups a join public.tournaments y on y.id = a.tournament_id
            where not y.archived and (a.match_date is null or a.match_date > current_date)
              and exists (select 1 from public.fee_tiers f where f.tournament_id = y.id and f.valid_until >= current_date)
              and exists (select 1 from public.teams t where t.age_group_id = a.id and t.status = 'waiting_list')
            for update of a loop
    select count(*) into v_taken from public.teams t where t.age_group_id = r.id and t.status in ('pending', 'confirmed');
    for w in select t.id from public.teams t where t.age_group_id = r.id and t.status = 'waiting_list' order by t.created_at, t.id loop
      exit when v_taken >= r.team_cap;
      update public.teams set status = 'pending' where id = w.id;
      update public.team_private set hold_expires_at = now() + interval '24 hours', offer_expires_at = now() + interval '24 hours', offer_email_sent_at = null where team_id = w.id;
      v_taken := v_taken + 1; v_offered := v_offered + 1;
    end loop;
  end loop;
  return jsonb_build_object('offered', v_offered, 'lapsed', v_lapsed);
end $$;
revoke all on function public.process_waiting_list() from public, anon, authenticated;
grant execute on function public.process_waiting_list() to service_role;

-- ---------- 3. Managers can correct their own details ----------
create or replace function public.update_entry(p_token uuid, p_manager text, p_email text, p_mobile text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  p_manager := btrim(coalesce(p_manager, '')); p_email := lower(btrim(coalesce(p_email, ''))); p_mobile := btrim(coalesce(p_mobile, ''));
  if length(p_manager) < 2 or length(p_manager) > 80 then raise exception 'Please enter the manager''s name.' using errcode = 'P0001'; end if;
  if p_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(p_email) > 120 then raise exception 'Please enter a valid email address.' using errcode = 'P0001'; end if;
  if p_mobile !~ '^[0-9+() -]{7,20}$' then raise exception 'Please enter a valid mobile number.' using errcode = 'P0001'; end if;
  update public.team_private set manager_name = p_manager, email = p_email, mobile = p_mobile where entry_token = p_token;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'Entry not found.' using errcode = 'P0001'; end if;
  return jsonb_build_object('updated', n);
end $$;
revoke all on function public.update_entry(uuid, text, text, text) from public;
grant execute on function public.update_entry(uuid, text, text, text) to anon, authenticated;

-- The details shown in the "change my details" form: only to someone holding the private entry link
create or replace function public.get_entry_contact(p_token uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('manager_name', p.manager_name, 'email', p.email, 'mobile', p.mobile) from public.team_private p where p.entry_token = p_token limit 1;
$$;
revoke all on function public.get_entry_contact(uuid) from public;
grant execute on function public.get_entry_contact(uuid) to anon, authenticated;

create or replace function public.rename_team(p_token uuid, p_team_id bigint, p_name text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  p_name := btrim(coalesce(p_name, ''));
  if length(p_name) < 2 or length(p_name) > 80 then raise exception 'Please enter a team name.' using errcode = 'P0001'; end if;
  select t.id, t.age_group_id, t.status, a.match_date into r from public.team_private p join public.teams t on t.id = p.team_id join public.age_groups a on a.id = t.age_group_id
   where p.entry_token = p_token and t.id = p_team_id;
  if not found then raise exception 'That team is not on this entry.' using errcode = 'P0001'; end if;
  if r.status = 'withdrawn' then raise exception 'This team has been withdrawn.' using errcode = 'P0001'; end if;
  if r.match_date is not null and r.match_date <= current_date then raise exception 'The team name can no longer be changed online. Please speak to the control hub.' using errcode = 'P0001'; end if;
  if exists (select 1 from public.teams t where t.age_group_id = r.age_group_id and lower(t.name) = lower(p_name) and t.id <> p_team_id) then
    raise exception 'There is already a team called % in this age group.', p_name using errcode = 'P0001'; end if;
  update public.teams set name = p_name where id = p_team_id;
  return jsonb_build_object('name', p_name);
end $$;
revoke all on function public.rename_team(uuid, bigint, text) from public;
grant execute on function public.rename_team(uuid, bigint, text) to anon, authenticated;

-- My entry also shows whether a place is a waiting-list offer
create or replace function public.get_entry(p_token uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_teams jsonb; v_tid bigint; v_fee int; v_due int; v_t record; v_by timestamptz; v_offer boolean;
begin
  perform public.release_unpaid_holds();
  select jsonb_agg(jsonb_build_object('team_id', t.id, 'name', t.name, 'age_group', a.name, 'status', t.status, 'payment_status', p.payment_status,
           'match_date', a.match_date, 'session', a.session, 'refund_status', p.refund_status, 'refund_due_pence', p.refund_due_pence) order by a.sort_order, t.name), max(a.tournament_id),
         min(p.hold_expires_at) filter (where t.status = 'pending' and p.payment_status = 'unpaid'),
         coalesce(bool_or(p.offer_expires_at is not null) filter (where t.status = 'pending' and p.payment_status = 'unpaid'), false)
    into v_teams, v_tid, v_by, v_offer
    from public.team_private p join public.teams t on t.id = p.team_id join public.age_groups a on a.id = t.age_group_id
   where p.entry_token = p_token;
  if v_teams is null then return null; end if;
  select * into v_t from public.tournaments where id = v_tid;
  select price_pence into v_fee from public.fee_tiers where tournament_id = v_tid and valid_until >= current_date order by valid_until limit 1;
  select count(*) * coalesce(v_fee, 0) into v_due from public.team_private p join public.teams t on t.id = p.team_id
   where p.entry_token = p_token and t.status = 'pending' and p.payment_status = 'unpaid';
  return jsonb_build_object('teams', v_teams, 'fee_pence', v_fee, 'total_due_pence', v_due, 'year', v_t.year, 'tournament', v_t.name,
    'can_pay', v_fee is not null and v_due > 0, 'pay_by', v_by, 'is_offer', v_offer);
end $$;
revoke all on function public.get_entry(uuid) from public;
grant execute on function public.get_entry(uuid) to anon, authenticated;

-- ---------- 4. The withdrawal terms also say whether the refund goes back to a card ----------
create or replace function public.withdrawal_terms(p_token uuid, p_team_id bigint)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r record; v_pct int := 0; v_paid int := 0; v_refund int := 0; v_fee int := 100;
begin
  select t.id, t.name, t.status, t.group_id, a.name as age_group, a.match_date, a.session, p.payment_status, p.payment_source, p.amount_paid_pence,
         p.stripe_payment_intent, y.id as tournament_id, y.name as tournament, y.refund_full_until, y.refund_half_until
    into r
    from public.team_private p join public.teams t on t.id = p.team_id join public.age_groups a on a.id = t.age_group_id join public.tournaments y on y.id = a.tournament_id
   where p.entry_token = p_token and t.id = p_team_id;
  if not found then return jsonb_build_object('can_withdraw', false, 'why', 'That team is not on this entry.'); end if;
  if r.status = 'withdrawn' then return jsonb_build_object('can_withdraw', false, 'why', 'This team has already been withdrawn.'); end if;
  if r.match_date is not null and r.match_date <= current_date then
    return jsonb_build_object('can_withdraw', false, 'why', 'It is too late to withdraw online. Please speak to the control hub or email the committee.'); end if;
  if r.payment_status = 'paid' and coalesce(r.amount_paid_pence, 0) > 0 then
    v_paid := r.amount_paid_pence;
    if r.refund_full_until is not null and current_date <= r.refund_full_until then v_pct := 100;
    elsif r.refund_half_until is not null and current_date <= r.refund_half_until then v_pct := 50; end if;
    if v_pct > 0 then v_refund := greatest(round(v_paid * v_pct / 100.0)::int - v_fee, 0); end if;
  end if;
  return jsonb_build_object('can_withdraw', true, 'team_id', r.id, 'team', r.name, 'age_group', r.age_group, 'match_date', r.match_date, 'session', r.session, 'status', r.status,
    'paid_pence', v_paid, 'percent', v_pct, 'fee_pence', case when v_pct > 0 then v_fee else 0 end, 'refund_pence', v_refund,
    'refund_full_until', r.refund_full_until, 'refund_half_until', r.refund_half_until, 'in_fixtures', r.group_id is not null,
    'by_card', r.payment_source = 'stripe' and r.stripe_payment_intent is not null,
    'tournament', r.tournament, 'tournament_id', r.tournament_id);
end $$;
revoke all on function public.withdrawal_terms(uuid, bigint) from public;
grant execute on function public.withdrawal_terms(uuid, bigint) to anon, authenticated;

-- ---------- 5. Keeping the promises in the privacy notice ----------
-- Run daily. 14 days after a tournament's last day: players, volunteers and problem reports are deleted
-- (behaviour reports are kept, as the club may need a welfare record). After the end of the tournament year:
-- managers' contact details are removed. Team names and results stay as the record of the tournament.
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
    delete from public.volunteer_signups v using public.volunteer_shifts sh where sh.id = v.shift_id and sh.tournament_id = r.id;
    delete from public.problem_reports pr where pr.tournament_id = r.id and pr.category <> 'behaviour';
    update public.tournaments set players_deleted_at = now() where id = r.id;
  end loop;
  update public.team_private p set manager_name = null, email = null, mobile = null
    from public.teams t, public.age_groups a, public.tournaments y
   where t.id = p.team_id and a.id = t.age_group_id and y.id = a.tournament_id
     and y.year < extract(year from current_date)::int and (p.email is not null or p.mobile is not null or p.manager_name is not null);
  return total;
end $$;
revoke all on function public.purge_old_player_details() from public, anon, authenticated;
grant execute on function public.purge_old_player_details() to service_role;

select (select count(*) from public.teams where status = 'waiting_list') as waiting_now, public.request_fingerprint() is null as no_fingerprint_here;
