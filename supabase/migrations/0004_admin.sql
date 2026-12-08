-- Admin functions for orders and profiles.
--
-- Every function here is security definer and starts by checking
-- public.is_admin() (an active profile with role admin); anyone else gets
-- not_admin. They hold the admin side of the stock rules (design spec 7.4):
--   * moving an order into cancelled returns its stock exactly once;
--   * moving it out of cancelled takes the stock again, or is refused whole
--     if any product is short;
--   * pending <-> completed, and setting the current status again, touch
--     nothing.
-- Locks are always taken in the same order as place_order and
-- cancel_my_order: the order row, then its order_admin row, then products in
-- ascending id. Two of these calls on the same order run one after the other,
-- and none of them can deadlock with a resident's call.
--
-- refunded only means something on a paid, cancelled order. It is reset to
-- false whenever paid is cleared or the order leaves cancelled, so "refund
-- due" (cancelled and paid and not refunded) is always accurate.
--
-- Errors for the app are raised with errcode P0001 and one of these messages:
--   not_admin
--   order_not_found
--   profile_not_found
--   invalid_status
--   invalid_flag
--   invalid_role
--   invalid_full_name
--   invalid_apartment
--   insufficient_stock:<product_id>:<available>
--   refund_not_applicable
--   last_admin

-- admin_set_status ------------------------------------------------------------
create function public.admin_set_status(p_order_id bigint, p_status text) returns void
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
  if p_status is null or p_status not in ('pending', 'completed', 'cancelled') then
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

  -- pending <-> completed: stock is untouched.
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
        message = 'insufficient_stock:' || v_short.product_id || ':' || v_short.stock;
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

-- admin_set_paid --------------------------------------------------------------
-- Clearing paid also clears refunded.
create function public.admin_set_paid(p_order_id bigint, p_paid boolean) returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception using errcode = 'P0001', message = 'not_admin';
  end if;
  if p_paid is null then
    raise exception using errcode = 'P0001', message = 'invalid_flag';
  end if;

  perform 1 from public.orders o where o.id = p_order_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'order_not_found';
  end if;

  update public.order_admin a
     set paid = p_paid,
         refunded = a.refunded and p_paid
   where a.order_id = p_order_id
     and (a.paid is distinct from p_paid or (a.refunded and not p_paid));
end
$$;

-- admin_set_refunded ----------------------------------------------------------
-- Only on an order that is cancelled and paid, in either direction.
create function public.admin_set_refunded(p_order_id bigint, p_refunded boolean) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_status text;
  v_paid boolean;
begin
  if not public.is_admin() then
    raise exception using errcode = 'P0001', message = 'not_admin';
  end if;
  if p_refunded is null then
    raise exception using errcode = 'P0001', message = 'invalid_flag';
  end if;

  select o.status into v_status from public.orders o where o.id = p_order_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'order_not_found';
  end if;
  select a.paid into v_paid from public.order_admin a where a.order_id = p_order_id for update;

  if v_status <> 'cancelled' or v_paid is distinct from true then
    raise exception using errcode = 'P0001', message = 'refund_not_applicable';
  end if;

  update public.order_admin a
     set refunded = p_refunded
   where a.order_id = p_order_id
     and a.refunded is distinct from p_refunded;
end
$$;

-- admin_update_profile --------------------------------------------------------
-- Name and apartment only. Username, password and active state change through
-- the admin-users Edge Function, which also updates Supabase Auth.
create function public.admin_update_profile(p_user_id uuid, p_full_name text, p_apartment text)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_full_name text := btrim(coalesce(p_full_name, ''));
  v_apartment text := public.normalize_apartment(p_apartment);
begin
  if not public.is_admin() then
    raise exception using errcode = 'P0001', message = 'not_admin';
  end if;
  if v_full_name = '' then
    raise exception using errcode = 'P0001', message = 'invalid_full_name';
  end if;
  if v_apartment = '' then
    raise exception using errcode = 'P0001', message = 'invalid_apartment';
  end if;

  update public.profiles
     set full_name = v_full_name,
         apartment = v_apartment
   where id = p_user_id;
  if not found then
    raise exception using errcode = 'P0001', message = 'profile_not_found';
  end if;
