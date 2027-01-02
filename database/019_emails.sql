-- 019: emails. Remember which confirmations have gone out, and keep a log of messages sent to managers.
alter table public.team_private add column if not exists entry_email_sent_at timestamptz;
alter table public.team_private add column if not exists paid_email_sent_at timestamptz;
create table if not exists public.email_log (
  id          bigint generated always as identity primary key,
  tournament_id bigint references public.tournaments(id) on delete cascade,
  kind        text not null,
  subject     text,
  audience    text,
  recipients  int not null default 0,
  failed      int not null default 0,
  sent_by     text,
  created_at  timestamptz not null default now()
);
alter table public.email_log enable row level security;
drop policy if exists "admins manage" on public.email_log;
create policy "admins manage" on public.email_log for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.email_log to authenticated;
grant all on public.email_log to service_role;
select count(*) as emails_logged from public.email_log;
