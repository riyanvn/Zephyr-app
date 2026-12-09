-- Admin quantity edits, refunds for reduced orders, order and status dates, and
-- a history of every change.
--
-- Money: order_admin.paid_paise is what the customer paid (the total at the time
-- the order was marked paid) and refunded_paise is what has been sent back.
-- A refund is due when more is held than the order is now worth.
--
-- Stock: editing a quantity never changes products.stock. Cancelling returns
-- at most what was taken when the order was placed (reserved_quantity), so an
-- edit never reaches stock through a later cancel either.
--
-- New error messages (errcode P0001): order_cancelled, invalid_date.

-- Columns ---------------------------------------------------------------------
alter table public.orders
  add column status_changed_at timestamptz not null default now(),
  add column fulfilled_at timestamptz,
  add column cancelled_at timestamptz;

alter table public.order_admin
  add column paid_at timestamptz,
  add column refunded_at timestamptz,
  add column paid_paise int not null default 0 check (paid_paise >= 0),
  add column refunded_paise int not null default 0 check (refunded_paise >= 0),
  -- so unticking "Refunded" undoes the latest refund only
  add column last_refund_paise int not null default 0 check (last_refund_paise >= 0);

alter table public.order_items add column reserved_quantity numeric(12, 3);
update public.order_items set reserved_quantity = quantity;
alter table public.order_items alter column reserved_quantity set not null;

-- An admin may take a line down to 0 when the item has run out. place_order
-- still refuses 0 from customers.
alter table public.order_items
  drop constraint order_items_quantity_check,
  add constraint order_items_quantity_check check (quantity >= 0);

create function public.set_reserved_quantity() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.reserved_quantity := coalesce(new.reserved_quantity, new.quantity);
  return new;
end
$$;

create trigger order_items_set_reserved
  before insert on public.order_items
  for each row execute function public.set_reserved_quantity();

-- History ---------------------------------------------------------------------
create table public.order_events (
  id bigint generated always as identity primary key,
  order_id bigint not null references public.orders (id) on delete cascade,
  event_type text not null
    check (event_type in ('created', 'status', 'paid', 'refunded', 'quantity', 'order_date')),
  from_value text,
  to_value text,
  note text,
  event_at timestamptz not null,
  recorded_at timestamptz not null default now(),
  recorded_by uuid references public.profiles (id) on delete set null
);

create index order_events_order_id_idx on public.order_events (order_id);

alter table public.order_events enable row level security;
revoke all on public.order_events from anon, authenticated;
revoke all on sequence public.order_events_id_seq from anon, authenticated;
grant select on public.order_events to authenticated;

create policy order_events_select_admin on public.order_events
  for select to authenticated
  using ((select public.is_admin()));

-- Only the functions below write history.
create function public.log_order_event(
  p_order_id bigint, p_type text, p_from text, p_to text, p_note text, p_at timestamptz
) returns void
language sql
set search_path = ''
as $$
  insert into public.order_events (order_id, event_type, from_value, to_value, note, event_at, recorded_by)
  values (p_order_id, p_type, p_from, p_to, p_note, coalesce(p_at, now()), auth.uid())
$$;

-- Existing orders: what is known from updated_at. Without disabling the triggers
-- this backfill would move updated_at itself.
alter table public.orders disable trigger orders_set_updated_at;
alter table public.order_admin disable trigger order_admin_set_updated_at;

update public.orders
   set status_changed_at = case when status = 'pending' then created_at else updated_at end,
       fulfilled_at = case when status = 'fulfilled' then updated_at end,
       cancelled_at = case when status = 'cancelled' then updated_at end;

update public.order_admin a
   set paid_paise = o.total_paise,
       paid_at = a.updated_at,
       refunded_paise = case when a.refunded then o.total_paise else 0 end,
       last_refund_paise = case when a.refunded then o.total_paise else 0 end,
       refunded_at = case when a.refunded then a.updated_at end
  from public.orders o
 where o.id = a.order_id and a.paid;

