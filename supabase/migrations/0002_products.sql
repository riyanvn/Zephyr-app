-- Master products, delivery groups, group memberships, per-group listings, and
-- product photos.
--
-- Customers have NO direct table access to products, groups, group_members or
-- group_products; they reach their groups and catalogues only through the
-- security definer jsonb RPCs in 0003_orders.sql. Only admins (public.is_admin())
-- access these tables directly.
--
-- Photos live in the public storage bucket product-photos; products.photo_path
-- is the object's path inside that bucket. Anyone may view photos by URL; only
-- the admin may list, upload, replace or delete them.

create table public.products (
  id bigint generated always as identity primary key,
  name text not null
    check (btrim(name) <> ''),
  description text,
  photo_path text,
  -- Shared physical stock across all delivery groups.
  stock int not null
    check (stock >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create function public.set_updated_at() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end
$$;

create trigger products_set_updated_at
  before update on public.products
  for each row execute function public.set_updated_at();

create table public.groups (
  id bigint generated always as identity primary key,
  name text not null
    check (btrim(name) <> ''),
  created_at timestamptz not null default now()
);

create unique index groups_name_unique_idx on public.groups (lower(btrim(name)));

create table public.group_members (
  group_id bigint not null references public.groups (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

create index group_members_user_id_idx on public.group_members (user_id);

create table public.group_products (
  group_id bigint not null references public.groups (id) on delete cascade,
  product_id bigint not null references public.products (id) on delete restrict,
  price_paise int not null
    check (price_paise >= 0),
  available boolean not null default true,
  primary key (group_id, product_id)
);

create index group_products_product_id_idx on public.group_products (product_id);

-- Grants & RLS ----------------------------------------------------------------
alter table public.products enable row level security;
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.group_products enable row level security;

revoke all on public.products, public.groups, public.group_members, public.group_products from anon, authenticated;
revoke all on sequence public.products_id_seq, public.groups_id_seq from anon, authenticated;

grant select, insert, update, delete on public.products, public.groups, public.group_products to authenticated;
-- Memberships are changed through admin_add_member / admin_remove_member so
-- signup_dismissed stays consistent.
grant select on public.group_members to authenticated;

create policy products_admin_all on public.products
  for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy groups_admin_all on public.groups
  for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy group_members_admin_select on public.group_members
  for select to authenticated
  using ((select public.is_admin()));

create policy group_products_admin_all on public.group_products
  for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

revoke execute on function public.set_updated_at() from public, anon, authenticated;

-- Photo storage ---------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('product-photos', 'product-photos', true)
on conflict (id) do nothing;

-- Listing objects is for the admin. Everyone still sees photos: the bucket is
-- public, so its public URLs are served without checking these policies.
create policy product_photos_select on storage.objects
  for select to authenticated
  using (bucket_id = 'product-photos' and (select public.is_admin()));

create policy product_photos_insert_admin on storage.objects
  for insert to authenticated
  with check (bucket_id = 'product-photos' and (select public.is_admin()));

create policy product_photos_update_admin on storage.objects
  for update to authenticated
  using (bucket_id = 'product-photos' and (select public.is_admin()))
  with check (bucket_id = 'product-photos' and (select public.is_admin()));

create policy product_photos_delete_admin on storage.objects
  for delete to authenticated
  using (bucket_id = 'product-photos' and (select public.is_admin()));
