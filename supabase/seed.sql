-- Local development and test data. Never run against production.
-- Users (log in by username or phone, password test-pass-1):
--   admin 9000000001 (role admin), meera 9000000002, arjun 9000000003.
-- The ids, phones, groups and products are fixed: tests/db/helpers.ts exports
-- them as SEED, SEED_PHONES, SEED_GROUPS and SEED_PRODUCTS.

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  confirmation_token, recovery_token, email_change_token_new, email_change,
  raw_app_meta_data, raw_user_meta_data
)
select
  '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated',
  u.phone || '@residents.invalid',
  extensions.crypt('test-pass-1', extensions.gen_salt('bf')), now(),
  '', '', '', '',
  '{"provider":"email","providers":["email"]}'::jsonb,
  jsonb_build_object('full_name', u.full_name, 'phone', u.phone, 'username', u.username)
from (values
  ('a0000000-0000-4000-8000-000000000001'::uuid, '9000000001', 'Admin', 'admin'),
  ('a0000000-0000-4000-8000-000000000002'::uuid, '9000000002', 'Meera Nair', 'meera'),
  ('a0000000-0000-4000-8000-000000000003'::uuid, '9000000003', 'Arjun Rao', 'arjun')
) as u (id, phone, full_name, username);

-- GoTrue signs email users in through their identity row.
insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at)
select u.id::text, u.id,
       jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
       'email', now()
from auth.users u
where u.id in (
  'a0000000-0000-4000-8000-000000000001',
  'a0000000-0000-4000-8000-000000000002',
  'a0000000-0000-4000-8000-000000000003'
);

update public.profiles set role = 'admin' where phone = '9000000001';

-- Groups: North (meera), South (arjun, meera).
insert into public.groups (id, name)
overriding system value
values
  (1, 'North'),
  (2, 'South');

select setval(pg_get_serial_sequence('public.groups', 'id'), (select max(id) from public.groups));

insert into public.group_members (group_id, user_id)
values
  (1, 'a0000000-0000-4000-8000-000000000002'),
  (2, 'a0000000-0000-4000-8000-000000000002'),
  (2, 'a0000000-0000-4000-8000-000000000003');

-- Master products (shared stock across groups).
insert into public.products (id, name, description, stock, active)
overriding system value
values
  (1, 'Mango pickle', 'Homemade, 500 g jar', 20, true),
  (2, 'Lime pickle', 'Tart, 250 g', 1, true),
  (3, 'Archived jam', 'Small batch, 250 g', 10, false);

select setval(pg_get_serial_sequence('public.products', 'id'), (select max(id) from public.products));

-- Per-group listings (prices in paise):
--   North: Mango ₹120, Lime ₹80
--   South: Mango ₹130 (Lime not listed)
insert into public.group_products (group_id, product_id, price_paise, available)
values
  (1, 1, 12000, true),
  (1, 2, 8000, true),
  (2, 1, 13000, true);
