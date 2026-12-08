-- Account changes made by an admin: username and active state.
--
-- These are called by the admin-users Edge Function with the caller's own
-- JWT, so the admin check is the same is_admin() as everywhere else. The
-- function then updates Supabase Auth with the service key (the login email
-- for a new username, the ban for an inactive account). Passwords change in
-- Auth only and have no function here.
--
-- The login email of every account is <profiles.username>@residents.invalid.
-- The trigger at the end keeps it that way: any change of auth.users.email to
-- something else is refused, including a resident calling
-- supabase.auth.updateUser({ email }). So a username change writes the
-- profile first and the auth email second.
--
-- Errors for the app are raised with errcode P0001 and one of these messages:
--   not_admin
--   invalid_username
--   username_taken
--   invalid_flag
--   profile_not_found
--   cannot_deactivate_self
--   last_admin
--   email_must_match_username   (from the auth.users trigger)

-- admin_set_username ----------------------------------------------------------
-- Same rules as sign-up: trimmed, lowercased, ^[a-z0-9_]{3,20}$, unique.
-- Returns the stored username.
create function public.admin_set_username(p_user_id uuid, p_username text) returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  v_username text := lower(btrim(coalesce(p_username, '')));
begin
  if not public.is_admin() then
    raise exception using errcode = 'P0001', message = 'not_admin';
  end if;
  if v_username !~ '^[a-z0-9_]{3,20}$' then
    raise exception using errcode = 'P0001', message = 'invalid_username';
  end if;

  perform 1 from public.profiles p where p.id = p_user_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'profile_not_found';
  end if;

  if exists (
    select 1 from public.profiles p where p.username = v_username and p.id <> p_user_id
  ) then
    raise exception using errcode = 'P0001', message = 'username_taken';
  end if;

  begin
    update public.profiles set username = v_username where id = p_user_id;
  exception
    -- Someone else took it between the check and the update.
    when unique_violation then
      raise exception using errcode = 'P0001', message = 'username_taken';
  end;

  return v_username;
end
$$;

-- admin_set_active ------------------------------------------------------------
-- An admin cannot deactivate themselves (cannot_deactivate_self): the ban
-- would follow at once, and if it failed the Edge Function could not undo the
-- change as a caller who is no longer an admin. Since the caller is then
-- always another active admin, last_admin cannot normally fire here; it stays
-- as a guard.
create function public.admin_set_active(p_user_id uuid, p_active boolean) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_role text;
  v_active boolean;
begin
  if not public.is_admin() then
    raise exception using errcode = 'P0001', message = 'not_admin';
  end if;
  if p_active is null then
    raise exception using errcode = 'P0001', message = 'invalid_flag';
  end if;
  if not p_active and p_user_id = (select auth.uid()) then
    raise exception using errcode = 'P0001', message = 'cannot_deactivate_self';
  end if;

  if not p_active then
    -- Same locks as admin_set_role: every active admin in id order. A
    -- deactivation and a demotion running at once go one after the other,
    -- and the second one counts the admins the first one left.
    perform 1 from public.profiles p
     where p.role = 'admin' and p.active
     order by p.id
       for update;

    -- The caller may have lost admin rights while we waited for those locks.
    if not public.is_admin() then
      raise exception using errcode = 'P0001', message = 'not_admin';
    end if;
  end if;

  select p.role, p.active into v_role, v_active
    from public.profiles p where p.id = p_user_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'profile_not_found';
  end if;

  if v_active = p_active then
    return;
  end if;

  if not p_active and v_role = 'admin' and not exists (
    select 1 from public.profiles p
     where p.role = 'admin' and p.active and p.id <> p_user_id
  ) then
    raise exception using errcode = 'P0001', message = 'last_admin';
  end if;

  update public.profiles set active = p_active where id = p_user_id;
end
$$;

-- Login email follows the username --------------------------------------------
-- Security definer because GoTrue's database role cannot read public.profiles.
create function public.enforce_email_matches_username() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.email is null or lower(new.email) is distinct from (
    select p.username || '@residents.invalid' from public.profiles p where p.id = new.id
  ) then
    raise exception using errcode = 'P0001', message = 'email_must_match_username';
  end if;
  return new;
end
$$;

create trigger on_auth_user_email_change
  before update of email on auth.users
  for each row
  when (new.email is distinct from old.email)
  execute function public.enforce_email_matches_username();

-- Grants ----------------------------------------------------------------------
revoke execute on function public.enforce_email_matches_username() from public, anon, authenticated;
revoke execute on function public.admin_set_username(uuid, text) from public, anon;
revoke execute on function public.admin_set_active(uuid, boolean) from public, anon;
grant execute on function public.admin_set_username(uuid, text) to authenticated;
grant execute on function public.admin_set_active(uuid, boolean) to authenticated;
