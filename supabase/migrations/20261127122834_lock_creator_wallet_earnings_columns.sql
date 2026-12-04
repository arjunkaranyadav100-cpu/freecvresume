revoke update on public.creator_wallets from authenticated;
grant update (creator_name) on public.creator_wallets to authenticated;
revoke insert on public.payout_requests from authenticated;
revoke update on public.payout_requests from authenticated;
grant update (status, payout_reference, processed_at) on public.payout_requests to authenticated;
