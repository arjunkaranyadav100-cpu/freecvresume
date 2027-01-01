alter table public.creator_wallets
  add column if not exists creator_id uuid references auth.users(id) on delete cascade;
alter table public.payout_requests
  add column if not exists creator_id uuid references auth.users(id) on delete cascade,
  add column if not exists payout_reference text,
  add column if not exists processed_at timestamptz;

drop policy if exists "Public all creator_wallets" on public.creator_wallets;
drop policy if exists "Creator reads own wallet" on public.creator_wallets;
drop policy if exists "Creator inserts own wallet" on public.creator_wallets;
drop policy if exists "Creator updates own wallet" on public.creator_wallets;
create policy "Creator reads own wallet" on public.creator_wallets for select to authenticated
using (creator_id=auth.uid() or public.is_profile_admin());
create policy "Creator inserts own wallet" on public.creator_wallets for insert to authenticated
with check (creator_id=auth.uid() or public.is_profile_admin());
create policy "Creator updates own wallet" on public.creator_wallets for update to authenticated
using (creator_id=auth.uid() or public.is_profile_admin())
with check (creator_id=auth.uid() or public.is_profile_admin());

drop policy if exists "Public all payout_requests" on public.payout_requests;
drop policy if exists "Creator reads own payout requests" on public.payout_requests;
drop policy if exists "Creator inserts own payout requests" on public.payout_requests;
drop policy if exists "Admin manages payout requests" on public.payout_requests;
create policy "Creator reads own payout requests" on public.payout_requests for select to authenticated
using (creator_id=auth.uid() or public.is_profile_admin());
create policy "Creator inserts own payout requests" on public.payout_requests for insert to authenticated
with check (creator_id=auth.uid() and status='pending');
create policy "Admin manages payout requests" on public.payout_requests for update to authenticated
using (public.is_profile_admin()) with check (public.is_profile_admin());

grant select,insert,update on public.creator_wallets to authenticated;
grant select,insert on public.payout_requests to authenticated;
grant update on public.payout_requests to authenticated;
revoke all on public.creator_wallets from anon;
revoke all on public.payout_requests from anon;
