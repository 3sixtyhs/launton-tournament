-- 018: card payment. Each entry gets a private reference, used for the payment and for the manager's own entry page.
alter table public.team_private add column if not exists entry_token uuid;
create index if not exists team_private_entry_token_idx on public.team_private (entry_token);

create or replace function public.enter_teams(
  p_club text, p_manager text, p_email text, p_mobile text, p_eligible boolean, p_teams jsonb
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_t record; v_fee record; v_club_id bigint; v_item jsonb; v_ag record; v_taken int; v_status text; v_team_id bigint; v_name text;
  v_out jsonb := '[]'::jsonb; v_due int := 0; v_tid bigint; v_token uuid := pg_catalog.gen_random_uuid();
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
    insert into public.team_private (team_id, manager_name, email, mobile, eligibility_confirmed, payment_status, entry_token)
      values (v_team_id, p_manager, p_email, p_mobile, true, 'unpaid', v_token);
    v_out := v_out || jsonb_build_object('team_id', v_team_id, 'name', v_name, 'age_group', v_ag.name, 'status', v_status);
  end loop;
  return jsonb_build_object('teams', v_out, 'fee_pence', v_fee.price_pence, 'total_due_pence', v_due, 'entry_token', v_token);
end;
$$;

-- What a manager sees on their own entry page. The reference is long and random, and no contact details are returned.
create or replace function public.get_entry(p_token uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_teams jsonb; v_tid bigint; v_fee int; v_due int; v_t record;
begin
  select jsonb_agg(jsonb_build_object('team_id', t.id, 'name', t.name, 'age_group', a.name, 'status', t.status, 'payment_status', p.payment_status,
           'match_date', a.match_date, 'session', a.session) order by a.sort_order, t.name), max(a.tournament_id)
    into v_teams, v_tid
    from public.team_private p join public.teams t on t.id = p.team_id join public.age_groups a on a.id = t.age_group_id
   where p.entry_token = p_token;
  if v_teams is null then return null; end if;
  select * into v_t from public.tournaments where id = v_tid;
  select price_pence into v_fee from public.fee_tiers where tournament_id = v_tid and valid_until >= current_date order by valid_until limit 1;
  select count(*) * coalesce(v_fee, 0) into v_due from public.team_private p join public.teams t on t.id = p.team_id
   where p.entry_token = p_token and t.status = 'pending' and p.payment_status = 'unpaid';
  return jsonb_build_object('teams', v_teams, 'fee_pence', v_fee, 'total_due_pence', v_due, 'year', v_t.year, 'tournament', v_t.name, 'can_pay', v_fee is not null and v_due > 0);
end $$;
revoke all on function public.get_entry(uuid) from public;
grant execute on function public.get_entry(uuid) to anon, authenticated;
select count(*) as teams_with_reference from public.team_private where entry_token is not null;
