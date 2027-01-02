-- 021: a manager can withdraw a team from their entry page. The refund follows the published refund policy.
alter table public.tournaments add column if not exists refund_email text;
-- the address of the person who pays refunds is set in the admin Settings page, not here
alter table public.team_private add column if not exists withdrawn_at timestamptz;
alter table public.team_private add column if not exists withdraw_reason text;
alter table public.team_private add column if not exists refund_due_pence int;
alter table public.team_private add column if not exists refund_status text check (refund_status is null or refund_status in ('none', 'due', 'paid'));

-- What withdrawing one team would mean, worked out from the refund policy: full refund up to the first date,
-- half up to the second, nothing after that, and £1 taken off any refund for the transaction fee.
create or replace function public.withdrawal_terms(p_token uuid, p_team_id bigint)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r record; v_pct int := 0; v_paid int := 0; v_refund int := 0; v_fee int := 100;
begin
  select t.id, t.name, t.status, t.group_id, a.name as age_group, a.match_date, a.session, p.manager_name, p.email, p.mobile, p.payment_status, p.payment_source, p.amount_paid_pence, p.paid_at,
         p.stripe_payment_intent, y.id as tournament_id, y.name as tournament, y.refund_full_until, y.refund_half_until, y.refund_email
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
    'tournament', r.tournament, 'tournament_id', r.tournament_id);
end $$;

-- Withdraw the team. Only the website's own email function may call this, so a withdrawal always sends its emails.
create or replace function public.withdraw_team(p_token uuid, p_team_id bigint, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v jsonb; r record;
begin
  v := public.withdrawal_terms(p_token, p_team_id);
  if not coalesce((v->>'can_withdraw')::boolean, false) then raise exception '%', coalesce(v->>'why', 'This team cannot be withdrawn.') using errcode = 'P0001'; end if;
  update public.teams set status = 'withdrawn' where id = p_team_id;
  update public.team_private set withdrawn_at = now(), withdraw_reason = nullif(left(btrim(coalesce(p_reason, '')), 500), ''),
         refund_due_pence = (v->>'refund_pence')::int, refund_status = case when (v->>'refund_pence')::int > 0 then 'due' else 'none' end
   where team_id = p_team_id
   returning manager_name, email, mobile, payment_source, paid_at, stripe_payment_intent, withdraw_reason into r;
  return v || jsonb_build_object('manager_name', r.manager_name, 'email', r.email, 'mobile', r.mobile, 'payment_source', r.payment_source, 'paid_at', r.paid_at,
    'stripe_payment_intent', r.stripe_payment_intent, 'reason', r.withdraw_reason,
    'refund_email', (select refund_email from public.tournaments where id = (v->>'tournament_id')::bigint));
end $$;
revoke all on function public.withdrawal_terms(uuid, bigint) from public;
revoke all on function public.withdraw_team(uuid, bigint, text) from public, anon, authenticated;
grant execute on function public.withdrawal_terms(uuid, bigint) to anon, authenticated;
grant execute on function public.withdraw_team(uuid, bigint, text) to service_role;
select year, refund_full_until, refund_half_until, refund_email from public.tournaments order by year;
