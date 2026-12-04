-- Record the agreed 7:2 creator/platform split on verified captured gross.
-- Gateway fees and tax are separate audit fields and are never deducted from
-- either share. Existing order, buyer, entitlement, and webhook identities
-- remain the idempotency keys.
alter table public.creator_ledger
  add column if not exists gateway_tax_paise bigint not null default 0;

drop function if exists public.complete_marketplace_payment_webhook(text, text, text, bigint);
drop function if exists public.complete_marketplace_payment(text, text, uuid, bigint);

create function public.complete_marketplace_payment(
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

  -- Nearest paise, half up. Platform receives the remainder so shares always
  -- sum to the exact captured amount. For ₹9 this is ₹7 + ₹2.
  creator_share := pg_catalog.round(o.amount_paise::numeric * 7 / 9)::bigint;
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
    update public.creator_ledger
    set creator_share_paise = creator_share,
        platform_share_paise = platform_share,
        net_paise = creator_share,
        gateway_fee_paise = coalesce(p_gateway_fee_paise, gateway_fee_paise),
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

create function public.complete_marketplace_payment_webhook(
  p_event_id text,
  p_razorpay_order_id text,
  p_razorpay_payment_id text,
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
  result jsonb;
begin
  if coalesce(p_event_id, '') = '' then raise exception 'Webhook event ID is required'; end if;
  insert into public.marketplace_webhook_events(event_id, event_type, payload)
  values (p_event_id, 'payment.captured', pg_catalog.jsonb_build_object(
    'order_id', p_razorpay_order_id,
    'payment_id', p_razorpay_payment_id
  ))
  on conflict (event_id) do nothing;

  select * into o from public.marketplace_orders where razorpay_order_id = p_razorpay_order_id;
  if not found then raise exception 'Unknown order'; end if;
  select public.complete_marketplace_payment(
    p_razorpay_order_id, p_razorpay_payment_id, o.buyer_user_id,
    p_amount_paise, p_gateway_fee_paise, p_gateway_tax_paise
  ) into result;
  return result;
end;
$$;

revoke all on function public.complete_marketplace_payment(text, text, uuid, bigint, bigint, bigint)
  from public, anon, authenticated;
revoke all on function public.complete_marketplace_payment_webhook(text, text, text, bigint, bigint, bigint)
  from public, anon, authenticated;
grant execute on function public.complete_marketplace_payment(text, text, uuid, bigint, bigint, bigint)
  to service_role;
grant execute on function public.complete_marketplace_payment_webhook(text, text, text, bigint, bigint, bigint)
  to service_role;
