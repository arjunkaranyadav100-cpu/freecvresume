-- Keep creator uploads and legacy free-note chunks, but reserve approval and private object metadata for server-side admin APIs.
alter table public.study_notes
  alter column moderation_status set default 'pending';

drop policy if exists "Study notes: authenticated creator insert own" on public.study_notes;
create policy "Study notes: authenticated creator insert own pending or chunk"
on public.study_notes
for insert
to authenticated
with check (
  creator_id = (select auth.uid())
  and storage_path is null
  and moderated_at is null
  and moderated_by is null
  and (
    (category = '_chunk' and moderation_status = 'approved')
    or
    (category <> '_chunk' and moderation_status = 'pending')
  )
);

drop policy if exists "Study notes: owner or admin update" on public.study_notes;
create policy "Study notes: creator update own pending or chunks"
on public.study_notes
for update
to authenticated
using (
  creator_id = (select auth.uid())
  and (
    (category = '_chunk' and moderation_status = 'approved')
    or
    (category <> '_chunk' and moderation_status = 'pending')
  )
)
with check (
  creator_id = (select auth.uid())
  and storage_path is null
  and moderated_at is null
  and moderated_by is null
  and (
    (category = '_chunk' and moderation_status = 'approved')
    or
    (category <> '_chunk' and moderation_status = 'pending')
  )
);

drop policy if exists "Study notes: creator delete own chunks" on public.study_notes;
create policy "Study notes: creator delete own chunks"
on public.study_notes
for delete
to authenticated
using (
  creator_id = (select auth.uid())
  and category = '_chunk'
);

-- Remove broad client write grants. Re-grant only the columns used by the
-- creator note draft and legacy PDF chunk uploader. Private path and moderation
-- audit fields are server-managed only.
revoke insert, update, delete on public.study_notes from anon;
revoke insert, update on public.study_notes from authenticated;
grant insert (
  id, title, category, subject, language, badge, price, creator, upi, content,
  url, views, sales, rating, creator_id, moderation_status, pdf_sha256
) on public.study_notes to authenticated;
grant update (
  title, category, subject, language, badge, price, creator, upi, content,
  url, views, sales, rating, moderation_status, pdf_sha256
) on public.study_notes to authenticated;
grant delete on public.study_notes to authenticated;
