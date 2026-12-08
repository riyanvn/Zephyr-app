-- Orders, group catalogues, placing and cancelling.
--
-- Customers never write these tables directly, and never read products, groups,
-- or other groups' prices directly. They call the security definer jsonb RPCs
-- my_groups(), group_catalogue(p_group_id), and my_orders(), plus place_order()
-- and cancel_my_order().
--
-- Stock rules:
--   * every order belongs to one group, and charges group_products.price_paise
--     for that group at that moment;
--   * stock is shared across all groups on public.products, never goes negative,
--     and duplicate lines are merged before checking;
--   * two buyers (even in different groups) can never both take the last unit
--     (products are locked "for update" in ascending id order);
--   * customers may cancel any of their own pending orders (paid or not), even
--     if later removed from the group, returning stock exactly once.
--
-- Errors for the app are raised with errcode P0001 and one of these messages:
--   not_in_group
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
  -- restrict: a group that has orders cannot be deleted (rename it instead).
  group_id bigint not null references public.groups (id) on delete restrict,
  status text not null default 'pending'
    check (status in ('pending', 'fulfilled', 'cancelled')),
  total_paise int not null
    check (total_paise >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index orders_customer_id_idx on public.orders (customer_id);
create index orders_group_id_idx on public.orders (group_id);

create table public.order_items (
  id bigint generated always as identity primary key,
  order_id bigint not null references public.orders (id) on delete cascade,
  -- restrict: a product that has been ordered cannot be deleted (archive it instead).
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

-- my_groups -------------------------------------------------------------------
create function public.my_groups() returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select coalesce(
    (select jsonb_agg(
              jsonb_build_object('id', g.id, 'name', g.name)
              order by g.name, g.id)
       from public.group_members gm
       join public.groups g on g.id = gm.group_id
      where gm.user_id = (select auth.uid())),
    '[]'::jsonb
  )
$$;

-- group_catalogue -------------------------------------------------------------
-- Active products listed and available in p_group_id, with that group's price
-- and the shared total stock. Callers (including admins) must be members.
create function public.group_catalogue(p_group_id bigint) returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if p_group_id is null or not exists (
    select 1 from public.group_members gm
     where gm.group_id = p_group_id and gm.user_id = (select auth.uid())
  ) then
    raise exception using errcode = 'P0001', message = 'not_in_group';
  end if;

  return coalesce(
    (select jsonb_agg(
              jsonb_build_object(
                'product_id', p.id,
                'name', p.name,
                'description', p.description,
                'photo_path', p.photo_path,
                'price_paise', gp.price_paise,
                'stock', p.stock
              )
              order by p.name, p.id)
       from public.group_products gp
       join public.products p on p.id = gp.product_id
      where gp.group_id = p_group_id
        and gp.available
        and p.active),
    '[]'::jsonb
  );
end
$$;

-- place_order -----------------------------------------------------------------
-- p_items = [{"product_id": int, "quantity": int}, ...]. Any client-sent price
-- is ignored: prices come from group_products for p_group_id at this moment.
create function public.place_order(p_group_id bigint, p_items jsonb) returns bigint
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
  v_names text[] := '{}';
  v_prices int[] := '{}';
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

  if p_group_id is null or not exists (
    select 1 from public.group_members gm
     where gm.group_id = p_group_id and gm.user_id = v_uid
       for share
  ) then
    raise exception using errcode = 'P0001', message = 'not_in_group';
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

  -- Lock the products in ascending id order, then the group listings "for share"
  -- so a concurrent price/availability edit cannot split total_paise from order_items.
  perform 1 from public.products p
   where p.id = any (v_ids)
   order by p.id
     for update;

  perform 1 from public.group_products gp
   where gp.group_id = p_group_id and gp.product_id = any (v_ids)
   order by gp.product_id
     for share;

  for v_product in
    select m.product_id,
           m.quantity,
           p.name,
           p.stock,
           p.active,
           gp.price_paise,
           gp.available as gp_available
      from unnest(v_ids, v_qtys) as m (product_id, quantity)
      left join public.products p on p.id = m.product_id
      left join public.group_products gp
        on gp.group_id = p_group_id and gp.product_id = p.id
     order by m.product_id
  loop
    if v_product.name is null
       or not v_product.active
       or v_product.gp_available is distinct from true then
      raise exception using errcode = 'P0001',
        message = 'product_unavailable:' || v_product.product_id;
    end if;
    if v_product.quantity > v_product.stock then
      raise exception using errcode = 'P0001',
        message = 'insufficient_stock:' || v_product.product_id || ':' || v_product.stock;
    end if;
    v_total := v_total + v_product.quantity * v_product.price_paise;
    v_names := array_append(v_names, v_product.name);
    v_prices := array_append(v_prices, v_product.price_paise);
  end loop;

  if v_total > 2147483647 then
    raise exception using errcode = 'P0001', message = 'order_too_large';
  end if;

  update public.products p
     set stock = p.stock - m.quantity
    from unnest(v_ids, v_qtys) as m (product_id, quantity)
   where p.id = m.product_id;

  insert into public.orders (customer_id, group_id, total_paise)
  values (v_uid, p_group_id, v_total::int)
  returning id into v_order_id;

  insert into public.order_items (order_id, product_id, product_name, unit_price_paise, quantity)
  select v_order_id, m.product_id, m.product_name, m.unit_price_paise, m.quantity::int
    from unnest(v_ids, v_names, v_prices, v_qtys) as m (product_id, product_name, unit_price_paise, quantity)
   order by m.product_id;

  insert into public.order_admin (order_id) values (v_order_id);

  return v_order_id;
end
$$;

-- cancel_my_order -------------------------------------------------------------
-- The caller's own order, while pending (paid or unpaid), by an active user,
-- even if they were later removed from the group.
create function public.cancel_my_order(p_order_id bigint) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_order public.orders%rowtype;
begin
  -- Lock the order, then its payment row (same lock order as admin functions).
  select o.* into v_order from public.orders o where o.id = p_order_id for update;
  perform 1 from public.order_admin a where a.order_id = p_order_id for update;

  if v_order.id is null
     or v_order.customer_id is distinct from v_uid
     or v_order.status <> 'pending'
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
-- The caller's orders as one jsonb array, newest first. Never exposes paid or
-- refunded.
create function public.my_orders() returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select coalesce(
    (select jsonb_agg(
              jsonb_build_object(
                'id', o.id,
                'group_name', g.name,
                'status', o.status,
                'total_paise', o.total_paise,
                'created_at', o.created_at,
                'can_cancel', (
                  o.status = 'pending'
                  and coalesce((select p.active from public.profiles p where p.id = o.customer_id), false)
                ),
                'items', coalesce(
                  (select jsonb_agg(
                            jsonb_build_object(
                              'product_name', i.product_name,
                              'unit_price_paise', i.unit_price_paise,
                              'quantity', i.quantity
                            ) order by i.id)
                     from public.order_items i
                    where i.order_id = o.id),
                  '[]'::jsonb
                )
              ) order by o.created_at desc, o.id desc)
       from public.orders o
       join public.groups g on g.id = o.group_id
      where o.customer_id = (select auth.uid())),
    '[]'::jsonb
  )
$$;

revoke execute on function public.my_groups() from public, anon;
revoke execute on function public.group_catalogue(bigint) from public, anon;
revoke execute on function public.place_order(bigint, jsonb) from public, anon;
revoke execute on function public.cancel_my_order(bigint) from public, anon;
revoke execute on function public.my_orders() from public, anon;
grant execute on function public.my_groups() to authenticated;
grant execute on function public.group_catalogue(bigint) to authenticated;
grant execute on function public.place_order(bigint, jsonb) to authenticated;
grant execute on function public.cancel_my_order(bigint) to authenticated;
grant execute on function public.my_orders() to authenticated;
