-- Admins can place an order for a customer.
-- place_order's rules move, unchanged, into place_order_for, so a customer's own
-- order and one the admin places for them are checked by the same code.

-- Internal: it trusts p_uid, so only the two functions below may call it.
create function public.place_order_for(p_uid uuid, p_group_id bigint, p_items jsonb) returns bigint
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := p_uid;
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
revoke execute on function public.place_order_for(uuid, bigint, jsonb) from public, anon, authenticated;

create or replace function public.place_order(p_group_id bigint, p_items jsonb) returns bigint
language sql security definer
set search_path = ''
as $$
  select public.place_order_for((select auth.uid()), p_group_id, p_items)
$$;

-- The order is the customer's own in every way, and already confirmed because the
-- admin placed it.
create function public.admin_place_order(p_customer_id uuid, p_group_id bigint, p_items jsonb) returns bigint
language plpgsql security definer
set search_path = ''
as $$
declare
  v_order_id bigint;
begin
  if not public.is_admin() then
    raise exception using errcode = 'P0001', message = 'not_admin';
  end if;
  v_order_id := public.place_order_for(p_customer_id, p_group_id, p_items);
  update public.orders set confirmed_at = now() where id = v_order_id;
  return v_order_id;
end
$$;
revoke execute on function public.admin_place_order(uuid, bigint, jsonb) from public, anon;
grant execute on function public.admin_place_order(uuid, bigint, jsonb) to authenticated;
