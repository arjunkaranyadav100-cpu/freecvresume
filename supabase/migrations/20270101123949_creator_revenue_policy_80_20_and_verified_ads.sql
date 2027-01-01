-- New order policy only; existing orders and ledger entries retain their recorded shares.
alter table public.marketplace_orders
  add column revenue_split_policy text not null default 'legacy_7_2'
    check (revenue_split_policy in ('legacy_7_2', 'creator_80_platform_20'));
alter table public.marketplace_orders
  alter column revenue_split_policy set default 'creator_80_platform_20';

create function public.creator_share_80(gross_paise bigint)
returns bigint language sql immutable strict security invoker set search_path = ''
as $$ select pg_catalog.round(gross_paise::numeric * 4 / 5)::bigint $$;
revoke all on function public.creator_share_80(bigint) from public, anon, authenticated;
grant execute on function public.creator_share_80(bigint) to service_role;

create or replace function public.complete_marketplace_payment(
  p_razorpay_order_id text,
  p_razorpay_payment_id text,
  p_buyer_user_id uuid,
  p_amount_paise bigint,
  p_gateway_fee_paise bigint default null,
  p_gateway_tax_paise bigint default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.marketplace_orders%rowtype;
  existing_credit public.creator_ledger%rowtype;
  was_already_paid boolean;
  creator_share bigint;
  platform_share bigint;
begin
  if coalesce(p_razorpay_order_id, '') = ''
     or coalesce(p_razorpay_payment_id, '') = ''
     or p_amount_paise is null or p_amount_paise <= 0
     or p_gateway_fee_paise < 0 or p_gateway_tax_paise < 0 then
    raise exception 'Invalid captured payment details';
  end if;

  select * into o
  from public.marketplace_orders
  where razorpay_order_id = p_razorpay_order_id
  for update;

  if not found or o.buyer_user_id <> p_buyer_user_id or o.amount_paise <> p_amount_paise then
    raise exception 'Order, buyer, or amount mismatch';
  end if;
  if o.status in ('failed', 'refunded', 'partially_refunded') then
    raise exception 'Order cannot be completed from its current state';
  end if;
  if o.status = 'paid' and o.razorpay_payment_id is not null
     and o.razorpay_payment_id <> p_razorpay_payment_id then
    raise exception 'Captured payment does not match the paid order';
  end if;

  was_already_paid := o.status = 'paid';
  if not was_already_paid or o.razorpay_payment_id is null then
    update public.marketplace_orders
    set status = 'paid',
        razorpay_payment_id = p_razorpay_payment_id,
        paid_at = coalesce(paid_at, pg_catalog.now()),
        updated_at = pg_catalog.now()
    where id = o.id;
  end if;

  insert into public.marketplace_entitlements(buyer_user_id, note_id, order_id)
  values(o.buyer_user_id, o.note_id, o.id)
  on conflict (buyer_user_id, note_id) do nothing;

  -- Preserve the policy at order creation; the platform receives the remainder.
  creator_share := case when o.revenue_split_policy = 'creator_80_platform_20'
    then public.creator_share_80(o.amount_paise)
    else pg_catalog.round(o.amount_paise::numeric * 7 / 9)::bigint end;
  platform_share := o.amount_paise - creator_share;

  select * into existing_credit
  from public.creator_ledger
  where order_id = o.id and entry_type = 'sale_credit'
  for update;

  if found then
    if existing_credit.creator_user_id <> o.creator_user_id
       or existing_credit.gross_paise <> o.amount_paise then
      raise exception 'Existing creator ledger entry does not match the paid order';
    end if;
    -- Replay must not silently recalculate the historical allocation.
    creator_share := existing_credit.creator_share_paise;
    platform_share := existing_credit.platform_share_paise;
    update public.creator_ledger
    set gateway_fee_paise = coalesce(p_gateway_fee_paise, gateway_fee_paise),
        gateway_tax_paise = coalesce(p_gateway_tax_paise, gateway_tax_paise)
    where id = existing_credit.id;
  else
    insert into public.creator_ledger(
      order_id, creator_user_id, entry_type, gross_paise, gateway_fee_paise,
      gateway_tax_paise, creator_share_paise, platform_share_paise, net_paise,
      settlement_status
    ) values (
      o.id, o.creator_user_id, 'sale_credit', o.amount_paise,
      coalesce(p_gateway_fee_paise, 0), coalesce(p_gateway_tax_paise, 0),
      creator_share, platform_share, creator_share, 'pending'
    );
  end if;

  return pg_catalog.jsonb_build_object(
    'verified', true,
    'already_paid', was_already_paid,
    'order_id', o.id,
    'entitlement_granted', true,
    'creator_share_paise', creator_share,
    'platform_share_paise', platform_share
  );
end;
$$;

-- Only backend reconciliation of actual Google reports can create these rows.
-- One verified INR monthly allocation per canonical free-note URL; no view-based balances.
-- Report references must point to reconciled source evidence. No report is imported here.
create table public.verified_note_ad_revenue (
  note_id text not null,
  creator_user_id uuid not null,
  report_month date not null check (extract(day from report_month) = 1),
  report_reference text not null check (length(trim(report_reference)) > 0),
  gross_paise bigint not null check (gross_paise >= 0),
  creator_share_paise bigint generated always as (pg_catalog.round(gross_paise::numeric / 2)::bigint) stored,
  platform_share_paise bigint generated always as (gross_paise - pg_catalog.round(gross_paise::numeric / 2)::bigint) stored,
  verified_at timestamptz not null default now(),
  primary key (note_id, report_month)
);
alter table public.verified_note_ad_revenue enable row level security;
revoke all on public.verified_note_ad_revenue from public, anon, authenticated, service_role;
grant select, insert, update on public.verified_note_ad_revenue to service_role;
create index verified_note_ad_revenue_creator_idx on public.verified_note_ad_revenue (creator_user_id);

-- Verify attribution to an approved, stored free note on import. Rows may be
-- corrected by a trusted reconciler, but cannot be moved to another creator.
create function public.validate_verified_note_ad_revenue()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and (new.creator_user_id <> old.creator_user_id
    or new.note_id <> old.note_id or new.report_month <> old.report_month) then
    raise exception 'Verified allocation identity cannot be changed';
  end if;
  if tg_op = 'INSERT' and not exists (
    select 1 from public.study_notes n where n.id = new.note_id
      and n.creator_id = new.creator_user_id and n.price = 0
      and n.moderation_status = 'approved' and n.storage_path is not null
      and n.id ~ '^custom-note-[A-Za-z0-9-]{8,100}$'
  ) then
    raise exception 'Verified revenue must belong to an approved free PDF';
  end if;
  return new;
end;
$$;
revoke all on function public.validate_verified_note_ad_revenue() from public, anon, authenticated;
grant execute on function public.validate_verified_note_ad_revenue() to service_role;
create trigger validate_verified_note_ad_revenue before insert or update on public.verified_note_ad_revenue
for each row execute function public.validate_verified_note_ad_revenue();

create function public.creator_verified_ad_summary(p_creator_user_id uuid)
returns jsonb language sql stable security invoker set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'total_paise', coalesce(sum(earnings), 0),
    'notes', coalesce(pg_catalog.jsonb_object_agg(note_id, earnings), '{}'::jsonb)
  ) from (
    select note_id, sum(creator_share_paise) as earnings
    from public.verified_note_ad_revenue where creator_user_id = p_creator_user_id
    group by note_id
  ) n;
$$;
revoke all on function public.creator_verified_ad_summary(uuid) from public, anon, authenticated;
grant execute on function public.creator_verified_ad_summary(uuid) to service_role;

revoke all on function public.complete_marketplace_payment(text, text, uuid, bigint, bigint, bigint)
  from public, anon, authenticated;
grant execute on function public.complete_marketplace_payment(text, text, uuid, bigint, bigint, bigint)
  to service_role;
