-- Keep legacy views (also used for chunk ordering) out of verified analytics.
alter table public.study_notes add column verified_views bigint not null default 0;
create function public.guard_verified_views() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if current_user not in ('postgres','service_role') then
    if tg_op='INSERT' then new.verified_views:=0;
    else new.verified_views:=old.verified_views;
    end if;
  end if;
  return new;
end $$;
revoke all on function public.guard_verified_views() from public, anon, authenticated;
create trigger guard_verified_views before insert or update on public.study_notes
for each row execute function public.guard_verified_views();

create table public.pdf_readers (
  note_id text references public.study_notes(id) on delete cascade,
  reader_id uuid not null,
  network_hash text,
  counted_at timestamptz not null default now(),
  primary key(note_id,reader_id)
);
alter table public.pdf_readers enable row level security;
revoke all on public.pdf_readers from public,anon,authenticated;
grant select,insert,update on public.pdf_readers to service_role;
create index pdf_reader_time on public.pdf_readers(reader_id,counted_at);
create index pdf_network_time on public.pdf_readers(network_hash,counted_at) where network_hash is not null;
create index pdf_network_expiry on public.pdf_readers(counted_at) where network_hash is not null;

create function public.count_pdf_reader(p_note text,p_reader uuid,p_network text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare n record;
begin
  if p_reader is null or p_network is null or p_network !~ '^[a-f0-9]{64}$' then return false; end if;
  perform pg_advisory_xact_lock(1021,hashtext(p_reader::text));
  perform pg_advisory_xact_lock(1022,hashtext(p_network));
  if exists(select from public.pdf_readers where note_id=p_note and reader_id=p_reader)
    or (select count(*) from public.pdf_readers where reader_id=p_reader and counted_at>now()-interval '1 hour')>=20
    or (select count(*) from public.pdf_readers where network_hash=p_network and counted_at>now()-interval '1 hour')>=80
    or (select count(*) from public.pdf_readers where network_hash=p_network and note_id=p_note and counted_at>now()-interval '24 hours')>=3
    then return false; end if;
  select creator_id,price into n from public.study_notes where id=p_note and moderation_status='approved'
    and category<>'_chunk' and nullif(storage_path,'') is not null and creator_id<>p_reader for update;
  if not found then return false; end if;
  if n.price is distinct from 0 and not exists(select from public.marketplace_entitlements where buyer_user_id=p_reader and note_id=p_note)
    then return false; end if;
  insert into public.pdf_readers(note_id,reader_id,network_hash) values(p_note,p_reader,p_network) on conflict do nothing;
  if not found then return false; end if;
  update public.study_notes set verified_views=verified_views+1 where id=p_note;
  update public.pdf_readers set network_hash=null where (note_id,reader_id) in
    (select note_id,reader_id from public.pdf_readers where network_hash is not null and counted_at<now()-interval '24 hours' limit 100 for update skip locked);
  return true;
end $$;
revoke all on function public.count_pdf_reader(text,uuid,text) from public,anon,authenticated;
grant execute on function public.count_pdf_reader(text,uuid,text) to service_role;
