-- Serialize order reservations per buyer and note, preventing concurrent checkout calls
-- from registering multiple payable orders. Existing rows are preserved.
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
  where id = p_note_id and active = true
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
