-- Products and product photos.
--
-- Every signed-in user sees shown products; the admin also sees hidden ones.
-- Only the admin (public.is_admin()) adds, edits, hides or deletes products.
-- Photos live in the public storage bucket product-photos; products.photo_path
-- is the object's path inside that bucket. Anyone may view photos by URL; only the
-- admin may list, upload, replace or delete them.

create table public.products (
  id bigint generated always as identity primary key,
  name text not null
    check (btrim(name) <> ''),
  price_paise int not null
    check (price_paise >= 0),
  description text,
  photo_path text,
  stock int not null
    check (stock >= 0),
  shown boolean not null default true,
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

-- Grants ----------------------------------------------------------------------
alter table public.products enable row level security;

-- Default privileges grant everything to anon and authenticated; take it back.
-- anon gets nothing. authenticated keeps the writes the admin needs (the admin
-- is an authenticated user too); the policies below limit them to the admin.
revoke all on public.products from anon, authenticated;
grant select, insert, update, delete on public.products to authenticated;

create policy products_select_shown_or_admin on public.products
  for select to authenticated
  using (shown or (select public.is_admin()));

create policy products_insert_admin on public.products
  for insert to authenticated
  with check ((select public.is_admin()));

create policy products_update_admin on public.products
  for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy products_delete_admin on public.products
  for delete to authenticated
  using ((select public.is_admin()));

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