end
$$;

-- admin_set_role --------------------------------------------------------------
-- Refuses with last_admin if the change would leave no active admin.
create function public.admin_set_role(p_user_id uuid, p_role text) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_role text;
  v_active boolean;
begin
  if not public.is_admin() then
    raise exception using errcode = 'P0001', message = 'not_admin';
  end if;
  if p_role is null or p_role not in ('resident', 'admin') then
    raise exception using errcode = 'P0001', message = 'invalid_role';
  end if;

  -- Lock every active admin in id order, then the target. Two admins demoting
  -- each other at the same moment run one after the other, and the second
  -- one counts the admins the first one left.
  perform 1 from public.profiles p
   where p.role = 'admin' and p.active
   order by p.id
     for update;

  -- The caller may have been demoted while we waited for those locks.
  if not public.is_admin() then
    raise exception using errcode = 'P0001', message = 'not_admin';
  end if;

  select p.role, p.active into v_role, v_active
    from public.profiles p where p.id = p_user_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'profile_not_found';
  end if;

  if v_role = p_role then
    return;
  end if;

  if v_role = 'admin' and v_active and not exists (
    select 1 from public.profiles p
     where p.role = 'admin' and p.active and p.id <> p_user_id
  ) then
    raise exception using errcode = 'P0001', message = 'last_admin';
  end if;

  update public.profiles set role = p_role where id = p_user_id;
end
$$;

-- admin_orders ----------------------------------------------------------------
-- Every order, newest first, with the resident and payment details. The date
-- range is on created_at: p_from inclusive, p_to exclusive; null means open.
create function public.admin_orders(p_from timestamptz default null, p_to timestamptz default null)
returns table (
  id bigint,
  created_at timestamptz,
  status text,
  total_paise int,
  paid boolean,
  refunded boolean,
  refund_due boolean,
  customer_id uuid,
  username text,
  full_name text,
  apartment text,
  items jsonb
)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception using errcode = 'P0001', message = 'not_admin';
  end if;

  return query
  select
    o.id,
    o.created_at,
    o.status,
    o.total_paise,
    coalesce(a.paid, false),
    coalesce(a.refunded, false),
    o.status = 'cancelled' and coalesce(a.paid, false) and not coalesce(a.refunded, false),
    o.customer_id,
    p.username,
    p.full_name,
    p.apartment,
    coalesce(
      (select jsonb_agg(
                jsonb_build_object(
                  'product_id', i.product_id,
                  'product_name', i.product_name,
                  'unit_price_paise', i.unit_price_paise,
                  'quantity', i.quantity
                ) order by i.id)
         from public.order_items i
        where i.order_id = o.id),
      '[]'::jsonb
    )
  from public.orders o
  join public.profiles p on p.id = o.customer_id
  left join public.order_admin a on a.order_id = o.id
  where (p_from is null or o.created_at >= p_from)
    and (p_to is null or o.created_at < p_to)
  order by o.created_at desc, o.id desc;
end
$$;

-- Grants ----------------------------------------------------------------------
revoke execute on function public.admin_set_status(bigint, text) from public, anon;
revoke execute on function public.admin_set_paid(bigint, boolean) from public, anon;
revoke execute on function public.admin_set_refunded(bigint, boolean) from public, anon;
revoke execute on function public.admin_update_profile(uuid, text, text) from public, anon;
revoke execute on function public.admin_set_role(uuid, text) from public, anon;
revoke execute on function public.admin_orders(timestamptz, timestamptz) from public, anon;
grant execute on function public.admin_set_status(bigint, text) to authenticated;
grant execute on function public.admin_set_paid(bigint, boolean) to authenticated;
grant execute on function public.admin_set_refunded(bigint, boolean) to authenticated;
grant execute on function public.admin_update_profile(uuid, text, text) to authenticated;
grant execute on function public.admin_set_role(uuid, text) to authenticated;
grant execute on function public.admin_orders(timestamptz, timestamptz) to authenticated;
