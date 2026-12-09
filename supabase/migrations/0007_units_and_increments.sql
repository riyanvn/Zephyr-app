-- Units of measurement and decimal quantities.
--
-- Every product is sold in a unit ('kg', 'numbers', ...) in steps of
-- products.increment (0.25 kg, 1 piece). Stock and ordered quantities become
-- numeric(12, 3). Existing products and order lines become 'numbers' in steps
-- of 1, which is exactly how they behaved before.
--
-- unit_presets only fills the admin's product form; products keep their own
-- unit and increment, so editing a preset never changes a product.

create table public.unit_presets (
  id bigint generated always as identity primary key,
  unit text not null
    check (unit = btrim(unit) and unit <> '' and char_length(unit) <= 20),
  increment numeric(12, 3) not null
    check (increment > 0)
);

create unique index unit_presets_unit_increment_idx on public.unit_presets (lower(unit), increment);

insert into public.unit_presets (unit, increment) values ('kg', 0.25), ('numbers', 1);

alter table public.unit_presets enable row level security;
revoke all on public.unit_presets from anon, authenticated;
revoke all on sequence public.unit_presets_id_seq from anon, authenticated;
grant select, insert, update, delete on public.unit_presets to authenticated;

create policy unit_presets_admin_all on public.unit_presets
  for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

alter table public.products
  alter column stock type numeric(12, 3),
  add column unit text not null default 'numbers'
    check (unit = btrim(unit) and unit <> '' and char_length(unit) <= 20),
  add column increment numeric(12, 3) not null default 1
    check (increment > 0);

alter table public.order_items
  alter column quantity type numeric(12, 3),
  add column unit text not null default 'numbers';

-- group_catalogue: also returns unit and increment ----------------------------
create or replace function public.group_catalogue(p_group_id bigint) returns jsonb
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
                'stock', p.stock,
                'unit', p.unit,
                'increment', p.increment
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

