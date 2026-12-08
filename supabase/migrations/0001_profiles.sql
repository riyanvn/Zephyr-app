-- Profiles, sign-up and phone rules.
--
-- Customers sign up through Supabase Auth with
--   email    = <10-digit phone>@residents.invalid (built by phoneToEmail())
--   metadata = { full_name, phone, address? }
-- and the on_auth_user_created trigger creates their profile. Customers can
-- read their own profile and nothing else; only the admin (or the service
-- role, from the admin-users Edge Function) changes profiles.

-- Indian mobile numbers, stored as 10 digits. Strips spaces, dashes and
-- brackets, then one leading +91, 91 (only when 12 digits remain) or 0 (only
-- when 11 remain). Null when the rest is not ^[6-9][0-9]{9}$.
-- normalizePhone() in src/lib/auth.ts is the same rule; tests/phone-cases.ts
-- checks both against one table.
create function public.normalize_phone(p text) returns text
language sql immutable
set search_path = ''
as $$
  select case when v ~ '^[6-9][0-9]{9}$' then v end
    from (select case
                   when s like '+91%' then substr(s, 4)
                   when s ~ '^91[0-9]{10}$' then substr(s, 3)
                   when s ~ '^0[0-9]{10}$' then substr(s, 2)
                   else s
                 end as v
            from (select regexp_replace(coalesce(p, ''), E'[ \\t\\n\\r\\v\\f()-]+', '', 'g') as s) raw
         ) stripped
$$;

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null
    check (btrim(full_name) <> ''),
  phone text not null unique
    check (phone ~ '^[6-9][0-9]{9}$'),
  -- Free text; null when not given.
  address text
    check (btrim(address) <> ''),
  role text not null default 'resident'
    check (role in ('resident', 'admin')),
  active boolean not null default true,
  -- The admin dismissed this customer from the new sign-up alert.
  signup_dismissed boolean not null default false,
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

-- Sign-up form check. Any format normalize_phone accepts; an invalid phone
-- is never available.
create function public.phone_available(p_phone text) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select v is not null
     and not exists (select 1 from public.profiles p where p.phone = v)
    from (select public.normalize_phone(p_phone) as v) n
$$;

create function public.handle_new_user() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_phone     text := public.normalize_phone(new.raw_user_meta_data ->> 'phone');
  v_full_name text := btrim(coalesce(new.raw_user_meta_data ->> 'full_name', ''));
  v_address   text := nullif(btrim(coalesce(new.raw_user_meta_data ->> 'address', '')), '');
begin
  if v_phone is null then
    raise exception 'invalid_phone' using errcode = '22023';
  end if;
  if lower(coalesce(new.email, '')) <> v_phone || '@residents.invalid' then
    raise exception 'email must be the internal email of the phone' using errcode = '22023';
  end if;
  if v_full_name = '' then
    raise exception 'full name is required' using errcode = '22023';
  end if;

  -- role is never taken from metadata: every sign-up is a resident.
  insert into public.profiles (id, full_name, phone, address, role)
  values (new.id, v_full_name, v_phone, v_address, 'resident');
  return new;
exception
  when unique_violation then
    raise exception 'phone_taken' using errcode = '23505';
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
revoke execute on function public.phone_available(text) from public;
grant execute on function public.phone_available(text) to anon, authenticated;
revoke execute on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated;
