-- A creator's payout destination is independent of legacy wallets keyed by UPI.
create table public.creator_payout_profiles (
 creator_id uuid primary key references auth.users(id) on delete cascade,
 upi text not null check (length(upi)<=128 and upi ~ '^[a-z0-9._-]{2,}@[a-z0-9]{2,}$'),
 updated_at timestamptz not null default now()
);
alter table public.creator_payout_profiles enable row level security;
revoke all on public.creator_payout_profiles from public, anon, authenticated;
revoke insert,update,delete,truncate,trigger,references on public.payout_requests,public.creator_wallets from public,anon,authenticated;
alter table public.payout_requests add column settlement_reference text,add column reviewed_by uuid,add column paid_by uuid;
create unique index payout_open_once on public.payout_requests(creator_id) where status in ('pending','approved');
create unique index payout_paid_once on public.payout_requests(lower(trim(payout_reference))) where status='paid';

-- Only this private calculation can decide how much can be submitted for review.
create function public.fcv_reviewable_paise(p_id uuid) returns bigint
language sql stable security invoker set search_path='' as $$
 select greatest(0,
 coalesce((select sum(case
   when l.entry_type='refund_debit' then -abs(coalesce(l.net_paise,l.creator_share_paise))
   when l.entry_type='adjustment' then least(0,l.net_paise)
   when l.entry_type='sale_credit' and o.status='paid' and o.currency='INR'
    and o.razorpay_payment_id like 'pay_%' and o.buyer_user_id<>p_id
    and o.note_id not like 'custom-note-fcvtest-%'
    and l.settlement_status in ('pending','reconciled')
    then least(l.net_paise,l.creator_share_paise,o.amount_paise)
   else 0 end) from public.creator_ledger l join public.marketplace_orders o on o.id=l.order_id
   where l.creator_user_id=p_id and o.creator_user_id=p_id),0)
 +coalesce((select sum(creator_share_paise) from public.verified_note_ad_revenue where creator_user_id=p_id and verified_at is not null),0)
 -coalesce((select sum(round(amount*100)) from public.payout_requests where creator_id=p_id and status='paid'),0))::bigint
$$;
revoke all on function public.fcv_reviewable_paise(uuid) from public,anon,authenticated;

create function public.fcv_payout(p_action text default 'status',p_upi text default null,p_expected bigint default null,p_request bigint default null,p_reference text default null,p_actor uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid(); owner_id uuid:=actor; dest text; available bigint;
 rec public.payout_requests%rowtype; ref text:=trim(p_reference); open_request boolean;
begin
 if actor is null or not exists(select 1 from auth.users where id=actor and email_confirmed_at is not null and not is_anonymous) then
  raise exception 'Sign in with a verified email first.';
 end if;
 if p_action in ('save','request') and p_actor is distinct from actor then raise exception 'Sign in again.'; end if;
 if p_action in ('approved','rejected','paid') then
  if public.is_profile_admin() is not true then raise exception 'Admin required.'; end if;
  select creator_id into strict owner_id from public.payout_requests where id=p_request;
  if owner_id=actor then raise exception 'Another admin must review your request.'; end if;
 elsif p_action is null or p_action not in ('status','save','request') then raise exception 'Invalid action.'; end if;
 perform pg_advisory_xact_lock(711,hashtext(owner_id::text));
 select upi into dest from public.creator_payout_profiles where creator_id=owner_id;
 select * into rec from public.payout_requests where creator_id=owner_id order by id desc limit 1 for update;
 open_request:=coalesce(rec.status in ('pending','approved'),false);
 available:=public.fcv_reviewable_paise(owner_id);
 if p_action='save' then
  if open_request then raise exception 'UPI cannot change during a withdrawal.'; end if;
  dest:=lower(trim(p_upi));
  if dest is null or length(dest)>128 or dest !~ '^[a-z0-9._-]{2,}@[a-z0-9]{2,}$' then raise exception 'Check your UPI ID.'; end if;
  insert into public.creator_payout_profiles(creator_id,upi) values(actor,dest)
   on conflict(creator_id) do update set upi=excluded.upi,updated_at=now();
 elsif p_action='request' then
  if open_request then raise exception 'A withdrawal is already in review.'; end if;
  if dest is null or dest is distinct from p_upi then raise exception 'Save and confirm your UPI ID first.'; end if;
  if available<=0 or available is distinct from p_expected then raise exception 'Balance changed. Reopen the wallet.'; end if;
  insert into public.payout_requests(creator_id,upi,amount,status) values(actor,dest,available/100.0,'pending') returning * into rec;
  open_request:=true;
 elsif p_action in ('approved','rejected','paid') then
  if not open_request or rec.id is distinct from p_request then raise exception 'Request is closed.'; end if;
  if p_action<>'rejected' then
   if rec.amount<=0 or rec.amount*100>available or rec.upi is distinct from dest then raise exception 'Recheck the earnings and UPI.'; end if;
   if ref is null or length(ref) not between 6 and 100 or ref !~ '^[a-zA-Z0-9._:/ -]+$' then raise exception 'Enter a valid reference.'; end if;
  end if;
  if p_action='approved' and rec.status='pending' then
    update public.payout_requests set status='approved',settlement_reference=ref,reviewed_by=actor,processed_at=now() where id=p_request;
  elsif p_action='paid' and rec.status='approved' and rec.settlement_reference is not null and rec.reviewed_by=actor then
    if lower(ref)=lower(rec.settlement_reference) then raise exception 'Enter the separate payout transaction reference.'; end if;
    update public.payout_requests set status='paid',payout_reference=ref,paid_by=actor,processed_at=now() where id=p_request;
  elsif p_action='rejected' and rec.status='pending' then
    update public.payout_requests set status='rejected',reviewed_by=actor,processed_at=now() where id=p_request;
  else raise exception 'Invalid payout transition.'; end if;
  return jsonb_build_object('status',p_action);
 end if;
 return jsonb_build_object('upi',dest,'reviewable_paise',case when open_request then 0 else available end,
 'open',open_request,'latest_status',rec.status,'latest_amount',rec.amount,'latest_id',rec.id,'reference',rec.payout_reference);
end $$;
revoke all on function public.fcv_payout(text,text,bigint,bigint,text,uuid) from public,anon,authenticated;
grant execute on function public.fcv_payout(text,text,bigint,bigint,text,uuid) to authenticated;
