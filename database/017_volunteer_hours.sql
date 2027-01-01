-- 017: volunteers can cover part of a slot by choosing their own hours
alter table public.volunteer_signups add column if not exists from_time time;
alter table public.volunteer_signups add column if not exists to_time time;
drop function if exists public.volunteer_signup(bigint, text, text, text);
create or replace function public.volunteer_signup(p_shift bigint, p_name text, p_mobile text, p_email text default null, p_from time default null, p_to time default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_shift record; v_id bigint; v_token uuid; v_parts text[]; v_display text; v_from time; v_to time; v_gap boolean;
begin
  p_name := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  p_mobile := btrim(coalesce(p_mobile, '')); p_email := nullif(btrim(coalesce(p_email, '')), '');
  if length(p_name) < 2 or length(p_name) > 80 then raise exception 'Please enter your name.' using errcode = 'P0001'; end if;
  if length(regexp_replace(p_mobile, '\D', '', 'g')) < 9 or length(p_mobile) > 20 then raise exception 'Please enter a mobile number we can reach you on.' using errcode = 'P0001'; end if;
  if p_email is not null and (length(p_email) > 120 or p_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then raise exception 'Please check the email address.' using errcode = 'P0001'; end if;
  select s.*, t.archived into v_shift from public.volunteer_shifts s join public.tournaments t on t.id = s.tournament_id where s.id = p_shift for update of s;
  if not found or v_shift.archived then raise exception 'That slot is no longer available.' using errcode = 'P0001'; end if;
  if not v_shift.open_signup then raise exception 'That slot is arranged by the club. Please contact the committee.' using errcode = 'P0001'; end if;
  v_from := coalesce(p_from, v_shift.start_time); v_to := coalesce(p_to, v_shift.end_time);
  if v_from < v_shift.start_time or v_to > v_shift.end_time or v_to - v_from < interval '30 minutes' then
    raise exception 'Please choose hours inside the slot, at least 30 minutes long.' using errcode = 'P0001'; end if;
  -- is there any half hour in the chosen time that still needs somebody?
  select coalesce(bool_or((select count(*) from public.volunteer_signups g where g.shift_id = p_shift
            and coalesce(g.from_time, v_shift.start_time) <= ts::time and coalesce(g.to_time, v_shift.end_time) > ts::time) < v_shift.needed), false)
    into v_gap
    from generate_series(timestamp '2000-01-01' + v_from, timestamp '2000-01-01' + v_to - interval '1 minute', interval '30 minutes') ts;
  if not v_gap then raise exception 'Those hours are already covered. Please choose different hours or another job.' using errcode = 'P0001'; end if;
  if exists (select 1 from public.volunteer_signups g join public.volunteer_private p on p.signup_id = g.id
             where g.shift_id = p_shift and regexp_replace(p.mobile, '\D', '', 'g') = regexp_replace(p_mobile, '\D', '', 'g')
               and coalesce(g.from_time, v_shift.start_time) < v_to and coalesce(g.to_time, v_shift.end_time) > v_from) then
    raise exception 'You are already signed up for that time.' using errcode = 'P0001';
  end if;
  v_parts := string_to_array(p_name, ' ');
  v_display := initcap(v_parts[1]) || case when array_length(v_parts, 1) > 1 then ' ' || upper(left(v_parts[array_length(v_parts, 1)], 1)) || '.' else '' end;
  insert into public.volunteer_signups (shift_id, display_name, from_time, to_time) values (p_shift, v_display, v_from, v_to) returning id into v_id;
  insert into public.volunteer_private (signup_id, full_name, mobile, email) values (v_id, p_name, p_mobile, p_email) returning cancel_token into v_token;
  return jsonb_build_object('id', v_id, 'token', v_token, 'display_name', v_display);
end $$;
revoke all on function public.volunteer_signup(bigint, text, text, text, time, time) from public;
grant execute on function public.volunteer_signup(bigint, text, text, text, time, time) to anon, authenticated;
select count(*) as signups from public.volunteer_signups;
