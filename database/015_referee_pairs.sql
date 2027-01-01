-- 015: three referees share two pitches so one can rest, and referees can be marked as qualified
alter table public.volunteer_shifts add column if not exists pitch_id_2 bigint references public.pitches(id) on delete set null;
alter table public.volunteer_signups add column if not exists qualified boolean not null default false;
-- remove the empty one-pitch sample referee slots so they can be re-added as pairs
delete from public.volunteer_shifts s
 where lower(s.role) = 'referee' and s.pitch_id_2 is null
   and not exists (select 1 from public.volunteer_signups g where g.shift_id = s.id);
select count(*) as referee_slots_left from public.volunteer_shifts where lower(role) = 'referee';
