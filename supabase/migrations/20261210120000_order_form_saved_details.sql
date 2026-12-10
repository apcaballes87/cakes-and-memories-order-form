-- Saved details for a repeat customer on the Cebu order form.
-- For an open Messenger draft (facebookU link), returns the customer's past names,
-- phone numbers and delivery addresses (with map pins when known), newest first:
--   {"names": [...], "phones": [...], "addresses": [{"address", "lat", "lng"}]}
-- Sources: past orders with the chat's Messenger ID, the customer records of those
-- orders (and of the Messenger ID), and their other orders. Only the orderer's own
-- details: never the receiver's name or phone. Store numbers, store/pickup addresses,
-- junk addresses and default map points are left out. Near-duplicates are merged.
-- Returns null when the link is not an open Messenger draft from the last 30 days.

-- Comparison key for an address: lower case, common short forms written out,
-- only letters and digits, without the city/country words.
create or replace function public.order_form_address_key(p text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select regexp_replace(
           regexp_replace(
             regexp_replace(
               regexp_replace(
                 regexp_replace(
                   regexp_replace(lower(coalesce(p, '')), '\msubd\M\.?', 'subdivision', 'g'),
                 '\mbrgy\M\.?', 'barangay', 'g'),
               '\mst\M\.?', 'street', 'g'),
             '\mave\M\.?', 'avenue', 'g'),
           '\m(cebu|city|philippines|phils?)\M', '', 'g'),
         '[^a-z0-9]', '', 'g')
$$;

-- A saved point that is not a customer's pin: within 25 m of a map default center or a store.
create or replace function public.order_form_is_default_point(p_lat double precision, p_lng double precision)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select exists (
    select 1
    from (values
      (10.3157::double precision, 123.8854::double precision),   -- Cebu order form: default map center
      (10.31253, 123.89545),                                       -- old default pin (790 addresses)
      (10.3124792, 123.8929501),                                   -- Cebu store (Treehouse)
      (14.39834, 120.97708)                                        -- Cavite store
    ) d(lat, lng)
    where 6371000 * sqrt(
            power(radians(p_lng - d.lng) * cos(radians((p_lat + d.lat) / 2)), 2)
          + power(radians(p_lat - d.lat), 2)) < 25
  )
$$;

create or replace function public.order_form_saved_details(p_facebook_u uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
set statement_timeout = '5s'
as $$
declare
  v_psid text;
  v_result jsonb;
begin
  select nullif(btrim(s.psid), '') into v_psid
  from public.messenger_sessions s
  join public."New PRE Facebook Orders" f
    on f."facebookU" = s.facebook_u and f.messenger_prefill is not null
  where s.facebook_u = p_facebook_u
    and coalesce(f.submitted, false) = false
    and s.created_at > now() - interval '30 days'
  limit 1;

  if v_psid is null then
    return null;
  end if;

  with psid_orders as (
    select l."RowU", l."Customer-2"
    from public."List of Orders" l
    where l.subscriberid = v_psid and coalesce(l.subscriberid, '') <> ''
      and coalesce(l.deleted, false) = false
  ), cust as (
    -- Follow a merged record to the record it was merged into.
    select distinct coalesce(c.merged_into, c."customerU") cu
    from public."Customers" c
    where c."customerU" in (select "Customer-2" from psid_orders where "Customer-2" is not null)
       or (c.subscriberid = v_psid and coalesce(c.subscriberid, '') <> '')
  ), cust_rows as (
    select c.* from public."Customers" c
    where c."customerU" in (select cu from cust) and c.merged_into is null
  ), ords as (
    select l."RowU" row_u, l."Date Ordered" d, btrim(l."Customer Name") nm, btrim(l."Contact No") ph,
           case when coalesce(l."Pickup", false) then null else nullif(btrim(l."Delivery Address"), '') end ad
    from public."List of Orders" l
    where coalesce(l.deleted, false) = false
      and (l."RowU" in (select "RowU" from psid_orders) or l."Customer-2" in (select cu from cust))
  ), names as (
    select nm, d,
           regexp_replace(translate(lower(nm), 'ñáéíóúü', 'naeiouu'), '[^a-z]', '', 'g') k
    from (
      select nm, d from ords
      union all select btrim(c."customerName"), null from cust_rows c
    ) x
    -- First and last name: at least two words with letters.
    where coalesce(nm, '') ~ '[[:alpha:]]{2,}[^[:alpha:]]+[[:alpha:]]{2,}'
  ), names_top as (
    select distinct on (k) k,
           -- Fix odd capitals such as "SosmeñA".
           case when nm ~ '[[:lower:]][[:upper:]]' then initcap(lower(nm)) else nm end nm,
           max(d) over (partition by k) last_d
    from names
    order by k, d desc nulls last
  ), phones as (
    select public.customer_phone_key(p) k, p, d from (
      select ph p, d from ords
      union all select btrim(c."contactNumber"), null from cust_rows c
      union all select btrim(x), null from cust_rows c, unnest(c.contactcollection) x
    ) y
  ), phones_top as (
    select distinct on (k) k, p, max(d) over (partition by k) last_d
    from phones
    where k <> '' and k not in (select phone_key from public.store_phone_numbers)
    order by k, d desc nulls last
  ), addrs as (
    select a, d, public.order_form_address_key(a) k from (
      select ad a, d from ords
      union all select btrim(x), null from cust_rows c, unnest(c.addresscollection) x
    ) y
    where a is not null
      and a !~* 'pick\s*-?\s*up|treehouse|^\W*\w*\s*branch\W*$'
      and length(regexp_replace(a, '[^A-Za-z]', '', 'g')) >= 5
      and a !~* '(customer|client) will|to follow|\m(tbd|tba|n/?a|none)\M'
  ), pins as (
    -- Pins the customer set on earlier forms, and pins saved on their orders.
    select public.order_form_address_key(f."Addres") k, f.latitude::text lat, f.longitude::text lng, f.created_at at_
    from public."New Facebook Orders" f
    where f.subscriberid::text = v_psid and coalesce(f.deleted, false) = false
    union all
    select public.order_form_address_key(o.ad), od.latitude::text, od.longitude::text, od.created_at
    from ords o join public.orderdelivery od on od."RowU" = o.row_u
    where o.ad is not null
  ), good_pins as (
    select distinct on (k) k, lat::double precision lat, lng::double precision lng
    from pins
    where lat ~ '^-?\d+(\.\d+)?$' and lng ~ '^-?\d+(\.\d+)?$'
      and lat::double precision between 9 and 12 and lng::double precision between 122 and 126
      and not public.order_form_is_default_point(lat::double precision, lng::double precision)
    order by k, at_ desc nulls last
  ), addrs_top as (
    -- One entry per address key: the newest spelling.
    select distinct on (a.k) a.k, a.a, max(a.d) over (partition by a.k) last_d
    from addrs a
    where a.k <> ''
    order by a.k, a.d desc nulls last
  )
  select jsonb_build_object(
    'names', coalesce((select jsonb_agg(n.nm order by n.last_d desc nulls last)
                       from (select * from names_top order by last_d desc nulls last limit 3) n), '[]'::jsonb),
    -- Philippine mobile numbers as 09XXXXXXXXX; other numbers as typed.
    'phones', coalesce((select jsonb_agg(case when p.k ~ '^9\d{9}$' then '0' || p.k else p.p end order by p.last_d desc nulls last)
                        from (select * from phones_top order by last_d desc nulls last limit 3) p), '[]'::jsonb),
    'addresses', coalesce((
      select jsonb_agg(jsonb_build_object('address', a.a, 'lat', gp.lat, 'lng', gp.lng) order by a.last_d desc nulls last)
      from (select * from addrs_top order by last_d desc nulls last limit 5) a
      left join good_pins gp on gp.k = a.k
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function public.order_form_saved_details(uuid) from public;
grant execute on function public.order_form_saved_details(uuid) to anon, authenticated, service_role;
