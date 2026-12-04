-- Allow authenticated admins to moderate study notes through their own Supabase session.
-- The policy delegates the role check to the existing is_profile_admin() function.
drop policy if exists "Study notes: admin update moderation" on public.study_notes;
create policy "Study notes: admin update moderation"
on public.study_notes
for update
to authenticated
using (public.is_profile_admin())
with check (public.is_profile_admin());
