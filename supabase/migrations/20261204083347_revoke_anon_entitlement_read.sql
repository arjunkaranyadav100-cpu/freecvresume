-- Entitlements remain readable by authenticated buyers under the existing
-- buyer_user_id = auth.uid() RLS policy and by trusted server code only.
revoke select on table public.marketplace_entitlements from anon;