-- place_order: decimal quantities ---------------------------------------------
-- p_items = [{"product_id": int, "quantity": number}, ...]. A quantity has at
-- most 3 decimals and, after duplicate lines are merged, must be a multiple of
-- the product's increment. Each line costs round(quantity * price_paise).
create or replace function public.place_order(p_group_id bigint, p_items jsonb) returns bigint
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
  v_qtys numeric[];
  v_names text[] := '{}';
  v_units text[] := '{}';
  v_prices int[] := '{}';
  v_product record;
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
  -- numbers: ids whole, quantities positive with at most 3 decimals.
  for v_line in select e from jsonb_array_elements(p_items) as e loop
    v_qty := case when jsonb_typeof(v_line) = 'object' then v_line -> 'quantity' end;
    v_pid := case when jsonb_typeof(v_line) = 'object' then v_line -> 'product_id' end;
    v_n := case when jsonb_typeof(v_qty) = 'number' then (v_qty #>> '{}')::numeric end;
    if v_n is null or v_n <= 0 or v_n <> round(v_n, 3) or v_n > 999999999 then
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
             sum((e ->> 'quantity')::numeric) as quantity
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
           p.unit,
           p.increment,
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
    if mod(v_product.quantity, v_product.increment) <> 0 then
      raise exception using errcode = 'P0001', message = 'invalid_quantity';
    end if;
    if v_product.quantity > v_product.stock then
      raise exception using errcode = 'P0001',
        message = 'insufficient_stock:' || v_product.product_id || ':' || trim_scale(v_product.stock);
    end if;
    v_total := v_total + round(v_product.quantity * v_product.price_paise);
    v_names := array_append(v_names, v_product.name);
    v_units := array_append(v_units, v_product.unit);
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

  insert into public.order_items (order_id, product_id, product_name, unit, unit_price_paise, quantity)
  select v_order_id, m.product_id, m.product_name, m.unit, m.unit_price_paise, m.quantity
    from unnest(v_ids, v_names, v_units, v_prices, v_qtys)
         as m (product_id, product_name, unit, unit_price_paise, quantity)
   order by m.product_id;

  insert into public.order_admin (order_id) values (v_order_id);

  return v_order_id;
end
$$;

-- my_orders: items carry their unit -------------------------------------------
create or replace function public.my_orders() returns jsonb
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
                              'unit', i.unit,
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

-- admin_set_status: same rules; the shortage message drops trailing zeros -----
create or replace function public.admin_set_status(p_order_id bigint, p_status text) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_status text;
  v_short record;
begin
  if not public.is_admin() then
    raise exception using errcode = 'P0001', message = 'not_admin';
  end if;
  if p_status is null or p_status not in ('pending', 'fulfilled', 'cancelled') then
    raise exception using errcode = 'P0001', message = 'invalid_status';
  end if;

  select o.status into v_status from public.orders o where o.id = p_order_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'order_not_found';
  end if;
  perform 1 from public.order_admin a where a.order_id = p_order_id for update;

  -- Same status again: nothing to do, and no stock moves.
  if v_status = p_status then
    return;
  end if;

  -- pending <-> fulfilled: stock is untouched.
  if v_status <> 'cancelled' and p_status <> 'cancelled' then
    update public.orders set status = p_status where id = p_order_id;
    return;
  end if;

  perform 1 from public.products p
   where p.id in (select i.product_id from public.order_items i where i.order_id = p_order_id)
   order by p.id
     for update;

  if p_status = 'cancelled' then
    -- Into cancelled: give the stock back.
    update public.products p
       set stock = p.stock + i.quantity
      from (
        select oi.product_id, sum(oi.quantity) as quantity
          from public.order_items oi
         where oi.order_id = p_order_id
         group by oi.product_id
      ) i
     where p.id = i.product_id;
  else
    -- Out of cancelled: take the stock again, or refuse the whole move.
    select i.product_id, p.stock into v_short
      from (
        select oi.product_id, sum(oi.quantity) as quantity
          from public.order_items oi
         where oi.order_id = p_order_id
         group by oi.product_id
      ) i
      join public.products p on p.id = i.product_id
     where i.quantity > p.stock
     order by i.product_id
     limit 1;
    if found then
      raise exception using errcode = 'P0001',
        message = 'insufficient_stock:' || v_short.product_id || ':' || trim_scale(v_short.stock);
    end if;

    update public.products p
       set stock = p.stock - i.quantity
      from (
        select oi.product_id, sum(oi.quantity) as quantity
          from public.order_items oi
         where oi.order_id = p_order_id
         group by oi.product_id
      ) i
     where p.id = i.product_id;

    update public.order_admin set refunded = false
     where order_id = p_order_id and refunded;
  end if;

  update public.orders set status = p_status where id = p_order_id;
end
$$;

-- admin_orders: items carry their unit ----------------------------------------
create or replace function public.admin_orders(p_from timestamptz default null, p_to timestamptz default null)
returns jsonb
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
                'id', o.id,
                'created_at', o.created_at,
                'status', o.status,
                'total_paise', o.total_paise,
                'paid', coalesce(a.paid, false),
                'refunded', coalesce(a.refunded, false),
                'refund_due', o.status = 'cancelled' and coalesce(a.paid, false) and not coalesce(a.refunded, false),
                'customer_id', o.customer_id,
                'full_name', p.full_name,
                'phone', p.phone,
                'group_id', o.group_id,
                'group_name', g.name,
                'items', coalesce(
                  (select jsonb_agg(
                            jsonb_build_object(
                              'product_id', i.product_id,
                              'product_name', i.product_name,
                              'unit', i.unit,
                              'unit_price_paise', i.unit_price_paise,
                              'quantity', i.quantity
                            ) order by i.id)
                     from public.order_items i
                    where i.order_id = o.id),
                  '[]'::jsonb
                )
              ) order by o.created_at desc, o.id desc)
       from public.orders o
       join public.profiles p on p.id = o.customer_id
       join public.groups g on g.id = o.group_id
       left join public.order_admin a on a.order_id = o.id
      where (p_from is null or o.created_at >= p_from)
        and (p_to is null or o.created_at < p_to)),
    '[]'::jsonb
  );
end
$$;