alter table public.orders enable trigger orders_set_updated_at;
alter table public.order_admin enable trigger order_admin_set_updated_at;

insert into public.order_events (order_id, event_type, to_value, event_at, recorded_by)
select id, 'created', 'pending', created_at, customer_id from public.orders order by id;

insert into public.order_events (order_id, event_type, from_value, to_value, note, event_at)
select id, 'status', 'pending', status, 'Date estimated from earlier records', updated_at
  from public.orders where status <> 'pending' order by id;

insert into public.order_events (order_id, event_type, from_value, to_value, note, event_at)
select order_id, 'paid', 'unpaid', 'paid', 'Date estimated from earlier records', paid_at
  from public.order_admin where paid order by order_id;

insert into public.order_events (order_id, event_type, from_value, to_value, note, event_at)
select order_id, 'refunded', 'not refunded', 'refunded', 'Date estimated from earlier records', refunded_at
  from public.order_admin where paid and refunded order by order_id;

create function public.log_order_created() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  insert into public.order_events (order_id, event_type, to_value, event_at, recorded_by)
  values (new.id, 'created', new.status, new.created_at, auth.uid());
  return null;
end
$$;

create trigger orders_log_created
  after insert on public.orders
  for each row execute function public.log_order_created();

-- Money -----------------------------------------------------------------------
create function public.refund_owed(
  p_status text, p_total int, p_paid boolean, p_paid_paise int, p_refunded_paise int
) returns int
language sql immutable
set search_path = ''
as $$
  select case
    when not coalesce(p_paid, false) then 0
    when p_status = 'cancelled' then greatest(p_paid_paise - p_refunded_paise, 0)
    else greatest(p_paid_paise - p_refunded_paise - p_total, 0)
  end
$$;

revoke execute on function public.set_reserved_quantity() from public, anon, authenticated;
revoke execute on function public.log_order_created() from public, anon, authenticated;
revoke execute on function public.log_order_event(bigint, text, text, text, text, timestamptz)
  from public, anon, authenticated;
revoke execute on function public.refund_owed(text, int, boolean, int, int) from public, anon, authenticated;

-- admin_set_status ------------------------------------------------------------
drop function public.admin_set_status(bigint, text);
create function public.admin_set_status(p_order_id bigint, p_status text, p_at timestamptz default null)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_status text;
  v_at timestamptz := coalesce(p_at, now());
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

  if v_status = 'cancelled' or p_status = 'cancelled' then
    perform 1 from public.products p
     where p.id in (select i.product_id from public.order_items i where i.order_id = p_order_id)
     order by p.id
       for update;

    if p_status = 'cancelled' then
      -- Into cancelled: give back what was reserved.
      update public.products p
         set stock = p.stock + i.quantity
        from (
          select oi.product_id, sum(least(oi.quantity, oi.reserved_quantity)) as quantity
            from public.order_items oi
           where oi.order_id = p_order_id
           group by oi.product_id
        ) i
       where p.id = i.product_id;
    else
      -- Out of cancelled: take it again, or refuse the whole move.
      select i.product_id, p.stock into v_short
        from (
          select oi.product_id, sum(least(oi.quantity, oi.reserved_quantity)) as quantity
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
          select oi.product_id, sum(least(oi.quantity, oi.reserved_quantity)) as quantity
            from public.order_items oi
           where oi.order_id = p_order_id
           group by oi.product_id
        ) i
       where p.id = i.product_id;

      update public.order_admin set refunded = false
       where order_id = p_order_id and refunded;
    end if;
  end if;

  update public.orders
     set status = p_status,
         status_changed_at = v_at,
         fulfilled_at = case p_status when 'fulfilled' then v_at when 'cancelled' then fulfilled_at end,
         cancelled_at = case p_status when 'cancelled' then v_at end
   where id = p_order_id;

  perform public.log_order_event(p_order_id, 'status', v_status, p_status, null, v_at);
