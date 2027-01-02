alter table public.exam_notices
 add column article_facts jsonb not null default '{}',
 add column fact_check timestamptz,
 add column editorial boolean not null default false;
create or replace function public.exam_notice_revision() returns trigger language plpgsql set search_path='' as $$
begin
 if old.url <> new.url then raise exception 'Notice ID conflict'; end if;
 new.slug := old.slug;
 if (old.title,old.category,old.source) is distinct from (new.title,new.category,new.source) then
   new.article_facts := '{}'; new.fact_check := null;
 elsif (old.article_facts,old.editorial) is not distinct from (new.article_facts,new.editorial) then
   if old.fact_check is not distinct from new.fact_check then return null; end if;
   return new;
 end if;
 new.updated_at := now();
 return new;
end;
$$;
create table public.exam_refresh_state(
 singleton boolean primary key default true check(singleton),
 started timestamptz not null default now()
);
alter table public.exam_refresh_state enable row level security;
revoke all on public.exam_refresh_state from public,anon,authenticated;
grant select,insert,update on public.exam_refresh_state to service_role;
create function public.claim_exam_refresh() returns boolean language plpgsql set search_path='' as $$
begin
 insert into public.exam_refresh_state(singleton) values(true)
 on conflict(singleton) do update set started=now()
 where public.exam_refresh_state.started < now()-interval '4 minutes';
 return found;
end;
$$;
revoke all on function public.claim_exam_refresh() from public,anon,authenticated;
grant execute on function public.claim_exam_refresh() to service_role;
