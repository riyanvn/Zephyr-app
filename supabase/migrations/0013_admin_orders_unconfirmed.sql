-- An order the admin places for a customer is no longer confirmed automatically.
-- It waits for the admin to confirm it, like any other new order. Orders placed
-- with the earlier version keep the confirmation they already have.
create or replace function public.admin_place_order(p_customer_id uuid, p_group_id bigint, p_items jsonb) returns bigint
language plpgsql security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception using errcode = 'P0001', message = 'not_admin';
  end if;
  return public.place_order_for(p_customer_id, p_group_id, p_items);
end
$$;
