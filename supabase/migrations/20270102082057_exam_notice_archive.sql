create table public.exam_notices (
 id text primary key check (id ~ '^[a-f0-9]{20}$'),
 slug text not null unique check (slug ~ '^[a-z0-9-]{20,96}$'),
 title text not null check (length(title) between 1 and 360),
 category text not null,
 source text not null,
 url text not null check (url like 'https://%'),
 first_seen timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
alter table public.exam_notices enable row level security;
revoke all on public.exam_notices from public, anon, authenticated, service_role;
grant select, insert, update on public.exam_notices to service_role;
create function public.exam_notice_revision() returns trigger language plpgsql set search_path='' as $$
begin
 if old.url <> new.url then raise exception 'Notice ID conflict'; end if;
 if (old.title,old.category,old.source) is not distinct from (new.title,new.category,new.source) then return null; end if;
 new.slug := old.slug;
 new.updated_at := now();
 return new;
end;
$$;
revoke all on function public.exam_notice_revision() from public,anon,authenticated;
create trigger exam_revision before update on public.exam_notices for each row execute function public.exam_notice_revision();