end
$$;

-- cancel_my_order: the same stock rule, and dated ------------------------------
create or replace function public.cancel_my_order(p_order_id bigint) returns void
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

  update public.orders
     set status = 'cancelled', status_changed_at = now(), cancelled_at = now()
   where id = p_order_id;
  perform public.log_order_event(p_order_id, 'status', v_order.status, 'cancelled', null, now());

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
end
$$;

-- admin_set_paid --------------------------------------------------------------
-- Marking paid records the total as the amount paid. Clearing it clears the
-- whole money record; the history keeps what happened.
drop function public.admin_set_paid(bigint, boolean);
create function public.admin_set_paid(p_order_id bigint, p_paid boolean, p_at timestamptz default null)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_total int;
  v_paid boolean;
begin
  if not public.is_admin() then
    raise exception using errcode = 'P0001', message = 'not_admin';
  end if;
  if p_paid is null then
    raise exception using errcode = 'P0001', message = 'invalid_flag';
  end if;

  select o.total_paise into v_total from public.orders o where o.id = p_order_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'order_not_found';
  end if;
  select a.paid into v_paid from public.order_admin a where a.order_id = p_order_id for update;
  if v_paid is not distinct from p_paid then
    return;
  end if;

  update public.order_admin
     set paid = p_paid,
         paid_at = case when p_paid then coalesce(p_at, now()) end,
         paid_paise = case when p_paid then v_total else 0 end,
         refunded = false,
         refunded_at = null,
         refunded_paise = 0,
         last_refund_paise = 0
   where order_id = p_order_id;

  perform public.log_order_event(
    p_order_id, 'paid',
    case when p_paid then 'unpaid' else 'paid' end,
    case when p_paid then 'paid' else 'unpaid' end,
    null, p_at);
end
$$;

-- admin_set_refunded ----------------------------------------------------------
-- Ticking refunds whatever is owed now; unticking undoes the latest refund.
drop function public.admin_set_refunded(bigint, boolean);
create function public.admin_set_refunded(p_order_id bigint, p_refunded boolean, p_at timestamptz default null)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_admin public.order_admin%rowtype;
  v_owed int;
  v_amount int;
begin
  if not public.is_admin() then
    raise exception using errcode = 'P0001', message = 'not_admin';
  end if;
  if p_refunded is null then
    raise exception using errcode = 'P0001', message = 'invalid_flag';
  end if;

  select o.* into v_order from public.orders o where o.id = p_order_id for update;
  if v_order.id is null then
    raise exception using errcode = 'P0001', message = 'order_not_found';
  end if;
  select a.* into v_admin from public.order_admin a where a.order_id = p_order_id for update;

  v_owed := public.refund_owed(
    v_order.status, v_order.total_paise, v_admin.paid, v_admin.paid_paise, v_admin.refunded_paise);
  if v_admin.paid is distinct from true or (v_owed = 0 and not v_admin.refunded) then
    raise exception using errcode = 'P0001', message = 'refund_not_applicable';
  end if;

  if p_refunded then
    if v_owed = 0 then
      return;
    end if;
    v_amount := v_owed;
    update public.order_admin
       set refunded = true,
           refunded_at = coalesce(p_at, now()),
           refunded_paise = refunded_paise + v_owed,
           last_refund_paise = v_owed
     where order_id = p_order_id;
  else
    if not v_admin.refunded then
      return;
    end if;
    v_amount := v_admin.last_refund_paise;
    update public.order_admin
       set refunded = false,
           refunded_at = null,
           refunded_paise = refunded_paise - last_refund_paise,
           last_refund_paise = 0
     where order_id = p_order_id;
  end if;

  perform public.log_order_event(
    p_order_id, 'refunded',
    case when p_refunded then 'not refunded' else 'refunded' end,
    case when p_refunded then 'refunded' else 'not refunded' end,
    'Rs ' || round(v_amount / 100.0, 2), p_at);
