do $migration$
declare bucket_row storage.buckets%rowtype;
begin
  select * into bucket_row
  from storage.buckets
  where id = 'paid-notes-private'
  for update;

  if not found then
    raise exception 'Required bucket paid-notes-private is missing';
  end if;

  if bucket_row.public is distinct from false
     or bucket_row.file_size_limit is distinct from 52428800
     or bucket_row.allowed_mime_types is distinct from array['application/pdf']::text[] then
    update storage.buckets
    set public = false,
        file_size_limit = 52428800,
        allowed_mime_types = array['application/pdf']::text[]
    where id = 'paid-notes-private';
  end if;
end
$migration$;
