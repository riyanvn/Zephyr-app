-- admin_orders as one jsonb array instead of a set of rows.
--
-- The hosted Data API caps every response at max_rows (1000) rows, and that
-- includes set-returning functions called through rpc. A table-returning
-- admin_orders silently lost every order past the newest 1000, so older
-- pending orders vanished from By apartment, By product and resident
-- histories. A function returning a single jsonb value is one row, so the cap
-- never applies.
--
-- Same name, arguments, element shape and order (newest first) as before:
--   [{ id, created_at, status, total_paise, paid, refunded, refund_due,
--      customer_id, username, full_name, apartment,
--      items: [{ product_id, product_name, unit_price_paise, quantity }] }]
-- The date range is on created_at: p_from inclusive, p_to exclusive; null
-- means open. Raises P0001 not_admin for anyone but an active admin.

drop function public.admin_orders(timestamptz, timestamptz);

create function public.admin_orders(p_from timestamptz default null, p_to timestamptz default null)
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
                'username', p.username,
                'full_name', p.full_name,
                'apartment', p.apartment,
                'items', coalesce(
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
              ) order by o.created_at desc, o.id desc)
       from public.orders o
       join public.profiles p on p.id = o.customer_id
       left join public.order_admin a on a.order_id = o.id
      where (p_from is null or o.created_at >= p_from)
        and (p_to is null or o.created_at < p_to)),
    '[]'::jsonb
  );
end
$$;

revoke execute on function public.admin_orders(timestamptz, timestamptz) from public, anon;
grant execute on function public.admin_orders(timestamptz, timestamptz) to authenticated;
