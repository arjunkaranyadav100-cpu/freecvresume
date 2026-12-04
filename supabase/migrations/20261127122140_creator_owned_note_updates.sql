drop policy if exists "Study notes: admin update" on public.study_notes;
create policy "Study notes: owner or admin update"
on public.study_notes for update to authenticated
using (creator_id = auth.uid() or public.is_profile_admin())
with check (creator_id = auth.uid() or public.is_profile_admin());
