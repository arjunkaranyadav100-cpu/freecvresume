create table if not exists public.copyright_reports (
 id uuid primary key default gen_random_uuid(),
 note_id text not null,
 note_title text not null,
 reporter_email text,
 reason text not null,
 details text,
 status text not null default 'pending' check (status in ('pending','reviewing','resolved','dismissed','takedown')),
 admin_note text,
 created_at timestamptz not null default now(),
 reviewed_at timestamptz,
 reviewed_by uuid references auth.users(id)
);
alter table public.copyright_reports enable row level security;
drop policy if exists "Public can submit copyright reports" on public.copyright_reports;
drop policy if exists "Admins read copyright reports" on public.copyright_reports;
drop policy if exists "Admins update copyright reports" on public.copyright_reports;
create policy "Public can submit copyright reports" on public.copyright_reports for insert to anon,authenticated
with check (length(trim(note_id)) between 1 and 200 and length(trim(note_title)) between 1 and 250 and length(trim(reason)) between 3 and 80 and (details is null or length(details)<=3000));
create policy "Admins read copyright reports" on public.copyright_reports for select to authenticated using (public.is_profile_admin());
create policy "Admins update copyright reports" on public.copyright_reports for update to authenticated using (public.is_profile_admin()) with check (public.is_profile_admin());
grant insert on public.copyright_reports to anon,authenticated;
grant select,update on public.copyright_reports to authenticated;
revoke all on public.copyright_reports from anon;
grant insert on public.copyright_reports to anon;
