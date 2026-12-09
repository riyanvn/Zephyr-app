-- Usernames: a second way to log in, next to the mobile number.
--
-- The Auth login email stays <phone>@residents.invalid. There is deliberately
-- no function that turns a username into that address or into a phone number:
-- anyone could call it and collect numbers by guessing names. Logging in with
-- a username goes through the `login` Edge Function, which checks the password
-- on the server and returns only a session.

create function public.is_valid_username(p text) returns boolean
language sql immutable
set search_path = ''
as $$
  -- At least one letter, so a username can never be read as a phone number.
  select coalesce(p ~ '^[a-z0-9][a-z0-9._-]{1,29}$' and p ~ '[a-z]', false)
$$;

alter table public.profiles add column username text;

-- Name the accounts that already exist: from their name, or user_<8 hex> when
-- the name is taken or cannot be a username.
do $$
declare
  r record;
  v_name text;
begin
  for r in select id, full_name from public.profiles order by created_at, id loop
    v_name := left(regexp_replace(lower(r.full_name), '[^a-z0-9]+', '', 'g'), 30);
    if not public.is_valid_username(v_name)
       or exists (select 1 from public.profiles p where p.username = v_name) then
      v_name := 'user_' || left(md5(r.id::text), 8);
    end if;
    update public.profiles set username = v_name where id = r.id;
  end loop;
end
$$;

alter table public.profiles
  alter column username set not null,
  add constraint profiles_username_check check (public.is_valid_username(username)),
  add constraint profiles_username_key unique (username);

-- Sign-up form check, like phone_available.
create function public.username_available(p_username text) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select public.is_valid_username(v)
     and not exists (select 1 from public.profiles p where p.username = v)
    from (select lower(btrim(coalesce(p_username, ''))) as v) n
$$;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_phone      text := public.normalize_phone(new.raw_user_meta_data ->> 'phone');
  v_full_name  text := btrim(coalesce(new.raw_user_meta_data ->> 'full_name', ''));
  v_username   text := lower(btrim(coalesce(new.raw_user_meta_data ->> 'username', '')));
  v_address    text := nullif(btrim(coalesce(new.raw_user_meta_data ->> 'address', '')), '');
  v_constraint text;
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
  if not public.is_valid_username(v_username) then
    raise exception 'invalid_username' using errcode = '22023';
  end if;

  -- role is never taken from metadata: every sign-up is a resident.
  insert into public.profiles (id, full_name, username, phone, address, role)
  values (new.id, v_full_name, v_username, v_phone, v_address, 'resident');
  return new;
exception
  when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'profiles_username_key' then
      raise exception 'username_taken' using errcode = '23505';
    end if;
    raise exception 'phone_taken' using errcode = '23505';
end
$$;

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
  if not public.is_valid_username(v_username) then
    raise exception using errcode = 'P0001', message = 'invalid_username';
  end if;

  begin
    update public.profiles set username = v_username where id = p_user_id;
  exception
    when unique_violation then
      raise exception using errcode = 'P0001', message = 'username_taken';
  end;
  if not found then
    raise exception using errcode = 'P0001', message = 'profile_not_found';
  end if;
  return v_username;
end
$$;

-- admin_customers: also returns username --------------------------------------
create or replace function public.admin_customers() returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception using errcode = 'P0001', message = 'not_admin';
  end if;

  return coalesce(
    (select jsonb_agg(
              jsonb_build_object(
                'id', p.id,
                'full_name', p.full_name,
                'username', p.username,
                'phone', p.phone,
                'address', p.address,
                'role', p.role,
                'active', p.active,
                'created_at', p.created_at,
                'groups', coalesce(
                  (select jsonb_agg(
                            jsonb_build_object('id', g.id, 'name', g.name)
                            order by g.name, g.id)
                     from public.group_members gm
                     join public.groups g on g.id = gm.group_id
                    where gm.user_id = p.id),
                  '[]'::jsonb
                ),
                'needs_group', (
                  p.role = 'resident'
                  and p.active
                  and not p.signup_dismissed
                  and not exists (
                    select 1 from public.group_members gm where gm.user_id = p.id
                  )
                )
              ) order by p.created_at desc, p.id desc)
       from public.profiles p),
    '[]'::jsonb
  );
end
$$;

-- Grants ----------------------------------------------------------------------
revoke execute on function public.username_available(text) from public;
grant execute on function public.username_available(text) to anon, authenticated;
revoke execute on function public.admin_set_username(uuid, text) from public, anon;
grant execute on function public.admin_set_username(uuid, text) to authenticated;
