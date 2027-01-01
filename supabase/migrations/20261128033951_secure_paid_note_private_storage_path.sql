alter table public.study_notes add column if not exists storage_path text;
comment on column public.study_notes.storage_path is 'Private Supabase Storage object path for securely delivered paid-note PDFs. Never expose as a public URL.';
