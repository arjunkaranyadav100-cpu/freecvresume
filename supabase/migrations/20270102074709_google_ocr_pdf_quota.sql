-- Previous records contained only page totals. Keep them for cost accounting.
create table public.cloud_ocr_documents (
  user_id uuid not null references auth.users(id) on delete cascade,
  month_start date not null,
  pdf_hash text not null check(pdf_hash ~ '^[0-9a-f]{64}$'),
  page_count integer not null check(page_count>0),
  completed boolean not null default false,
  reserved_until timestamptz not null,
  primary key(user_id,month_start,pdf_hash)
);
create table public.cloud_ocr_page_totals (
  billing_month date primary key,
  standard_pages bigint not null default 0,
  admin_pages bigint not null default 0
);
alter table public.cloud_ocr_documents enable row level security;
alter table public.cloud_ocr_page_totals enable row level security;
revoke all on public.cloud_ocr_documents,public.cloud_ocr_page_totals from public,anon,authenticated;
grant select,insert,update on public.cloud_ocr_documents,public.cloud_ocr_page_totals to service_role;
insert into public.cloud_ocr_page_totals
select u.month_start,sum(case when p.role='admin' then 0 else u.pages end),
sum(case when p.role='admin' then u.pages else 0 end)
from public.cloud_ocr_usage u left join public.profiles p on p.id=u.user_id group by 1;

create function public.cloud_ocr_pdf_quota(p_user uuid,p_mode text,p_hash text default null,p_pages integer default null,p_month date default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  m date:=date_trunc('month',now() at time zone 'Asia/Kolkata')::date;
  billing date:=date_trunc('month',now() at time zone 'America/Los_Angeles')::date;
  unlimited boolean;
  used integer;
  existing integer;
  allowed boolean:=true;
  reason text;
begin
  if p_user is null or p_mode is null or p_mode not in ('status','reserve','complete') then raise exception 'Invalid OCR request';end if;
  select exists(select from public.profiles where id=p_user and role='admin') into unlimited;
  if p_mode<>'status' then
    if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' or p_pages is null or p_pages<1 then raise exception 'Invalid document';end if;
    perform pg_advisory_xact_lock(37421,hashtext(p_user::text));
  end if;
  if p_mode='complete' then
    update public.cloud_ocr_documents set completed=true where user_id=p_user and month_start=p_month and pdf_hash=p_hash and page_count=p_pages;
    if not found then raise exception 'Missing OCR reservation';end if;
  end if;
  select count(*),max(page_count) filter(where pdf_hash=p_hash) into used,existing
    from public.cloud_ocr_documents where user_id=p_user and month_start=m and (completed or reserved_until>now());
  if p_mode='reserve' then
    if existing is not null and existing<>p_pages then raise exception 'Document size changed';end if;
    if not unlimited and existing is null and used>=30 then
      allowed:=false;reason:='OCR_LIMIT';
    else
      -- Independent cost guard for non-admin traffic. Never block admins on this counter.
      insert into public.cloud_ocr_page_totals as t(billing_month,standard_pages,admin_pages)
      values(billing,(not unlimited)::int,unlimited::int)
      on conflict(billing_month) do update set standard_pages=t.standard_pages+excluded.standard_pages,
        admin_pages=t.admin_pages+excluded.admin_pages where unlimited or t.standard_pages<900;
      if not found then
        allowed:=false;reason:='OCR_SITE_LIMIT';
      else
        insert into public.cloud_ocr_documents(user_id,month_start,pdf_hash,page_count,reserved_until)
        values(p_user,m,p_hash,p_pages,now()+interval '2 minutes')
        on conflict(user_id,month_start,pdf_hash) do update set reserved_until=excluded.reserved_until,page_count=excluded.page_count;
        if existing is null then used:=used+1;end if;
      end if;
    end if;
  end if;
  return jsonb_build_object('allowed',allowed,'reason',reason,'month',m,'unlimited',unlimited,'used',used,
    'limit',case when unlimited then null else 30 end,'remaining',case when unlimited then null else greatest(0,30-used) end);
end $$;
revoke all on function public.cloud_ocr_pdf_quota(uuid,text,text,integer,date) from public,anon,authenticated;
grant execute on function public.cloud_ocr_pdf_quota(uuid,text,text,integer,date) to service_role;
