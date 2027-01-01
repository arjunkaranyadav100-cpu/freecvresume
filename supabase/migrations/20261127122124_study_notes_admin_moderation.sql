alter table public.study_notes
  add column if not exists creator_id uuid references auth.users(id) on delete set null,
  add column if not exists moderation_status text not null default 'approved',
  add column if not exists moderation_note text,
  add column if not exists moderated_at timestamptz,
  add column if not exists moderated_by uuid references auth.users(id);

alter table public.study_notes
  drop constraint if exists study_notes_moderation_status_check;
alter table public.study_notes
  add constraint study_notes_moderation_status_check
  check (moderation_status in ('pending','approved','rejected'));

drop policy if exists "Public read study_notes" on public.study_notes;
drop policy if exists "Public insert study_notes" on public.study_notes;
drop policy if exists "Public update study_notes" on public.study_notes;
drop policy if exists "Study notes: public read approved" on public.study_notes;
drop policy if exists "Study notes: creators read own and admins read all" on public.study_notes;
drop policy if exists "Study notes: authenticated creator insert own" on public.study_notes;
drop policy if exists "Study notes: admin update" on public.study_notes;
drop policy if exists "Study notes: admin delete" on public.study_notes;

create policy "Study notes: public read approved"
on public.study_notes for select to anon, authenticated
using (moderation_status = 'approved' or creator_id = auth.uid() or public.is_profile_admin());

create policy "Study notes: authenticated creator insert own"
on public.study_notes for insert to authenticated
with check (creator_id = auth.uid() and moderation_status in ('pending','approved'));

create policy "Study notes: admin update"
on public.study_notes for update to authenticated
using (public.is_profile_admin())
with check (public.is_profile_admin());

create policy "Study notes: admin delete"
on public.study_notes for delete to authenticated
using (public.is_profile_admin());

grant select on public.study_notes to anon, authenticated;
grant insert, update, delete on public.study_notes to authenticated;
