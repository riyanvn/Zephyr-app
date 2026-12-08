-- Profiles, sign-up and username rules.
--
-- Residents sign up through Supabase Auth with
--   email    = <username>@residents.invalid (built by usernameToEmail())
--   metadata = { username, full_name, apartment }
-- and the on_auth_user_created trigger creates their profile. Residents can
-- read their own profile and nothing else; only the admin (or the service
-- role, from the admin-users Edge Function) changes profiles.

-- Apartment numbers: uppercase, spaces and hyphens removed ("4 b", "4-B" -> "4B").
create function public.normalize_apartment(p text) returns text
language sql immutable
set search_path = ''
as $$
  select upper(regexp_replace(coalesce(p, ''), '[[:space:]-]+', '', 'g'))
$$;

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique
    check (username ~ '^[a-z0-9_]{3,20}$'),
  full_name text not null
    check (btrim(full_name) <> ''),
  apartment text not null
    check (apartment <> '' and apartment = public.normalize_apartment(apartment)),
  role text not null default 'resident'
    check (role in ('resident', 'admin')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- True if the caller has an active admin profile. Security definer so the
-- profiles policy below can call it without recursing into its own RLS.
create function public.is_admin() returns boolean
language sql stable security definer
set search_path = ''
as $$
  select coalesce(
    (select p.role = 'admin' and p.active
       from public.profiles p
      where p.id = auth.uid()),
    false
  )
$$;

-- Sign-up form check. Case- and space-insensitive; an invalid username is
-- never available.
create function public.username_available(p_username text) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select lower(btrim(coalesce(p_username, ''))) ~ '^[a-z0-9_]{3,20}$'
     and not exists (
       select 1 from public.profiles p
        where p.username = lower(btrim(p_username))
     )
$$;

create function public.handle_new_user() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_username  text := lower(btrim(coalesce(new.raw_user_meta_data ->> 'username', '')));
  v_full_name text := btrim(coalesce(new.raw_user_meta_data ->> 'full_name', ''));
  v_apartment text := public.normalize_apartment(new.raw_user_meta_data ->> 'apartment');
begin
  if v_username !~ '^[a-z0-9_]{3,20}$' then
    raise exception 'invalid username' using errcode = '22023';
  end if;
  if lower(coalesce(new.email, '')) <> v_username || '@residents.invalid' then
    raise exception 'email must be the internal email of the username' using errcode = '22023';
  end if;
  if v_full_name = '' then
    raise exception 'full name is required' using errcode = '22023';
  end if;
  if v_apartment = '' then
    raise exception 'apartment is required' using errcode = '22023';
  end if;

  -- role is never taken from metadata: every sign-up is a resident.
  insert into public.profiles (id, username, full_name, apartment, role)
  values (new.id, v_username, v_full_name, v_apartment, 'resident');
  return new;
exception
  when unique_violation then
    raise exception 'username_taken' using errcode = '23505';
end
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Grants ----------------------------------------------------------------------
alter table public.profiles enable row level security;

-- Default privileges grant everything to anon and authenticated; take it back.
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;

create policy profiles_select_own_or_admin on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or (select public.is_admin()));

revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.username_available(text) from public;
grant execute on function public.username_available(text) to anon, authenticated;
revoke execute on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated;
