-- Orders: placing and cancelling.
--
-- Residents never write these tables directly. They place and cancel orders
-- only through the security definer functions below, which hold the stock
-- rules (design spec 7.4):
--   * stock never goes negative; duplicate lines are merged before checking;
--   * two buyers can never both take the last unit (products are locked
--     "for update", always in ascending id order so orders cannot deadlock);
--   * cancelling returns stock exactly once (the order row is locked and must
--     still be pending).
-- paid and refunded live only in order_admin, which only the admin can read.
-- Nobody writes order_admin directly: the admin changes paid and refunded
-- through admin_set_paid and admin_set_refunded (0004_admin.sql), which keep
-- refunded consistent with paid and status.
-- Residents see their orders through my_orders(), which exposes can_cancel
-- and nothing about payment.
--
-- Errors for the app are raised with errcode P0001 and one of these messages:
--   insufficient_stock:<product_id>:<available>
--   product_unavailable:<product_id>
--   invalid_quantity
--   account_inactive
--   empty_order
--   order_too_large
--   not_cancellable

create table public.orders (
  id bigint generated always as identity primary key,
  customer_id uuid not null references public.profiles (id),
  status text not null default 'pending'
    check (status in ('pending', 'completed', 'cancelled')),
  total_paise int not null
    check (total_paise >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index orders_customer_id_idx on public.orders (customer_id);

create table public.order_items (
  id bigint generated always as identity primary key,
  order_id bigint not null references public.orders (id) on delete cascade,
  -- restrict: a product that has been ordered cannot be deleted (hide it instead).
  product_id bigint not null references public.products (id) on delete restrict,
  product_name text not null,
  unit_price_paise int not null
    check (unit_price_paise >= 0),
  quantity int not null
    check (quantity > 0)
);

create index order_items_order_id_idx on public.order_items (order_id);
create index order_items_product_id_idx on public.order_items (product_id);

create table public.order_admin (
  order_id bigint primary key references public.orders (id) on delete cascade,
  paid boolean not null default false,
  refunded boolean not null default false,
  updated_at timestamptz not null default now()
);

create trigger orders_set_updated_at
  before update on public.orders
  for each row execute function public.set_updated_at();

create trigger order_admin_set_updated_at
  before update on public.order_admin
  for each row execute function public.set_updated_at();

-- Grants ----------------------------------------------------------------------
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.order_admin enable row level security;

-- Default privileges grant everything to anon and authenticated; take it back.
-- All three tables are read-only for clients (residents read their own
-- orders and items, the admin reads everything). Every change goes through
-- the security definer functions.
revoke all on public.orders, public.order_items, public.order_admin from anon, authenticated;
revoke all on sequence public.orders_id_seq, public.order_items_id_seq from anon, authenticated;
grant select on public.orders, public.order_items, public.order_admin to authenticated;

create policy orders_select_own_or_admin on public.orders
  for select to authenticated
  using (customer_id = (select auth.uid()) or (select public.is_admin()));

create policy order_items_select_own_or_admin on public.order_items
  for select to authenticated
  using (
    exists (
      select 1 from public.orders o
       where o.id = order_id
         and o.customer_id = (select auth.uid())
    )
    or (select public.is_admin())
  );

create policy order_admin_select_admin on public.order_admin
  for select to authenticated
  using ((select public.is_admin()));

-- place_order -----------------------------------------------------------------
-- p_items = [{"product_id": int, "quantity": int}, ...]. Any other keys (such
-- as a price) are ignored: names and prices come from products. Returns the
-- new order id.
create function public.place_order(p_items jsonb) returns bigint
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_line jsonb;
  v_pid jsonb;
  v_qty jsonb;
  v_n numeric;
  v_ids bigint[];
  v_qtys bigint[];
  v_product record;
  -- numeric: a sum of int x int lines can pass even bigint.
  v_total numeric := 0;
  v_order_id bigint;
begin
  -- "for share" so a deactivation by the admin cannot slip in while we run.
  if not coalesce(
    (select p.active from public.profiles p where p.id = v_uid for share),
    false
  ) then
    raise exception using errcode = 'P0001', message = 'account_inactive';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception using errcode = 'P0001', message = 'empty_order';
  end if;

  -- Validate every line before touching anything. Both values must be JSON
  -- numbers that are whole and positive ("2", 1.5, 0 and -1 are refused).
  for v_line in select e from jsonb_array_elements(p_items) as e loop
    v_qty := case when jsonb_typeof(v_line) = 'object' then v_line -> 'quantity' end;
    v_pid := case when jsonb_typeof(v_line) = 'object' then v_line -> 'product_id' end;
    v_n := case when jsonb_typeof(v_qty) = 'number' then (v_qty #>> '{}')::numeric end;
    if v_n is null or v_n <= 0 or v_n <> trunc(v_n) or v_n > 2147483647 then
      raise exception using errcode = 'P0001', message = 'invalid_quantity';
    end if;
    v_n := case when jsonb_typeof(v_pid) = 'number' then (v_pid #>> '{}')::numeric end;
    if v_n is null or v_n <= 0 or v_n <> trunc(v_n) or v_n > 9223372036854775807 then
      raise exception using errcode = 'P0001',
        message = 'product_unavailable:' || coalesce(v_pid #>> '{}', '');
    end if;
  end loop;

  -- Merge lines for the same product, so stock is checked against the total.
  select array_agg(m.product_id order by m.product_id),
         array_agg(m.quantity order by m.product_id)
    into v_ids, v_qtys
    from (
      select (e ->> 'product_id')::numeric::bigint as product_id,
             sum((e ->> 'quantity')::numeric)::bigint as quantity
        from jsonb_array_elements(p_items) as e
       group by 1
    ) m;

  -- Lock the products in ascending id order. A concurrent order for the same
  -- product waits here and then sees the stock this order leaves.
  perform 1 from public.products p
   where p.id = any (v_ids)
   order by p.id
     for update;

  for v_product in
    select m.product_id, m.quantity, p.name, p.price_paise, p.stock, p.shown
      from unnest(v_ids, v_qtys) as m (product_id, quantity)
      left join public.products p on p.id = m.product_id
     order by m.product_id
  loop
    if v_product.name is null or not v_product.shown then
      raise exception using errcode = 'P0001',
        message = 'product_unavailable:' || v_product.product_id;
    end if;
    if v_product.quantity > v_product.stock then
      raise exception using errcode = 'P0001',
        message = 'insufficient_stock:' || v_product.product_id || ':' || v_product.stock;
    end if;
    v_total := v_total + v_product.quantity * v_product.price_paise;
  end loop;

  if v_total > 2147483647 then
    raise exception using errcode = 'P0001', message = 'order_too_large';
  end if;

  update public.products p
     set stock = p.stock - m.quantity
    from unnest(v_ids, v_qtys) as m (product_id, quantity)
   where p.id = m.product_id;

  insert into public.orders (customer_id, total_paise)
  values (v_uid, v_total::int)
  returning id into v_order_id;

  insert into public.order_items (order_id, product_id, product_name, unit_price_paise, quantity)
  select v_order_id, p.id, p.name, p.price_paise, m.quantity::int
    from unnest(v_ids, v_qtys) as m (product_id, quantity)
    join public.products p on p.id = m.product_id
   order by p.id;

  insert into public.order_admin (order_id) values (v_order_id);

  return v_order_id;
end
$$;

-- cancel_my_order -------------------------------------------------------------
-- The caller's own order, while pending and not paid, by an active resident.
-- Every refusal is the same neutral not_cancellable, which says nothing about
-- payment or whether the order exists.
create function public.cancel_my_order(p_order_id bigint) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_order public.orders%rowtype;
  v_paid boolean;
begin
  -- Lock the order, then its payment row: an admin marking it paid at the
  -- same moment either finishes first (and we see paid) or waits for us.
  select o.* into v_order from public.orders o where o.id = p_order_id for update;
  select a.paid into v_paid from public.order_admin a where a.order_id = p_order_id for update;

  if v_order.id is null
     or v_order.customer_id is distinct from v_uid
     or v_order.status <> 'pending'
     or v_paid is distinct from false
     or not coalesce(
       (select p.active from public.profiles p where p.id = v_uid for share),
       false
     ) then
    raise exception using errcode = 'P0001', message = 'not_cancellable';
  end if;

  update public.orders set status = 'cancelled' where id = p_order_id;

  perform 1 from public.products p
   where p.id in (select i.product_id from public.order_items i where i.order_id = p_order_id)
   order by p.id
     for update;

  update public.products p
     set stock = p.stock + i.quantity
    from (
      select oi.product_id, sum(oi.quantity) as quantity
        from public.order_items oi
       where oi.order_id = p_order_id
       group by oi.product_id
    ) i
   where p.id = i.product_id;
end
$$;

-- my_orders -------------------------------------------------------------------
-- The caller's orders, newest first. Never exposes paid or refunded.
create function public.my_orders()
returns table (
  id bigint,
  status text,
  total_paise int,
  created_at timestamptz,
  can_cancel boolean,
  items jsonb
)
language sql stable security definer
set search_path = ''
as $$
  select
    o.id,
    o.status,
    o.total_paise,
    o.created_at,
    o.status = 'pending'
      and coalesce(a.paid = false, false)
      and coalesce((select p.active from public.profiles p where p.id = o.customer_id), false)
      as can_cancel,
    coalesce(
      (select jsonb_agg(
                jsonb_build_object(
                  'product_name', i.product_name,
                  'unit_price_paise', i.unit_price_paise,
                  'quantity', i.quantity
                ) order by i.id)
         from public.order_items i
        where i.order_id = o.id),
      '[]'::jsonb
    ) as items
  from public.orders o
  left join public.order_admin a on a.order_id = o.id
  where o.customer_id = (select auth.uid())
  order by o.created_at desc, o.id desc
$$;

revoke execute on function public.place_order(jsonb) from public, anon;
revoke execute on function public.cancel_my_order(bigint) from public, anon;
revoke execute on function public.my_orders() from public, anon;
grant execute on function public.place_order(jsonb) to authenticated;
grant execute on function public.cancel_my_order(bigint) to authenticated;
grant execute on function public.my_orders() to authenticated;
