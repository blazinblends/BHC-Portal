-- 15_eval_photos.sql : optional photos on scorecard deviations.
-- Private bucket; files are stored as <evaluation id>/<file>.jpg.
-- Who can see a photo = who can see that scorecard. Who can add/remove = its evaluator or an admin, while it is a draft.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('eval-photos', 'eval-photos', false, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists eval_photos_read on storage.objects;
create policy eval_photos_read on storage.objects for select to authenticated using (
  bucket_id = 'eval-photos' and exists (select 1 from public.evaluations e where e.id::text = split_part(objects.name, '/', 1)));

drop policy if exists eval_photos_add on storage.objects;
create policy eval_photos_add on storage.objects for insert to authenticated with check (
  bucket_id = 'eval-photos' and exists (select 1 from public.evaluations e where e.id::text = split_part(objects.name, '/', 1)
    and e.status = 'draft' and (e.evaluator_email = public.me_email() or public.eval_is_admin())));

drop policy if exists eval_photos_remove on storage.objects;
create policy eval_photos_remove on storage.objects for delete to authenticated using (
  bucket_id = 'eval-photos' and (public.eval_is_admin() or exists (select 1 from public.evaluations e where e.id::text = split_part(objects.name, '/', 1)
    and e.status = 'draft' and e.evaluator_email = public.me_email())));
