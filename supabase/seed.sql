-- Local development and test data. Never run against production.
-- Users (log in by phone, password test-pass-1):
--   admin 9000000001 (role admin), meera 9000000002, arjun 9000000003.
-- The ids and phones are fixed: tests/db/helpers.ts exports them as SEED and
-- SEED_PHONES.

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
  jsonb_build_object('full_name', u.full_name, 'phone', u.phone)
from (values
  ('a0000000-0000-4000-8000-000000000001'::uuid, '9000000001', 'Admin'),
  ('a0000000-0000-4000-8000-000000000002'::uuid, '9000000002', 'Meera Nair'),
  ('a0000000-0000-4000-8000-000000000003'::uuid, '9000000003', 'Arjun Rao')
) as u (id, phone, full_name);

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

-- Products (prices in paise). Fixed ids: tests/db/helpers.ts exports them as
-- SEED_PRODUCTS. Mango Pickle has plenty of stock, Coconut Chutney has 1 left,
-- Banana Chips is hidden.
insert into public.products (id, name, price_paise, description, stock, shown)
overriding system value
values
  (1, 'Mango Pickle', 18000, 'Homemade, 500 g jar', 20, true),
  (2, 'Coconut Chutney', 9050, 'Fresh, 250 g', 1, true),
  (3, 'Banana Chips', 12000, 'Kerala style, 200 g', 10, false);

select setval(pg_get_serial_sequence('public.products', 'id'), (select max(id) from public.products));
