-- 011: archive a past tournament so it no longer appears on the public site (nothing is deleted)
alter table public.tournaments add column if not exists archived boolean not null default false;
alter table public.tournaments add constraint tournaments_live_not_archived check (not (is_current and archived));
drop policy if exists "public read" on public.tournaments;
create policy "public read" on public.tournaments for select to anon, authenticated using (not archived);  -- admins still see archived years through the "admins manage" policy
