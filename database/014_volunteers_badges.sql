-- 014: volunteer and referee rotas with public sign-up, and club badges suggested at sign-up

-- ---------- Rotas ----------
create table if not exists public.volunteer_shifts (
  id            bigint generated always as identity primary key,
  tournament_id bigint not null references public.tournaments(id) on delete cascade,
  role          text not null check (length(role) between 2 and 60),
  shift_date    date not null,
  start_time    time not null,
  end_time      time not null,
  needed        int not null default 1 check (needed between 1 and 50),
  pitch_id      bigint references public.pitches(id) on delete set null,
  notes         text check (notes is null or length(notes) <= 300),
  open_signup   boolean not null default true,
  created_at    timestamptz not null default now()
);
create table if not exists public.volunteer_signups (
  id            bigint generated always as identity primary key,
  shift_id      bigint not null references public.volunteer_shifts(id) on delete cascade,
  display_name  text not null,
  created_at    timestamptz not null default now()
);
-- contact details: admins only
create table if not exists public.volunteer_private (
  signup_id     bigint primary key references public.volunteer_signups(id) on delete cascade,
  full_name     text,
  mobile        text,
  email         text,
  cancel_token  uuid not null default gen_random_uuid()
);
alter table public.volunteer_shifts enable row level security;
alter table public.volunteer_signups enable row level security;
alter table public.volunteer_private enable row level security;
drop policy if exists "public read" on public.volunteer_shifts;
create policy "public read" on public.volunteer_shifts for select to anon, authenticated
  using (exists (select 1 from public.tournaments t where t.id = tournament_id and not t.archived));
drop policy if exists "public read" on public.volunteer_signups;
create policy "public read" on public.volunteer_signups for select to anon, authenticated using (true);
drop policy if exists "admins manage" on public.volunteer_shifts;
create policy "admins manage" on public.volunteer_shifts for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "admins manage" on public.volunteer_signups;
create policy "admins manage" on public.volunteer_signups for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "admins manage" on public.volunteer_private;
create policy "admins manage" on public.volunteer_private for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select on public.volunteer_shifts, public.volunteer_signups to anon;
grant select, insert, update, delete on public.volunteer_shifts, public.volunteer_signups, public.volunteer_private to authenticated;
grant all on public.volunteer_shifts, public.volunteer_signups, public.volunteer_private to service_role;

-- A volunteer puts their name down for a slot. Only a first name and initial is shown publicly.
create or replace function public.volunteer_signup(p_shift bigint, p_name text, p_mobile text, p_email text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_shift record; v_taken int; v_id bigint; v_token uuid; v_parts text[]; v_display text;
begin
  p_name := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  p_mobile := btrim(coalesce(p_mobile, '')); p_email := nullif(btrim(coalesce(p_email, '')), '');
  if length(p_name) < 2 or length(p_name) > 80 then raise exception 'Please enter your name.' using errcode = 'P0001'; end if;
  if length(regexp_replace(p_mobile, '\D', '', 'g')) < 9 or length(p_mobile) > 20 then raise exception 'Please enter a mobile number we can reach you on.' using errcode = 'P0001'; end if;
  if p_email is not null and (length(p_email) > 120 or p_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then raise exception 'Please check the email address.' using errcode = 'P0001'; end if;
  select s.*, t.archived into v_shift from public.volunteer_shifts s join public.tournaments t on t.id = s.tournament_id where s.id = p_shift for update of s;
  if not found or v_shift.archived then raise exception 'That slot is no longer available.' using errcode = 'P0001'; end if;
  if not v_shift.open_signup then raise exception 'That slot is arranged by the club. Please contact the committee.' using errcode = 'P0001'; end if;
  select count(*) into v_taken from public.volunteer_signups where shift_id = p_shift;
  if v_taken >= v_shift.needed then raise exception 'That slot has just been filled. Please pick another.' using errcode = 'P0001'; end if;
  if exists (select 1 from public.volunteer_signups g join public.volunteer_private p on p.signup_id = g.id
             where g.shift_id = p_shift and regexp_replace(p.mobile, '\D', '', 'g') = regexp_replace(p_mobile, '\D', '', 'g')) then
    raise exception 'You are already signed up for that slot.' using errcode = 'P0001';
  end if;
  v_parts := string_to_array(p_name, ' ');
  v_display := initcap(v_parts[1]) || case when array_length(v_parts, 1) > 1 then ' ' || upper(left(v_parts[array_length(v_parts, 1)], 1)) || '.' else '' end;
  insert into public.volunteer_signups (shift_id, display_name) values (p_shift, v_display) returning id into v_id;
  insert into public.volunteer_private (signup_id, full_name, mobile, email) values (v_id, p_name, p_mobile, p_email) returning cancel_token into v_token;
  return jsonb_build_object('id', v_id, 'token', v_token, 'display_name', v_display);
end $$;
-- The same person can take their name off again from the device they signed up on.
create or replace function public.volunteer_cancel(p_signup bigint, p_token uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  delete from public.volunteer_signups g using public.volunteer_private p where p.signup_id = g.id and g.id = p_signup and p.cancel_token = p_token;
  return found;
end $$;
revoke all on function public.volunteer_signup(bigint, text, text, text) from public;
revoke all on function public.volunteer_cancel(bigint, uuid) from public;
grant execute on function public.volunteer_signup(bigint, text, text, text) to anon, authenticated;
grant execute on function public.volunteer_cancel(bigint, uuid) to anon, authenticated;

-- ---------- Club badges suggested at sign-up ----------
-- Uploads go into a private bucket. Nothing is shown on the public site until an admin approves it.
alter table public.clubs add column if not exists logo_pending text;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('logo-uploads', 'logo-uploads', false, 2097152, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;
drop policy if exists "anyone suggests a badge" on storage.objects;
create policy "anyone suggests a badge" on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'logo-uploads' and name ~ '^pending/[a-f0-9-]{36}\.(png|jpg|webp)$');
drop policy if exists "admins read badge uploads" on storage.objects;
create policy "admins read badge uploads" on storage.objects for select to authenticated using (bucket_id = 'logo-uploads' and public.is_admin());
drop policy if exists "admins delete badge uploads" on storage.objects;
create policy "admins delete badge uploads" on storage.objects for delete to authenticated using (bucket_id = 'logo-uploads' and public.is_admin());

create or replace function public.suggest_club_logo(p_club text, p_path text)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if p_path !~ '^pending/[a-f0-9-]{36}\.(png|jpg|webp)$' then return false; end if;
  update public.clubs set logo_pending = p_path, logo_status = 'suggested'
   where lower(name) = lower(btrim(coalesce(p_club, ''))) and logo_url is null and logo_status <> 'confirmed';
  return found;
end $$;
revoke all on function public.suggest_club_logo(text, text) from public;
grant execute on function public.suggest_club_logo(text, text) to anon, authenticated;

select (select count(*) from public.volunteer_shifts) as shifts,
       (select count(*) from storage.buckets where id = 'logo-uploads') as upload_bucket,
       (select count(*) from pg_policies where tablename in ('volunteer_shifts', 'volunteer_signups', 'volunteer_private')) as rota_policies;
