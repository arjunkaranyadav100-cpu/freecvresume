-- Prevent a buyer from creating a second payable order after a capture, even
-- when the entitlement row is missing or the checkout requests race.
create or replace function public.create_marketplace_order(
  p_razorpay_order_id text,
  p_note_id text,
  p_buyer_user_id uuid,
  p_amount_paise bigint,
  p_currency text
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  product_row public.marketplace_products%rowtype;
  new_id uuid;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_buyer_user_id::text || ':' || p_note_id, 0)
  );

  select * into product_row
  from public.marketplace_products
  where id = p_note_id
    and active = true
    and delivery_ready = true
  for share;

  if not found
     or product_row.amount_paise <> p_amount_paise
     or product_row.currency <> p_currency then
    raise exception 'Product is not purchasable or amount mismatch';
  end if;

  if product_row.creator_user_id = p_buyer_user_id then
    raise exception 'Creator cannot purchase own note';
  end if;

  if exists (
    select 1
    from public.marketplace_entitlements e
    where e.buyer_user_id = p_buyer_user_id
      and e.note_id = p_note_id
  ) or exists (
    select 1
    from public.marketplace_orders o
    where o.buyer_user_id = p_buyer_user_id
      and o.note_id = p_note_id
      and o.status = 'paid'
  ) then
    raise exception 'A successful payment already exists for this buyer and note';
  end if;

  if exists (
    select 1
    from public.marketplace_orders o
    where o.buyer_user_id = p_buyer_user_id
      and o.note_id = p_note_id
      and o.status in ('created', 'failed')
  ) then
    raise exception 'A payment order is already pending for this buyer and note';
  end if;

  insert into public.marketplace_orders(
    razorpay_order_id, note_id, buyer_user_id, creator_user_id,
    amount_paise, currency
  )
  values(
    p_razorpay_order_id, p_note_id, p_buyer_user_id,
    product_row.creator_user_id, p_amount_paise, p_currency
  )
  returning id into new_id;

  return new_id;
end;
$$;

create or replace function public.complete_marketplace_payment(
  p_razorpay_order_id text,
  p_razorpay_payment_id text,
  p_buyer_user_id uuid,
  p_amount_paise bigint
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.marketplace_orders%rowtype;
  was_already_paid boolean;
begin
  select * into o
  from public.marketplace_orders
  where razorpay_order_id = p_razorpay_order_id
  for update;

  if not found
     or o.buyer_user_id <> p_buyer_user_id
     or o.amount_paise <> p_amount_paise then
    raise exception 'Order, buyer, or amount mismatch';
  end if;

  was_already_paid := o.status = 'paid';
  if not was_already_paid then
    update public.marketplace_orders
    set status = 'paid',
        razorpay_payment_id = p_razorpay_payment_id,
        paid_at = pg_catalog.now(),
        updated_at = pg_catalog.now()
    where id = o.id;
  end if;

  -- Repair a missing entitlement on a verified paid-order replay while the
  -- unique buyer/note key keeps this operation idempotent.
  insert into public.marketplace_entitlements(buyer_user_id, note_id, order_id)
  values(o.buyer_user_id, o.note_id, o.id)
  on conflict (buyer_user_id, note_id) do nothing;

  insert into public.creator_ledger(
    order_id, creator_user_id, entry_type, gross_paise, gateway_fee_paise,
    creator_share_paise, platform_share_paise, net_paise, settlement_status
  )
  values(
    o.id, o.creator_user_id, 'sale_credit', o.amount_paise, 0,
    0, 0, null, 'pending'
  )
  on conflict (order_id, entry_type) do nothing;

  if was_already_paid then
    return pg_catalog.jsonb_build_object(
      'already_paid', true,
      'order_id', o.id,
      'entitlement_granted', true
    );
  end if;

  return pg_catalog.jsonb_build_object(
    'verified', true,
    'order_id', o.id,
    'entitlement_granted', true
  );
end;
$$;

revoke all on function public.create_marketplace_order(text, text, uuid, bigint, text)
  from public, anon, authenticated;
revoke all on function public.complete_marketplace_payment(text, text, uuid, bigint)
  from public, anon, authenticated;
grant execute on function public.create_marketplace_order(text, text, uuid, bigint, text)
  to service_role;
grant execute on function public.complete_marketplace_payment(text, text, uuid, bigint)
  to service_role;
