-- 027: (1) withdrawals are confirmed by a link emailed to the manager  (2) a bin for deleted teams
--      (3) a late team takes over a withdrawn team's fixtures, otherwise its games become walkovers on the day
--      (4) contact details are kept to invite teams to next year's tournament

-- ---------- 1. Confirm a withdrawal by email ----------
alter table public.team_private add column if not exists withdraw_code uuid;
alter table public.team_private add column if not exists withdraw_code_expires timestamptz;
alter table public.team_private add column if not exists withdraw_reason_pending text;
alter table public.team_private add column if not exists email_changed_at timestamptz;
alter table public.team_private add column if not exists previous_email text;
alter table public.team_private add column if not exists email_notice_due boolean not null default false;

-- Step 1: ask to withdraw. Makes a one-off code, valid for 2 hours, which is emailed to the manager's address on file.
create or replace function public.request_withdrawal(p_token uuid, p_team_id bigint, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v jsonb; r record; v_code uuid := pg_catalog.gen_random_uuid();
begin
  v := public.withdrawal_terms(p_token, p_team_id);
  if not coalesce((v->>'can_withdraw')::boolean, false) then raise exception '%', coalesce(v->>'why', 'This team cannot be withdrawn.') using errcode = 'P0001'; end if;
  select manager_name, email, email_changed_at into r from public.team_private where team_id = p_team_id and entry_token = p_token;
  if r.email is null then raise exception 'We do not have an email address for this entry. Please email the committee to withdraw.' using errcode = 'P0001'; end if;
  if r.email_changed_at is not null and r.email_changed_at > now() - interval '24 hours' then
    raise exception 'The email address on this entry was changed in the last 24 hours, so for security a team cannot be withdrawn online yet. Please try again tomorrow or email the committee.' using errcode = 'P0001';
  end if;
  update public.team_private set withdraw_code = v_code, withdraw_code_expires = now() + interval '2 hours',
         withdraw_reason_pending = nullif(left(btrim(coalesce(p_reason, '')), 500), '') where team_id = p_team_id;
  return v || jsonb_build_object('code', v_code, 'email', r.email, 'manager_name', r.manager_name);
end $$;
revoke all on function public.request_withdrawal(uuid, bigint, text) from public, anon, authenticated;
grant execute on function public.request_withdrawal(uuid, bigint, text) to service_role;

-- Step 2: the manager opens the emailed link. Only then is the team withdrawn.
create or replace function public.withdraw_team_confirmed(p_token uuid, p_team_id bigint, p_code uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r record; v jsonb;
begin
  select withdraw_code, withdraw_code_expires, withdraw_reason_pending into r from public.team_private where team_id = p_team_id and entry_token = p_token;
  if not found or r.withdraw_code is null or r.withdraw_code <> p_code then raise exception 'That confirmation link is not valid. Please ask to withdraw again from your entry page.' using errcode = 'P0001'; end if;
  if r.withdraw_code_expires < now() then raise exception 'That confirmation link has run out. Please ask to withdraw again from your entry page.' using errcode = 'P0001'; end if;
  v := public.withdraw_team(p_token, p_team_id, r.withdraw_reason_pending);
  update public.team_private set withdraw_code = null, withdraw_code_expires = null, withdraw_reason_pending = null where team_id = p_team_id;
  return v;
end $$;
revoke all on function public.withdraw_team_confirmed(uuid, bigint, uuid) from public, anon, authenticated;
grant execute on function public.withdraw_team_confirmed(uuid, bigint, uuid) to service_role;

-- A change of email address is remembered, so the old address can be told and withdrawals pause for a day
create or replace function public.update_entry(p_token uuid, p_manager text, p_email text, p_mobile text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  p_manager := btrim(coalesce(p_manager, '')); p_email := lower(btrim(coalesce(p_email, ''))); p_mobile := btrim(coalesce(p_mobile, ''));
  if length(p_manager) < 2 or length(p_manager) > 80 then raise exception 'Please enter the manager''s name.' using errcode = 'P0001'; end if;
  if p_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(p_email) > 120 then raise exception 'Please enter a valid email address.' using errcode = 'P0001'; end if;
  if p_mobile !~ '^[0-9+() -]{7,20}$' then raise exception 'Please enter a valid mobile number.' using errcode = 'P0001'; end if;
  update public.team_private set
         previous_email = case when email is distinct from p_email and email is not null then email else previous_email end,
         email_changed_at = case when email is distinct from p_email and email is not null then now() else email_changed_at end,
         email_notice_due = case when email is distinct from p_email and email is not null then true else email_notice_due end,
         withdraw_code = case when email is distinct from p_email then null else withdraw_code end,
         manager_name = p_manager, email = p_email, mobile = p_mobile
   where entry_token = p_token;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'Entry not found.' using errcode = 'P0001'; end if;
  return jsonb_build_object('updated', n);
end $$;
revoke all on function public.update_entry(uuid, text, text, text) from public;
grant execute on function public.update_entry(uuid, text, text, text) to anon, authenticated;

-- ---------- 2. A bin for deleted teams ----------
alter table public.teams add column if not exists deleted_at timestamptz;
alter table public.teams add column if not exists deleted_prev_status text;

-- ---------- 3. Vacant places in the fixtures ----------
-- A withdrawn (or binned) team that still holds a place in a group leaves a vacancy. A confirmed team in the same age
-- group with no group yet (for example one that came off the waiting list) takes over that place and all its games.
create or replace function public.fill_vacancies()
returns int language plpgsql security definer set search_path = '' as $$
declare v record; f record; n int := 0;
begin
  for v in select t.id, t.age_group_id, t.group_id from public.teams t join public.age_groups a on a.id = t.age_group_id
            where t.status = 'withdrawn' and t.group_id is not null and a.tables_confirmed_at is null
              and not exists (select 1 from public.matches m where (m.home_team_id = t.id or m.away_team_id = t.id) and m.status = 'final' and not coalesce(m.walkover, false))
            order by t.id loop
    select t.id into f from public.teams t left join public.team_private p on p.team_id = t.id
     where t.age_group_id = v.age_group_id and t.status = 'confirmed' and t.group_id is null order by p.paid_at nulls last, t.created_at, t.id limit 1;
    exit when not found;
    update public.matches set home_team_id = f.id where home_team_id = v.id;
    update public.matches set away_team_id = f.id where away_team_id = v.id;
    -- any walkovers already given against the vacant place are undone, as the games will now be played
    update public.matches set home_score = null, away_score = null, home_pens = null, away_pens = null, status = 'scheduled', walkover = false, updated_at = now()
     where (home_team_id = f.id or away_team_id = f.id) and coalesce(walkover, false);
    update public.teams set group_id = v.group_id where id = f.id;
    update public.teams set group_id = null where id = v.id;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.fill_vacancies() from public, anon, authenticated;
grant execute on function public.fill_vacancies() to service_role;

-- On the day, games against a place nobody took over become 1-0 walkovers, the same as a team that does not turn up.
create or replace function public.apply_withdrawn_walkovers()
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.matches m set
         home_score = case when hw.status = 'withdrawn' and aw.status = 'withdrawn' then null when hw.status = 'withdrawn' then 0 else 1 end,
         away_score = case when hw.status = 'withdrawn' and aw.status = 'withdrawn' then null when aw.status = 'withdrawn' then 0 else 1 end,
         home_pens = null, away_pens = null, status = 'final', walkover = true, updated_at = now()
    from public.teams hw, public.teams aw, public.age_groups a
   where hw.id = m.home_team_id and aw.id = m.away_team_id and a.id = m.age_group_id
     and m.stage = 'group' and m.status <> 'final' and a.tables_confirmed_at is null
     and a.match_date is not null and a.match_date <= current_date
     and (hw.status = 'withdrawn' or aw.status = 'withdrawn');
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.apply_withdrawn_walkovers() from public, anon, authenticated;
grant execute on function public.apply_withdrawn_walkovers() to service_role;

create or replace function public.process_waiting_list()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_lapsed int := 0; v_offered int := 0; v_filled int := 0; v_walk int := 0; r record; w record; v_taken int;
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
  v_filled := public.fill_vacancies();
  v_walk := public.apply_withdrawn_walkovers();
  return jsonb_build_object('offered', v_offered, 'lapsed', v_lapsed, 'places_taken_over', v_filled, 'walkovers', v_walk);
end $$;
revoke all on function public.process_waiting_list() from public, anon, authenticated;
grant execute on function public.process_waiting_list() to service_role;

-- ---------- 4. Daily clean-up ----------
-- Contact details are kept so last year's teams can be invited to the next tournament, then removed after that one.
-- Teams in the bin are deleted for good after 30 days.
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
  update public.team_private p set manager_name = null, email = null, mobile = null, previous_email = null
    from public.teams t, public.age_groups a, public.tournaments y
   where t.id = p.team_id and a.id = t.age_group_id and y.id = a.tournament_id
     and y.year < extract(year from current_date)::int - 1 and (p.email is not null or p.mobile is not null or p.manager_name is not null);
  delete from public.teams t where t.deleted_at is not null and t.deleted_at < now() - interval '30 days';
  return total;
end $$;
revoke all on function public.purge_old_player_details() from public, anon, authenticated;
grant execute on function public.purge_old_player_details() to service_role;

select (select count(*) from public.teams where deleted_at is not null) as in_bin,
       (select count(*) from public.teams where status = 'withdrawn' and group_id is not null) as vacancies_now;
