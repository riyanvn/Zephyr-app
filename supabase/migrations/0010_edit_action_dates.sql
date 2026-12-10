-- Correcting the date of something that already happened to an order.
--
-- p_kind is 'fulfilled', 'cancelled', 'paid' or 'refunded'. The date the order
-- was placed has its own function, admin_set_order_created_at. The change is
-- kept in the history as an 'order_date' event whose note names which date.
--
-- New error message (errcode P0001): date_not_applicable.

create function public.admin_set_order_date(p_order_id bigint, p_kind text, p_at timestamptz)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_admin public.order_admin%rowtype;
  v_old timestamptz;
begin
  if not public.is_admin() then
    raise exception using errcode = 'P0001', message = 'not_admin';
  end if;
  if p_at is null or p_kind is null or p_kind not in ('fulfilled', 'cancelled', 'paid', 'refunded') then
    raise exception using errcode = 'P0001', message = 'invalid_date';
  end if;

  -- Same lock order as the other admin functions.
  select o.* into v_order from public.orders o where o.id = p_order_id for update;
  if v_order.id is null then
    raise exception using errcode = 'P0001', message = 'order_not_found';
  end if;
  select a.* into v_admin from public.order_admin a where a.order_id = p_order_id for update;

  v_old := case p_kind
    when 'fulfilled' then v_order.fulfilled_at
    when 'cancelled' then v_order.cancelled_at
    when 'paid' then v_admin.paid_at
    else v_admin.refunded_at
  end;
  if v_old is null then
    raise exception using errcode = 'P0001', message = 'date_not_applicable';
  end if;
  if v_old = p_at then
    return;
  end if;

  if p_kind in ('fulfilled', 'cancelled') then
    update public.orders
       set fulfilled_at = case when p_kind = 'fulfilled' then p_at else fulfilled_at end,
           cancelled_at = case when p_kind = 'cancelled' then p_at else cancelled_at end,
           status_changed_at = case when status = p_kind then p_at else status_changed_at end
     where id = p_order_id;
  else
    update public.order_admin
       set paid_at = case when p_kind = 'paid' then p_at else paid_at end,
           refunded_at = case when p_kind = 'refunded' then p_at else refunded_at end
     where order_id = p_order_id;
  end if;

  perform public.log_order_event(
    p_order_id, 'order_date',
    to_char(v_old at time zone 'Asia/Kolkata', 'YYYY-MM-DD'),
    to_char(p_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD'),
    initcap(p_kind) || ' date', now());
end
$$;

revoke execute on function public.admin_set_order_date(bigint, text, timestamptz) from public, anon;
grant execute on function public.admin_set_order_date(bigint, text, timestamptz) to authenticated;
