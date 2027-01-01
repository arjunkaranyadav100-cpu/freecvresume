create table public.cloud_ocr_usage (
  month_start date not null,
  user_id uuid not null,
  pages integer not null check (pages between 1 and 30),
  primary key (month_start,user_id)
);
alter table public.cloud_ocr_usage enable row level security;
revoke all on table public.cloud_ocr_usage from public, anon, authenticated;
grant select, insert, update on table public.cloud_ocr_usage to service_role;
create function public.reserve_cloud_ocr_page(p_user uuid)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  v_month date := date_trunc('month', now() at time zone 'America/Los_Angeles')::date;
begin
  if p_user is null then return false; end if;
  perform pg_catalog.pg_advisory_xact_lock(845162791);
  if (select coalesce(sum(pages),0) from public.cloud_ocr_usage where month_start=v_month)>=900 then return false; end if;
  if (select coalesce(max(pages),0) from public.cloud_ocr_usage where month_start=v_month and user_id=p_user)>=30 then return false; end if;
  insert into public.cloud_ocr_usage(month_start,user_id,pages) values(v_month,p_user,1)
  on conflict(month_start,user_id) do update set pages=public.cloud_ocr_usage.pages+1;
  return true;
end;
$$;
revoke all on function public.reserve_cloud_ocr_page(uuid) from public, anon, authenticated;
grant execute on function public.reserve_cloud_ocr_page(uuid) to service_role;
