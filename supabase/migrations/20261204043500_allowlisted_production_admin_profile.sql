-- Production admin bootstrap: only the explicitly allowlisted owner email receives admin role.
-- The user must still sign up through Supabase Auth on Production; no password is copied from Preview.
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  insert into public.profiles (id, display_name, role)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    case
      when lower(coalesce(new.email, '')) = 'arjunkaranyadav100@gmail.com' then 'admin'
      else 'creator'
    end
  )
  on conflict (id) do update
    set role = case
      when lower(coalesce(new.email, '')) = 'arjunkaranyadav100@gmail.com' then 'admin'
      else public.profiles.role
    end;
  return new;
end;
$function$;
