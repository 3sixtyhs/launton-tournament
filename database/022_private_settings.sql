-- 022: settings the public must not see. The tournaments table is readable by anyone, so the address of the person
-- who pays refunds lives here instead, where only the organisers can read it.
create table if not exists public.tournament_private (
  tournament_id bigint primary key references public.tournaments(id) on delete cascade,
  refund_email  text check (refund_email is null or refund_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')
);
alter table public.tournament_private enable row level security;
drop policy if exists "admins manage" on public.tournament_private;
create policy "admins manage" on public.tournament_private for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.tournament_private to authenticated;
grant all on public.tournament_private to service_role;
alter table public.tournaments drop column if exists refund_email;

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
    'refund_email', (select refund_email from public.tournament_private where tournament_id = (v->>'tournament_id')::bigint));
end $$;
revoke all on function public.withdraw_team(uuid, bigint, text) from public, anon, authenticated;
grant execute on function public.withdraw_team(uuid, bigint, text) to service_role;
select (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'tournaments' and column_name = 'refund_email') as still_public,
       (select count(*) from public.tournament_private) as private_rows;
