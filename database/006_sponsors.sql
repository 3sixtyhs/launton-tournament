-- 006: sponsorship (age group £50, pitch £300)
alter table public.tournament_settings add column if not exists pitch_sponsor_pence int not null default 30000;
alter table public.tournament_settings add column if not exists age_group_sponsor_pence int not null default 5000;
alter table public.tournament_settings add column if not exists sponsor_form_url text default 'https://tally.so/r/xXerzd';

create table if not exists public.sponsors (
  id            bigint generated always as identity primary key,
  kind          text not null check (kind in ('pitch', 'age_group', 'general')),
  pitch_id      bigint unique references public.pitches(id) on delete cascade,
  age_group_id  bigint unique references public.age_groups(id) on delete cascade,
  name          text,
  website       text,
  logo_url      text,
  status        text not null default 'pending' check (status in ('pending', 'approved')),
  sort_order    int not null default 0,
  created_at    timestamptz not null default now(),
  check ((kind = 'pitch' and pitch_id is not null and age_group_id is null)
      or (kind = 'age_group' and age_group_id is not null and pitch_id is null)
      or (kind = 'general' and pitch_id is null and age_group_id is null))
);
-- contact and payment details: admins only
create table if not exists public.sponsor_private (
  sponsor_id      bigint primary key references public.sponsors(id) on delete cascade,
  contact_name    text,
  email           text,
  phone           text,
  payment_status  text not null default 'unpaid' check (payment_status in ('unpaid', 'paid', 'refunded')),
  payment_source  text,
  amount_paid_pence int,
  stripe_session_id text,
  notes           text
);
alter table public.sponsors enable row level security;
alter table public.sponsor_private enable row level security;
create policy "public read approved" on public.sponsors for select to anon, authenticated using (status = 'approved');
create policy "admins manage" on public.sponsors for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admins manage" on public.sponsor_private for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select on public.sponsors to anon;
grant select, insert, update, delete on public.sponsors, public.sponsor_private to authenticated;
grant all on public.sponsors, public.sponsor_private to service_role;

-- Boys U12s is already sold (sponsor name to be added)
insert into public.sponsors (kind, age_group_id, status)
select 'age_group', id, 'approved' from public.age_groups where name = 'Boys U12s'
on conflict (age_group_id) do nothing;
