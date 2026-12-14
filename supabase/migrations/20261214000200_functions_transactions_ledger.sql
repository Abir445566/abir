-- ============================================================================
-- AL MADANI ENTERPRISE – Battery Factory Replacement Management System
-- Migration 02: Atomic transaction functions + party ledger + product summary
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Auth guard used by every security-definer RPC
-- ---------------------------------------------------------------------------
create or replace function public.assert_authenticated()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
end;
$$;

revoke all on function public.assert_authenticated() from public, anon;

-- ---------------------------------------------------------------------------
-- get_party_ledger: running balance PER PRODUCT (never mixes products)
--   - previous_balance is the product's own running balance before the row
--   - date filters: transactions up to p_date_to only, rows shown from p_date_from
--     (previous balance still carries everything before p_date_from)
-- ---------------------------------------------------------------------------
create or replace function public.get_party_ledger(
  p_party_id uuid,
  p_date_from date default null,
  p_date_to date default null,
  p_product_id uuid default null
)
returns table (
  row_type text,
  line_id uuid,
  transaction_id uuid,
  entry_date date,
  product_id uuid,
  product_name text,
  opening_quantity numeric,
  previous_balance numeric,
  received_quantity numeric,
  replacement_paid_quantity numeric,
  closing_balance numeric,
  reference_number text,
  notes text,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
with entries as (
  select
    'transaction'::text as row_type,
    ti.id as line_id,
    t.id as transaction_id,
    t.transaction_date as entry_date,
    t.created_at as entry_created_at,
    ti.product_id,
    coalesce(nullif(btrim(ti.reference_number), ''), t.reference_number, '') as reference_number,
    coalesce(nullif(btrim(ti.notes), ''), t.notes, '') as notes,
    0::numeric as opening_quantity,
    ti.received_quantity as received_quantity,
    ti.replacement_paid_quantity as replacement_paid_quantity,
    1 as sort_kind
  from public.transaction_items ti
  join public.transactions t on t.id = ti.transaction_id
  where t.party_id = p_party_id
    and (p_product_id is null or ti.product_id = p_product_id)
    and (p_date_to is null or t.transaction_date <= p_date_to)
  union all
  select
    'opening'::text,
    ob.id,
    null::uuid,
    ob.opening_date,
    ob.created_at,
    ob.product_id,
    '',
    coalesce(ob.notes, ''),
    ob.opening_quantity,
    0::numeric,
    0::numeric,
    0
  from public.opening_balances ob
  where ob.party_id = p_party_id
    and (p_product_id is null or ob.product_id = p_product_id)
    and (p_date_to is null or ob.opening_date <= p_date_to)
    and ob.opening_quantity <> 0
),
computed as (
  select
    e.*,
    sum(e.opening_quantity + e.received_quantity - e.replacement_paid_quantity)
      over (
        partition by e.product_id
        order by e.entry_date, e.sort_kind, e.entry_created_at, e.line_id
        rows between unbounded preceding and current row
      ) as closing_balance
  from entries e
)
select
  c.row_type,
  c.line_id,
  c.transaction_id,
  c.entry_date,
  c.product_id,
  pr.product_name,
  c.opening_quantity,
  c.closing_balance - (c.opening_quantity + c.received_quantity - c.replacement_paid_quantity) as previous_balance,
  c.received_quantity,
  c.replacement_paid_quantity,
  c.closing_balance,
  c.reference_number,
  c.notes,
  c.entry_created_at
from computed c
join public.products pr on pr.id = c.product_id
where p_date_from is null or c.entry_date >= p_date_from
order by c.entry_date, c.sort_kind, c.entry_created_at, pr.product_name, c.line_id;
$$;

-- ---------------------------------------------------------------------------
-- get_party_product_summary: product-wise opening / received / paid / balance
--   Includes zero-balance products that have any history or opening.
-- ---------------------------------------------------------------------------
create or replace function public.get_party_product_summary(
  p_party_id uuid,
  p_date_to date default null
)
returns table (
  product_id uuid,
  product_name text,
  category text,
  opening_balance numeric,
  total_received numeric,
  total_replacement_paid numeric,
  current_balance numeric,
  last_transaction_date date,
  transaction_count bigint
)
language sql
stable
security definer
set search_path = public
as $$
with ob as (
  select ob.product_id,
         sum(ob.opening_quantity) as opening_balance
  from public.opening_balances ob
  where ob.party_id = p_party_id
    and (p_date_to is null or ob.opening_date <= p_date_to)
  group by ob.product_id
),
tx as (
  select ti.product_id,
         sum(ti.received_quantity) as received,
         sum(ti.replacement_paid_quantity) as paid,
         max(t.transaction_date) as last_date,
         count(distinct t.id) as cnt
  from public.transaction_items ti
  join public.transactions t on t.id = ti.transaction_id
  where t.party_id = p_party_id
    and (p_date_to is null or t.transaction_date <= p_date_to)
  group by ti.product_id
),
combined as (
  select coalesce(ob.product_id, tx.product_id) as product_id,
         coalesce(ob.opening_balance, 0) as opening_balance,
         coalesce(tx.received, 0) as total_received,
         coalesce(tx.paid, 0) as total_replacement_paid,
         coalesce(tx.last_date, null) as last_transaction_date,
         coalesce(tx.cnt, 0) as transaction_count
  from ob
  full join tx on tx.product_id = ob.product_id
)
select
  c.product_id,
  pr.product_name,
  pr.category,
  c.opening_balance,
  c.total_received,
  c.total_replacement_paid,
  c.opening_balance + c.total_received - c.total_replacement_paid as current_balance,
  c.last_transaction_date,
  c.transaction_count
from combined c
join public.products pr on pr.id = c.product_id
where c.opening_balance <> 0 or c.total_received <> 0 or c.total_replacement_paid <> 0
order by pr.product_name;
$$;

-- ---------------------------------------------------------------------------
-- get_transactions_page: filtered + paginated transaction list with items
-- ---------------------------------------------------------------------------
create or replace function public.get_transactions_page(
  p_date_from date default null,
  p_date_to date default null,
  p_party_id uuid default null,
  p_product_id uuid default null,
  p_search text default null,
  p_limit int default 25,
  p_offset int default 0
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
with params as (
  select nullif(btrim(coalesce(p_search, '')), '') as search
),
filtered as (
  select t.id
  from public.transactions t
  join public.parties p on p.id = t.party_id
  cross join params s
  where (p_date_from is null or t.transaction_date >= p_date_from)
    and (p_date_to is null or t.transaction_date <= p_date_to)
    and (p_party_id is null or t.party_id = p_party_id)
    and (p_product_id is null or exists (
          select 1 from public.transaction_items ti
          where ti.transaction_id = t.id and ti.product_id = p_product_id))
    and (s.search is null
         or p.party_name ilike '%' || s.search || '%'
         or coalesce(t.reference_number, '') ilike '%' || s.search || '%'
         or coalesce(t.notes, '') ilike '%' || s.search || '%'
         or exists (
              select 1
              from public.transaction_items ti
              join public.products pr on pr.id = ti.product_id
              where ti.transaction_id = t.id
                and (pr.product_name ilike '%' || s.search || '%'
                     or coalesce(ti.reference_number, '') ilike '%' || s.search || '%'
                     or coalesce(ti.notes, '') ilike '%' || s.search || '%')))
),
paged as (
  select t.*
  from public.transactions t
  join filtered f on f.id = t.id
  order by t.transaction_date desc, t.created_at desc, t.id desc
  limit greatest(1, least(coalesce(p_limit, 25), 500)) offset greatest(0, coalesce(p_offset, 0))
)
select jsonb_build_object(
  'total', (select count(*) from filtered),
  'rows', coalesce((
    select jsonb_agg(row_to_json(x))
    from (
      select
        t.id,
        t.party_id,
        p.party_name,
        t.transaction_date,
        t.reference_number,
        t.notes,
        t.source,
        t.created_by,
        t.created_at,
        t.updated_at,
        (
          select coalesce(jsonb_agg(jsonb_build_object(
                   'id', ti.id,
                   'transaction_id', ti.transaction_id,
                   'product_id', ti.product_id,
                   'product_name', pr.product_name,
                   'received_quantity', ti.received_quantity,
                   'replacement_paid_quantity', ti.replacement_paid_quantity,
                   'reference_number', ti.reference_number,
                   'notes', ti.notes
                 ) order by pr.product_name, ti.id), '[]'::jsonb)
          from public.transaction_items ti
          join public.products pr on pr.id = ti.product_id
          where ti.transaction_id = t.id
        ) as items
      from paged t
      join public.parties p on p.id = t.party_id
      order by t.transaction_date desc, t.created_at desc, t.id desc
    ) x
  ), '[]'::jsonb)
);
$$;

-- ---------------------------------------------------------------------------
-- get_transaction_audit: audit history for one transaction + its lines
-- ---------------------------------------------------------------------------
create or replace function public.get_transaction_audit(
  p_transaction_id uuid,
  p_limit int default 100
)
returns table (
  id uuid,
  user_id uuid,
  user_email text,
  action text,
  entity_type text,
  entity_id uuid,
  old_data jsonb,
  new_data jsonb,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
select
  a.id,
  a.user_id,
  u.email::text as user_email,
  a.action,
  a.entity_type,
  a.entity_id,
  a.old_data,
  a.new_data,
  a.created_at
from public.audit_logs a
left join auth.users u on u.id = a.user_id
where (a.entity_type = 'transactions' and a.entity_id = p_transaction_id)
   or (
     a.entity_type = 'transaction_items'
     and (
       coalesce(a.old_data->>'transaction_id', a.new_data->>'transaction_id') = p_transaction_id::text
     )
   )
order by a.created_at desc
limit greatest(1, least(coalesce(p_limit, 100), 500));
$$;

-- ---------------------------------------------------------------------------
-- get_party_audit: audit trail across a party + all its transactions / lines
-- ---------------------------------------------------------------------------
create or replace function public.get_party_audit(
  p_party_id uuid,
  p_limit int default 150
)
returns table (
  id uuid,
  user_id uuid,
  user_email text,
  action text,
  entity_type text,
  entity_id uuid,
  old_data jsonb,
  new_data jsonb,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
with txn_ids as (select id from public.transactions where party_id = p_party_id),
item_ids as (
  select ti.id from public.transaction_items ti
  join public.transactions t on t.id = ti.transaction_id
  where t.party_id = p_party_id
),
ob_ids as (select id from public.opening_balances where party_id = p_party_id)
select a.id, a.user_id, u.email::text as user_email, a.action, a.entity_type, a.entity_id,
       a.old_data, a.new_data, a.created_at
from public.audit_logs a
left join auth.users u on u.id = a.user_id
where (a.entity_type = 'parties' and a.entity_id = p_party_id)
   or (a.entity_type = 'transactions' and a.entity_id in (select id from txn_ids))
   or (a.entity_type = 'transaction_items' and a.entity_id in (select id from item_ids))
   or (a.entity_type = 'opening_balances' and a.entity_id in (select id from ob_ids))
order by a.created_at desc
limit greatest(1, least(coalesce(p_limit, 150), 500));
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke all on function public.get_party_ledger(uuid, date, date, uuid) from public, anon;
revoke all on function public.get_party_product_summary(uuid, date) from public, anon;
revoke all on function public.get_transactions_page(date, date, uuid, uuid, text, int, int) from public, anon;
revoke all on function public.get_transaction_audit(uuid, int) from public, anon;

grant execute on function public.get_party_ledger(uuid, date, date, uuid) to authenticated;
grant execute on function public.get_party_product_summary(uuid, date) to authenticated;
grant execute on function public.get_transactions_page(date, date, uuid, uuid, text, int, int) to authenticated;
grant execute on function public.get_transaction_audit(uuid, int) to authenticated;
revoke all on function public.get_party_audit(uuid, int) from public, anon;
grant execute on function public.get_party_audit(uuid, int) to authenticated;
