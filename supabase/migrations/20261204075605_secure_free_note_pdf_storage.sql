-- Free PDFs remain private until the creator's note is approved. Upload and
-- download are performed with short-lived signed Storage URLs from server APIs.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('notes-private', 'notes-private', false, 52428800, array['application/pdf'])
on conflict (id) do nothing;
