-- 005: team sign-up with cap check and waiting list
alter table public.tournament_settings add column if not exists signup_open boolean not null default false;
alter table public.tournament_settings add column if not exists external_signup_url text default 'https://www.tournifyapp.com/live/launton2027';

create or replace function public.enter_teams(
  p_club text, p_manager text, p_email text, p_mobile text, p_eligible boolean, p_teams jsonb
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_open boolean;
  v_fee record;
  v_club_id bigint;
  v_item jsonb;
  v_ag record;
  v_taken int;
  v_status text;
  v_team_id bigint;
  v_name text;
  v_out jsonb := '[]'::jsonb;
  v_due int := 0;
begin
  select signup_open into v_open from public.tournament_settings;
  if not coalesce(v_open, false) then
    raise exception 'Entries are not open on this site yet.' using errcode = 'P0001';
  end if;
  if not coalesce(p_eligible, false) then
    raise exception 'Please confirm your team is eligible to enter.' using errcode = 'P0001';
  end if;
  p_club := btrim(coalesce(p_club, '')); p_manager := btrim(coalesce(p_manager, ''));
  p_email := lower(btrim(coalesce(p_email, ''))); p_mobile := btrim(coalesce(p_mobile, ''));
  if length(p_club) < 2 or length(p_club) > 80 then raise exception 'Please enter your club name.' using errcode = 'P0001'; end if;
  if length(p_manager) < 2 or length(p_manager) > 80 then raise exception 'Please enter the manager''s name.' using errcode = 'P0001'; end if;
  if p_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(p_email) > 120 then raise exception 'Please enter a valid email address.' using errcode = 'P0001'; end if;
  if p_mobile !~ '^[0-9+() -]{7,20}$' then raise exception 'Please enter a valid mobile number.' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_teams) <> 'array' or jsonb_array_length(p_teams) < 1 or jsonb_array_length(p_teams) > 10 then
    raise exception 'Please add between 1 and 10 teams.' using errcode = 'P0001';
  end if;

  select * into v_fee from public.fee_tiers where valid_until >= current_date order by valid_until limit 1;
  if not found then raise exception 'Entries have closed.' using errcode = 'P0001'; end if;

  select id into v_club_id from public.clubs where lower(name) = lower(p_club) limit 1;
  if v_club_id is null then
    insert into public.clubs (name) values (p_club) returning id into v_club_id;
  end if;

  for v_item in select * from jsonb_array_elements(p_teams) loop
    v_name := btrim(coalesce(v_item->>'name', ''));
    if length(v_name) < 2 or length(v_name) > 80 then raise exception 'Please enter a name for every team.' using errcode = 'P0001'; end if;

    select * into v_ag from public.age_groups where id = (v_item->>'age_group_id')::bigint for update;
    if not found then raise exception 'Unknown age group.' using errcode = 'P0001'; end if;
    if not v_ag.entries_open then raise exception 'Entries for % are closed.', v_ag.name using errcode = 'P0001'; end if;

    if exists (select 1 from public.teams t where t.age_group_id = v_ag.id and lower(t.name) = lower(v_name) and t.status <> 'withdrawn') then
      raise exception '% is already entered in %.', v_name, v_ag.name using errcode = 'P0001';
    end if;

    select count(*) into v_taken from public.teams t where t.age_group_id = v_ag.id and t.status in ('pending', 'confirmed');
    if v_taken < v_ag.team_cap then
      v_status := 'pending';
      v_due := v_due + v_fee.price_pence;
    elsif v_ag.waiting_list then
      v_status := 'waiting_list';
    else
      raise exception '% is full.', v_ag.name using errcode = 'P0001';
    end if;

    insert into public.teams (club_id, age_group_id, name, status)
      values (v_club_id, v_ag.id, v_name, v_status) returning id into v_team_id;
    insert into public.team_private (team_id, manager_name, email, mobile, eligibility_confirmed, payment_status)
      values (v_team_id, p_manager, p_email, p_mobile, true, 'unpaid');

    v_out := v_out || jsonb_build_object('team_id', v_team_id, 'name', v_name, 'age_group', v_ag.name, 'status', v_status);
  end loop;

  return jsonb_build_object('teams', v_out, 'fee_pence', v_fee.price_pence, 'total_due_pence', v_due);
end;
$$;
revoke execute on function public.enter_teams(text, text, text, text, boolean, jsonb) from public;
grant execute on function public.enter_teams(text, text, text, text, boolean, jsonb) to anon, authenticated, service_role;
