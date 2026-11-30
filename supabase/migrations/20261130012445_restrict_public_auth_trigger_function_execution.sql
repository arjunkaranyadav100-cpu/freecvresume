revoke execute on function public.handle_new_auth_user() from public, anon, authenticated;
revoke execute on function public.is_profile_admin() from public, anon;
grant execute on function public.is_profile_admin() to authenticated;
