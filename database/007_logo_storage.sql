-- 007: public bucket for sponsor and club logos, writable by admins only
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('logos', 'logos', true, 2097152, array['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'])
on conflict (id) do nothing;
create policy "admins upload logos" on storage.objects for insert to authenticated with check (bucket_id = 'logos' and public.is_admin());
create policy "admins update logos" on storage.objects for update to authenticated using (bucket_id = 'logos' and public.is_admin()) with check (bucket_id = 'logos' and public.is_admin());
create policy "admins delete logos" on storage.objects for delete to authenticated using (bucket_id = 'logos' and public.is_admin());
