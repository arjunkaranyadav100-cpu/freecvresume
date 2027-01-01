-- Enforce duplicate PDFs by creator and verified SHA-256 only.
-- Different creators may upload the same bytes; distinct files are not
-- rejected based on titles, topics, subjects, categories, or note content.
create unique index if not exists study_notes_creator_pdf_sha256_unique
  on public.study_notes (creator_id, lower(trim(pdf_sha256)))
  where creator_id is not null
    and pdf_sha256 ~* '^[a-f0-9]{64}$';

-- Public readers can see approved notes without executing an admin helper.
-- Signed-in creators can also see their own notes, and admins use the helper.
drop policy if exists "Study notes: public read approved" on public.study_notes;
create policy "Study notes: public read approved"
  on public.study_notes
  for select
  to anon
  using (moderation_status = 'approved');

create policy "Study notes: authenticated read own or approved"
  on public.study_notes
  for select
  to authenticated
  using (
    moderation_status = 'approved'
    or creator_id = (select auth.uid())
    or public.is_profile_admin()
  );

-- This SECURITY DEFINER helper is only needed by authenticated policy checks
-- and trusted server code. It is not a public RPC.
revoke execute on function public.is_profile_admin() from public, anon;
grant execute on function public.is_profile_admin() to authenticated, service_role;
