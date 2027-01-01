-- 016: anyone at the tournament can report a problem; only the organisers can read the reports
create table if not exists public.problem_reports (
  id              bigint generated always as identity primary key,
  tournament_id   bigint not null references public.tournaments(id) on delete cascade,
  category        text not null check (category in ('parking', 'toilets', 'behaviour', 'first_aid', 'litter', 'pitch', 'other')),
  location        text,
  details         text,
  reporter_name   text,
  reporter_mobile text,
  status          text not null default 'open' check (status in ('open', 'in_hand', 'resolved')),
  admin_note      text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
alter table public.problem_reports enable row level security;
drop policy if exists "admins manage" on public.problem_reports;
create policy "admins manage" on public.problem_reports for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.problem_reports to authenticated;
grant all on public.problem_reports to service_role;

create or replace function public.report_problem(p_category text, p_location text, p_details text, p_name text default null, p_mobile text default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_tid bigint; v_id bigint;
begin
  p_location := nullif(btrim(coalesce(p_location, '')), ''); p_details := nullif(btrim(coalesce(p_details, '')), '');
  p_name := nullif(btrim(coalesce(p_name, '')), ''); p_mobile := nullif(btrim(coalesce(p_mobile, '')), '');
  if p_category not in ('parking', 'toilets', 'behaviour', 'first_aid', 'litter', 'pitch', 'other') then raise exception 'Please choose what the problem is.' using errcode = 'P0001'; end if;
  if p_category in ('behaviour', 'other') and coalesce(length(p_details), 0) < 5 then raise exception 'Please tell us briefly what is happening.' using errcode = 'P0001'; end if;
  if coalesce(length(p_location), 0) > 80 or coalesce(length(p_details), 0) > 1000 or coalesce(length(p_name), 0) > 80 or coalesce(length(p_mobile), 0) > 20 then
    raise exception 'That is too long. Please shorten it.' using errcode = 'P0001'; end if;
  select id into v_tid from public.tournaments where is_current limit 1;
  if v_tid is null then raise exception 'Reports are not open at the moment.' using errcode = 'P0001'; end if;
  -- simple flood guard
  if (select count(*) from public.problem_reports where created_at > now() - interval '10 minutes') >= 40 then
    raise exception 'We are receiving a lot of reports. Please speak to the control hub.' using errcode = 'P0001'; end if;
  insert into public.problem_reports (tournament_id, category, location, details, reporter_name, reporter_mobile)
  values (v_tid, p_category, p_location, p_details, p_name, p_mobile) returning id into v_id;
  return v_id;
end $$;
revoke all on function public.report_problem(text, text, text, text, text) from public;
grant execute on function public.report_problem(text, text, text, text, text) to anon, authenticated;
select count(*) as reports from public.problem_reports;
