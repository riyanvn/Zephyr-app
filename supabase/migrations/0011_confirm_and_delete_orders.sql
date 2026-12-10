-- Confirming and deleting orders.
--   confirmed_at: the admin's acknowledgement, shown to the customer. It locks
--     nothing: status, quantities, payment and cancellation work as before.
--   admin_delete_order: removes an order for good from the app, keeping a copy
--     in deleted_orders that only the database owner can read.

alter table public.orders add column confirmed_at timestamptz;

create function public.admin_confirm_order(p_order_id bigint) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_status text;
begin
  if not public.is_admin() then
    raise exception using errcode = 'P0001', message = 'not_admin';
  end if;
  select o.status into v_status from public.orders o where o.id = p_order_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'order_not_found';
  end if;
  if v_status = 'cancelled' then
    raise exception using errcode = 'P0001', message = 'invalid_status';
  end if;
  update public.orders set confirmed_at = now() where id = p_order_id and confirmed_at is null;
end
$$;

create table public.deleted_orders (
  id bigint generated always as identity primary key,
  order_id bigint not null,
  deleted_at timestamptz not null default now(),
  deleted_by uuid,
  snapshot jsonb not null
);
alter table public.deleted_orders enable row level security;
revoke all on public.deleted_orders from anon, authenticated;
revoke all on sequence public.deleted_orders_id_seq from anon, authenticated;

create function public.admin_delete_order(p_order_id bigint) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_status text;
begin
  if not public.is_admin() then
    raise exception using errcode = 'P0001', message = 'not_admin';
  end if;
  -- Same lock order as the other order functions: order, payment row, products.
  select o.status into v_status from public.orders o where o.id = p_order_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'order_not_found';
  end if;
  perform 1 from public.order_admin a where a.order_id = p_order_id for update;

  insert into public.deleted_orders (order_id, deleted_by, snapshot)
  select o.id, auth.uid(), jsonb_build_object(
           'order', to_jsonb(o),
           'items', coalesce((select jsonb_agg(to_jsonb(i) order by i.id)
                                from public.order_items i where i.order_id = o.id), '[]'::jsonb),
           'payment', (select to_jsonb(a) from public.order_admin a where a.order_id = o.id),
           'events', coalesce((select jsonb_agg(to_jsonb(e) order by e.id)
                                 from public.order_events e where e.order_id = o.id), '[]'::jsonb))
    from public.orders o
   where o.id = p_order_id;

  -- Only a pending order still holds stock: a fulfilled one was delivered, and
  -- cancelling already gave its stock back.
  if v_status = 'pending' then
    perform 1 from public.products p
     where p.id in (select i.product_id from public.order_items i where i.order_id = p_order_id)
     order by p.id
       for update;

    update public.products p
       set stock = p.stock + i.quantity
      from (
        select oi.product_id, sum(least(oi.quantity, oi.reserved_quantity)) as quantity
          from public.order_items oi
         where oi.order_id = p_order_id
         group by oi.product_id
      ) i
     where p.id = i.product_id;
  end if;

  delete from public.orders where id = p_order_id;
end
$$;

-- The order lists, now with confirmed_at ---------------------------------------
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
                'confirmed_at', o.confirmed_at,
                'status_changed_at', o.status_changed_at,
                'fulfilled_at', o.fulfilled_at,
                'cancelled_at', o.cancelled_at,
                'total_paise', o.total_paise,
                'paid', coalesce(a.paid, false),
                'paid_at', a.paid_at,
                'paid_paise', coalesce(a.paid_paise, 0),
                -- "refunded" means nothing is owed any more.
                'refunded', coalesce(a.refunded, false) and m.owed = 0,
                'refunded_at', a.refunded_at,
                'refunded_paise', coalesce(a.refunded_paise, 0),
                'refund_due', m.owed > 0,
                'refund_amount_paise', m.owed,
                'customer_id', o.customer_id,
                'username', p.username,
                'full_name', p.full_name,
                'phone', p.phone,
                'group_id', o.group_id,
                'group_name', g.name,
                'items', coalesce(
                  (select jsonb_agg(
                            jsonb_build_object(
                              'id', i.id,
                              'product_id', i.product_id,
                              'product_name', i.product_name,
                              'unit', i.unit,
                              'unit_price_paise', i.unit_price_paise,
                              'quantity', i.quantity
                            ) order by i.id)
                     from public.order_items i
                    where i.order_id = o.id),
                  '[]'::jsonb
                ),
                'events', coalesce(
                  (select jsonb_agg(
                            jsonb_build_object(
                              'event_type', e.event_type,
                              'from_value', e.from_value,
                              'to_value', e.to_value,
                              'note', e.note,
                              'event_at', e.event_at
                            ) order by e.id)
                     from public.order_events e
                    where e.order_id = o.id),
                  '[]'::jsonb
                )
              ) order by o.created_at desc, o.id desc)
       from public.orders o
       join public.profiles p on p.id = o.customer_id
       join public.groups g on g.id = o.group_id
       left join public.order_admin a on a.order_id = o.id
       cross join lateral (
         select public.refund_owed(o.status, o.total_paise, a.paid, a.paid_paise, a.refunded_paise) as owed
       ) m
      where (p_from is null or o.created_at >= p_from)
        and (p_to is null or o.created_at < p_to)),
    '[]'::jsonb
  );
end
$$;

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
                'confirmed_at', o.confirmed_at,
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

revoke execute on function public.admin_confirm_order(bigint) from public, anon;
revoke execute on function public.admin_delete_order(bigint) from public, anon;
grant execute on function public.admin_confirm_order(bigint) to authenticated;
grant execute on function public.admin_delete_order(bigint) to authenticated;
