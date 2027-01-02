-- 030: the FAN number on a team sheet is asked for but no longer required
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
    -- the FAN number is asked for but not required; if one is given it must look like a FAN
    if v_fan is not null and v_fan !~ '^[0-9]{5,10}$' then raise exception 'Please check the FAN number for %. It is the number on their FA registration, or leave it blank.', v_name using errcode = 'P0001'; end if;
    begin v_dob := (v_item->>'dob')::date; exception when others then v_dob := null; end;
    if v_dob is null or v_dob > current_date - interval '4 years' or v_dob < current_date - interval '19 years' then raise exception 'Please check the date of birth for %.', v_name using errcode = 'P0001'; end if;
    if coalesce((v_item->>'is_guest')::boolean, false) then v_guests := v_guests + 1; end if;
  end loop;
  if v_guests > 2 then raise exception 'A team can have no more than 2 guest players.' using errcode = 'P0001'; end if;
  if exists (select 1 from jsonb_array_elements(p_players) x where regexp_replace(coalesce(x->>'fan', ''), '\D', '', 'g') <> ''
             group by regexp_replace(coalesce(x->>'fan', ''), '\D', '', 'g') having count(*) > 1) then
    raise exception 'Two players have the same FAN number. Please check them.' using errcode = 'P0001'; end if;
  delete from public.team_players where team_id = p_team_id;
  for v_item in select * from jsonb_array_elements(p_players) loop
    v_guest := coalesce((v_item->>'is_guest')::boolean, false);
    begin v_shirt := nullif(v_item->>'shirt_number', '')::int; exception when others then v_shirt := null; end;
    if v_shirt is not null and (v_shirt < 0 or v_shirt > 99) then v_shirt := null; end if;
    v_club := nullif(left(btrim(coalesce(v_item->>'guest_club', '')), 80), '');
    insert into public.team_players (team_id, full_name, fan, dob, shirt_number, is_guest, guest_club)
    values (p_team_id, btrim(regexp_replace(v_item->>'full_name', '\s+', ' ', 'g')), nullif(regexp_replace(coalesce(v_item->>'fan', ''), '\D', '', 'g'), ''), (v_item->>'dob')::date, v_shirt, v_guest, case when v_guest then v_club end);
  end loop;
  update public.team_private set sheet_submitted_at = now() where team_id = p_team_id;
  return jsonb_build_object('saved', jsonb_array_length(p_players), 'guests', v_guests);
end $$;
revoke all on function public.save_team_sheet(uuid, bigint, jsonb, boolean) from public;
grant execute on function public.save_team_sheet(uuid, bigint, jsonb, boolean) to anon, authenticated;
select 'fan optional' as done;
