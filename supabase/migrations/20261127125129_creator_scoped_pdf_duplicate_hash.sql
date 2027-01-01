alter table public.study_notes add column if not exists pdf_sha256 text;
create index if not exists study_notes_creator_pdf_sha256_idx on public.study_notes(creator_id,pdf_sha256) where pdf_sha256 is not null;
