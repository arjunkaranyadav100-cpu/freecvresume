-- Supabase upsert includes conflict target and owner columns in its update list.
-- Row policies still require creator_id=auth.uid() for all creator writes.
grant update (id, creator_id) on public.study_notes to authenticated;