end
$$;

-- admin_set_order_item_quantity -----------------------------------------------
-- Changes what the customer is charged for. Never touches products.stock.
create function public.admin_set_order_item_quantity(
  p_order_item_id bigint, p_quantity numeric, p_at timestamptz default null
) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_order_id bigint;
  v_status text;
  v_item public.order_items%rowtype;
  v_total numeric;
begin
  if not public.is_admin() then
    raise exception using errcode = 'P0001', message = 'not_admin';
  end if;
  if p_quantity is null or p_quantity < 0 or p_quantity > 999999
     or p_quantity <> round(p_quantity, 3) then
    raise exception using errcode = 'P0001', message = 'invalid_quantity';
  end if;

  select i.order_id into v_order_id from public.order_items i where i.id = p_order_item_id;
  if not found then
    raise exception using errcode = 'P0001', message = 'order_not_found';
  end if;
  select o.status into v_status from public.orders o where o.id = v_order_id for update;
  perform 1 from public.order_admin a where a.order_id = v_order_id for update;
  if v_status = 'cancelled' then
    raise exception using errcode = 'P0001', message = 'order_cancelled';
  end if;

  select i.* into v_item from public.order_items i where i.id = p_order_item_id;
  if v_item.quantity = p_quantity then
    return;
  end if;

  select sum(round(case when i.id = p_order_item_id then p_quantity else i.quantity end * i.unit_price_paise))
    into v_total
    from public.order_items i
   where i.order_id = v_order_id;
  if v_total > 2147483647 then
    raise exception using errcode = 'P0001', message = 'order_too_large';
  end if;

  update public.order_items set quantity = p_quantity where id = p_order_item_id;
  update public.orders set total_paise = v_total::int where id = v_order_id;

  perform public.log_order_event(
    v_order_id, 'quantity',
    trim_scale(v_item.quantity)::text, trim_scale(p_quantity)::text,
    v_item.product_name, p_at);
end
$$;

-- admin_set_order_created_at --------------------------------------------------
create function public.admin_set_order_created_at(p_order_id bigint, p_created_at timestamptz)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_old timestamptz;
begin
  if not public.is_admin() then
    raise exception using errcode = 'P0001', message = 'not_admin';
  end if;
  if p_created_at is null then
    raise exception using errcode = 'P0001', message = 'invalid_date';
  end if;

  select o.created_at into v_old from public.orders o where o.id = p_order_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'order_not_found';
  end if;

  update public.orders set created_at = p_created_at where id = p_order_id;

  perform public.log_order_event(
    p_order_id, 'order_date',
    to_char(v_old at time zone 'Asia/Kolkata', 'YYYY-MM-DD'),
    to_char(p_created_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD'),
    null, now());
end
$$;

revoke execute on function public.admin_set_status(bigint, text, timestamptz) from public, anon;
revoke execute on function public.admin_set_paid(bigint, boolean, timestamptz) from public, anon;
revoke execute on function public.admin_set_refunded(bigint, boolean, timestamptz) from public, anon;
revoke execute on function public.admin_set_order_item_quantity(bigint, numeric, timestamptz) from public, anon;
revoke execute on function public.admin_set_order_created_at(bigint, timestamptz) from public, anon;
grant execute on function public.admin_set_status(bigint, text, timestamptz) to authenticated;
grant execute on function public.admin_set_paid(bigint, boolean, timestamptz) to authenticated;
grant execute on function public.admin_set_refunded(bigint, boolean, timestamptz) to authenticated;
grant execute on function public.admin_set_order_item_quantity(bigint, numeric, timestamptz) to authenticated;
grant execute on function public.admin_set_order_created_at(bigint, timestamptz) to authenticated;

-- admin_orders: usernames, line ids, money, dates and history ------------------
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
