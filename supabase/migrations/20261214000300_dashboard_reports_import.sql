-- ============================================================================
-- AL MADANI ENTERPRISE – Battery Factory Replacement Management System
-- Migration 03: Dashboard, reports, import-safe save_transaction, protections
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Re-create save_transaction with import_key support (idempotent import)
-- ---------------------------------------------------------------------------
create or replace function public.save_transaction(
  p_transaction_id uuid,
  p_party_id uuid,
  p_transaction_date date,
  p_reference_number text default null,
  p_notes text default null,
  p_items jsonb default '[]'::jsonb,
  p_import_key text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_txn_id uuid;
  v_item jsonb;
  v_product_id uuid;
  v_recv numeric;
  v_paid numeric;
  v_count int := 0;
  v_key text := nullif(btrim(coalesce(p_import_key, '')), '');
begin
  perform public.assert_authenticated();

  if p_party_id is null then
    raise exception 'Party is required';
  end if;
  if not exists (select 1 from public.parties where id = p_party_id and is_archived = false) then
    raise exception 'Selected party does not exist or is archived';
  end if;
  if p_transaction_date is null then
    raise exception 'Transaction date is required';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'At least one product line is required';
  end if;

  -- Idempotent import: existing import_key returns existing transaction id
  if p_transaction_id is null and v_key is not null then
    select id into v_txn_id from public.transactions where import_key = v_key;
    if v_txn_id is not null then
      return v_txn_id;
    end if;
  end if;

  if p_transaction_id is null then
    insert into public.transactions (party_id, transaction_date, reference_number, notes, source, import_key, created_by)
    values (
      p_party_id,
      p_transaction_date,
      nullif(btrim(coalesce(p_reference_number, '')), ''),
      nullif(btrim(coalesce(p_notes, '')), ''),
      case when v_key is not null then 'excel_import' else 'manual' end,
      v_key,
      auth.uid()
    )
    returning id into v_txn_id;
  else
    select id into v_txn_id from public.transactions where id = p_transaction_id for update;
    if v_txn_id is null then
      raise exception 'Transaction not found';
    end if;

    update public.transactions
       set party_id = p_party_id,
           transaction_date = p_transaction_date,
           reference_number = nullif(btrim(coalesce(p_reference_number, '')), ''),
           notes = nullif(btrim(coalesce(p_notes, '')), '')
     where id = v_txn_id;

    delete from public.transaction_items where transaction_id = v_txn_id;
  end if;

  for v_item in select value from jsonb_array_elements(p_items) loop
    v_product_id := nullif(v_item->>'product_id', '')::uuid;
    v_recv := coalesce(nullif(v_item->>'received_quantity', '')::numeric, 0);
    v_paid := coalesce(nullif(v_item->>'replacement_paid_quantity', '')::numeric, 0);

    if v_product_id is null then
      raise exception 'Product is required on every line';
    end if;
    if not exists (select 1 from public.products where id = v_product_id and is_archived = false) then
      raise exception 'A selected product does not exist or is archived';
    end if;
    if v_recv < 0 or v_paid < 0 then
      raise exception 'Quantity must be zero or a positive number';
    end if;
    if v_recv = 0 and v_paid = 0 then
      raise exception 'Each line needs a battery received or replacement paid quantity';
    end if;

    insert into public.transaction_items
      (transaction_id, product_id, received_quantity, replacement_paid_quantity, reference_number, notes)
    values (
      v_txn_id, v_product_id, v_recv, v_paid,
      nullif(btrim(coalesce(v_item->>'reference_number', '')), ''),
      nullif(btrim(coalesce(v_item->>'notes', '')), '')
    );
    v_count := v_count + 1;
  end loop;

  if v_count = 0 then
    raise exception 'At least one product line is required';
  end if;

  return v_txn_id;
end;
$$;

revoke all on function public.save_transaction(uuid, uuid, date, text, text, jsonb, text) from public, anon;
grant execute on function public.save_transaction(uuid, uuid, date, text, text, jsonb, text) to authenticated;

-- ---------------------------------------------------------------------------
-- delete_transaction: cascade removes items (and audit-logged trigger rows)
-- ---------------------------------------------------------------------------
create or replace function public.delete_transaction(p_transaction_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.assert_authenticated();
  delete from public.transactions where id = p_transaction_id;
  if not found then
    raise exception 'Transaction not found';
  end if;
end;
$$;

revoke all on function public.delete_transaction(uuid) from public, anon;
grant execute on function public.delete_transaction(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- upsert_opening_balance: one opening balance per (party, product)
-- ---------------------------------------------------------------------------
create or replace function public.upsert_opening_balance(
  p_party_id uuid,
  p_product_id uuid,
  p_opening_date date,
  p_opening_quantity numeric,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  perform public.assert_authenticated();
  if p_party_id is null or not exists (select 1 from public.parties where id = p_party_id) then
    raise exception 'Party not found';
  end if;
  if p_product_id is null or not exists (select 1 from public.products where id = p_product_id) then
    raise exception 'Product not found';
  end if;
  if p_opening_quantity is null then
    raise exception 'Opening quantity is required';
  end if;
  insert into public.opening_balances (party_id, product_id, opening_date, opening_quantity, notes)
  values (p_party_id, p_product_id, coalesce(p_opening_date, current_date), p_opening_quantity,
          nullif(btrim(coalesce(p_notes, '')), ''))
  on conflict (party_id, product_id) do update
    set opening_date = excluded.opening_date,
        opening_quantity = excluded.opening_quantity,
        notes = excluded.notes
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.upsert_opening_balance(uuid, uuid, date, numeric, text) from public, anon;
grant execute on function public.upsert_opening_balance(uuid, uuid, date, numeric, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Protect parties / products with history from accidental deletion
-- ---------------------------------------------------------------------------
create or replace function public.prevent_party_delete_with_history()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.transactions where party_id = old.id)
     or exists (select 1 from public.opening_balances where party_id = old.id) then
    raise exception 'PARTY_HAS_HISTORY: Party has transaction history. Archive it instead of deleting.';
  end if;
  return old;
end;
$$;

drop trigger if exists trg_prevent_party_delete on public.parties;
create trigger trg_prevent_party_delete before delete on public.parties
  for each row execute function public.prevent_party_delete_with_history();

create or replace function public.prevent_product_delete_with_history()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.transaction_items where product_id = old.id)
     or exists (select 1 from public.opening_balances where product_id = old.id) then
    raise exception 'PRODUCT_HAS_HISTORY: Product has transaction history. Archive it instead of deleting.';
  end if;
  return old;
end;
$$;

drop trigger if exists trg_prevent_product_delete on public.products;
create trigger trg_prevent_product_delete before delete on public.products
  for each row execute function public.prevent_product_delete_with_history();

-- ---------------------------------------------------------------------------
-- get_dashboard: filtered KPIs and chart series (single round trip)
--   Semantics:
--     - received/paid = movement inside [date_from, date_to]
--     - outstanding  = opening + all received - all paid up to date_to
--     - when a party/product filter is set, outstanding is scoped accordingly
-- ---------------------------------------------------------------------------
create or replace function public.get_dashboard(
  p_date_from date default null,
  p_date_to date default null,
  p_party_id uuid default null,
  p_product_id uuid default null
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
with lines as (
  select
    t.id as transaction_id,
    t.party_id,
    p.party_name,
    t.transaction_date,
    ti.product_id,
    pr.product_name,
    ti.received_quantity,
    ti.replacement_paid_quantity
  from public.transaction_items ti
  join public.transactions t on t.id = ti.transaction_id
  join public.parties p on p.id = t.party_id
  join public.products pr on pr.id = ti.product_id
  where (p_party_id is null or t.party_id = p_party_id)
    and (p_product_id is null or ti.product_id = p_product_id)
),
period_lines as (
  select * from lines
  where (p_date_from is null or transaction_date >= p_date_from)
    and (p_date_to is null or transaction_date <= p_date_to)
),
upto_lines as (
  select * from lines
  where (p_date_to is null or transaction_date <= p_date_to)
),
opening_upto as (
  select coalesce(sum(ob.opening_quantity), 0) as opening_total
  from public.opening_balances ob
  where (p_party_id is null or ob.party_id = p_party_id)
    and (p_product_id is null or ob.product_id = p_product_id)
    and (p_date_to is null or ob.opening_date <= p_date_to)
),
period_totals as (
  select
    coalesce(sum(received_quantity), 0) as received_total,
    coalesce(sum(replacement_paid_quantity), 0) as paid_total,
    count(distinct transaction_id) as transaction_count
  from period_lines
),
upto_totals as (
  select
    coalesce(sum(received_quantity), 0) as received_total,
    coalesce(sum(replacement_paid_quantity), 0) as paid_total
  from upto_lines
),
party_closing as (
  select
    p.id as party_id,
    p.party_name,
    (select coalesce(sum(ob.opening_quantity), 0)
       from public.opening_balances ob
      where ob.party_id = p.id
        and (p_product_id is null or ob.product_id = p_product_id)
        and (p_date_to is null or ob.opening_date <= p_date_to))
    + coalesce(sum(l.received_quantity - l.replacement_paid_quantity), 0) as closing_balance
  from public.parties p
  left join upto_lines l on l.party_id = p.id
  where p.is_archived = false
    and (p_party_id is null or p.id = p_party_id)
  group by p.id, p.party_name
),
product_closing as (
  select
    pr.id as product_id,
    pr.product_name,
    pr.category,
    (select coalesce(sum(ob.opening_quantity), 0)
       from public.opening_balances ob
      where ob.product_id = pr.id
        and (p_party_id is null or ob.party_id = p_party_id)
        and (p_date_to is null or ob.opening_date <= p_date_to))
    + coalesce(sum(l.received_quantity - l.replacement_paid_quantity), 0) as closing_balance
  from public.products pr
  left join upto_lines l on l.product_id = pr.id
  where pr.is_archived = false
    and (p_product_id is null or pr.id = p_product_id)
  group by pr.id, pr.product_name, pr.category
),
monthly as (
  select
    to_char(date_trunc('month', transaction_date), 'YYYY-MM') as month,
    coalesce(sum(received_quantity), 0) as received,
    coalesce(sum(replacement_paid_quantity), 0) as paid,
    count(distinct transaction_id) as transactions
  from period_lines
  group by 1
),
monthly_activity as (
  select
    to_char(date_trunc('month', transaction_date), 'YYYY-MM') as month,
    count(distinct transaction_id) as transactions,
    count(*) as lines
  from period_lines
  group by 1
),
counts as (
  select
    (select count(*) from public.parties where is_archived = false) as total_parties,
    (select count(*) from public.parties where is_archived = false and is_active = true) as active_parties_flag,
    (select count(*) from public.parties p where is_archived = false and (exists (select 1 from period_lines l where l.party_id = p.id) or p.is_active)) as active_parties,
    (select count(*) from public.products where is_archived = false) as total_products,
    (select count(*) from public.products where is_archived = false and is_active = true) as active_products
)
select jsonb_build_object(
  'kpis', jsonb_build_object(
    'total_received', (select received_total from period_totals),
    'total_replacement_paid', (select paid_total from period_totals),
    'total_outstanding', (select opening_total from opening_upto)
                          + (select received_total - paid_total from upto_totals),
    'total_parties', (select total_parties from counts),
    'active_parties', (select active_parties from counts),
    'total_products', (select total_products from counts),
    'total_transactions', (select transaction_count from period_totals)
  ),
  'donut', jsonb_build_array(
    jsonb_build_object('name', 'Battery Received', 'value', (select received_total from period_totals)),
    jsonb_build_object('name', 'Replacement Paid', 'value', (select paid_total from period_totals))
  ),
  'monthly', coalesce((
    select jsonb_agg(jsonb_build_object(
             'month', m.month,
             'received', m.received,
             'paid', m.paid,
             'transactions', coalesce(a.transactions, 0),
             'lines', coalesce(a.lines, 0)
           ) order by m.month)
    from monthly m
    left join monthly_activity a on a.month = m.month
  ), '[]'::jsonb),
  'party_outstanding', coalesce((
    select jsonb_agg(jsonb_build_object('party_id', party_id, 'party_name', party_name, 'balance', closing_balance) order by closing_balance desc, party_name)
    from (
      select * from party_closing
      where p_party_id is not null or closing_balance <> 0
         or exists (select 1 from period_lines l where l.party_id = party_closing.party_id)
      order by closing_balance desc, party_name
      limit 15
    ) pc
  ), '[]'::jsonb),
  'product_outstanding', coalesce((
    select jsonb_agg(jsonb_build_object('product_id', product_id, 'product_name', product_name, 'category', category, 'balance', closing_balance) order by closing_balance desc, product_name)
    from (
      select * from product_closing
      where p_product_id is not null or closing_balance <> 0
         or exists (select 1 from period_lines l where l.product_id = product_closing.product_id)
      order by closing_balance desc, product_name
      limit 15
    ) prc
  ), '[]'::jsonb),
  'top_parties', coalesce((
    select jsonb_agg(jsonb_build_object('party_id', party_id, 'party_name', party_name, 'balance', closing_balance) order by closing_balance desc, party_name)
    from (
      select * from party_closing
      where closing_balance > 0
      order by closing_balance desc, party_name
      limit 8
    ) tp
  ), '[]'::jsonb),
  'monthly_activity', coalesce((
    select jsonb_agg(jsonb_build_object('month', month, 'transactions', transactions, 'lines', lines) order by month)
    from monthly_activity
  ), '[]'::jsonb),
  'filters_echo', jsonb_build_object('date_from', p_date_from, 'date_to', p_date_to, 'party_id', p_party_id, 'product_id', p_product_id)
);
$$;

-- ---------------------------------------------------------------------------
-- get_report_lines: flattened filtered ledger lines for reports
-- ---------------------------------------------------------------------------
create or replace function public.get_report_lines(
  p_date_from date default null,
  p_date_to date default null,
  p_party_id uuid default null,
  p_product_id uuid default null,
  p_direction text default null, -- 'received' | 'paid' | null
  p_search text default null,
  p_limit int default null,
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
lines as (
  select
    ti.id as line_id,
    t.id as transaction_id,
    t.transaction_date,
    t.party_id,
    p.party_name,
    ti.product_id,
    pr.product_name,
    pr.category,
    ti.received_quantity,
    ti.replacement_paid_quantity,
    coalesce(nullif(btrim(ti.reference_number), ''), t.reference_number, '') as reference_number,
    coalesce(nullif(btrim(ti.notes), ''), t.notes, '') as notes
  from public.transaction_items ti
  join public.transactions t on t.id = ti.transaction_id
  join public.parties p on p.id = t.party_id
  join public.products pr on pr.id = ti.product_id
  cross join params s
  where (p_date_from is null or t.transaction_date >= p_date_from)
    and (p_date_to is null or t.transaction_date <= p_date_to)
    and (p_party_id is null or t.party_id = p_party_id)
    and (p_product_id is null or ti.product_id = p_product_id)
    and (p_direction is null
         or (p_direction = 'received' and ti.received_quantity > 0)
         or (p_direction = 'paid' and ti.replacement_paid_quantity > 0))
    and (s.search is null
         or p.party_name ilike '%' || s.search || '%'
         or pr.product_name ilike '%' || s.search || '%'
         or coalesce(t.reference_number, '') ilike '%' || s.search || '%'
         or coalesce(ti.reference_number, '') ilike '%' || s.search || '%'
         or coalesce(t.notes, '') ilike '%' || s.search || '%'
         or coalesce(ti.notes, '') ilike '%' || s.search || '%')
),
paged as (
  select *
  from lines
  order by transaction_date desc, transaction_id, product_name
  limit case when p_limit is null then null else greatest(1, least(p_limit, 5000)) end
  offset greatest(0, coalesce(p_offset, 0))
)
select jsonb_build_object(
  'total', (select count(*) from lines),
  'rows', coalesce((select jsonb_agg(row_to_json(x) order by x.transaction_date desc, x.transaction_id, x.product_name) from paged x), '[]'::jsonb)
);
$$;

-- ---------------------------------------------------------------------------
-- get_product_usage_history: transactions of one product across parties
-- ---------------------------------------------------------------------------
create or replace function public.get_product_usage_history(
  p_product_id uuid,
  p_limit int default 100,
  p_offset int default 0
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
with lines as (
  select
    ti.id as line_id,
    t.id as transaction_id,
    t.transaction_date,
    t.party_id,
    p.party_name,
    ti.received_quantity,
    ti.replacement_paid_quantity,
    coalesce(nullif(btrim(ti.reference_number), ''), t.reference_number, '') as reference_number,
    coalesce(nullif(btrim(ti.notes), ''), t.notes, '') as notes
  from public.transaction_items ti
  join public.transactions t on t.id = ti.transaction_id
  join public.parties p on p.id = t.party_id
  where ti.product_id = p_product_id
),
paged as (
  select * from lines
  order by transaction_date desc, transaction_id desc
  limit greatest(1, least(coalesce(p_limit, 100), 500)) offset greatest(0, coalesce(p_offset, 0))
)
select jsonb_build_object(
  'total', (select count(*) from lines),
  'rows', coalesce((select jsonb_agg(row_to_json(x)) from paged x), '[]'::jsonb)
);
$$;

revoke all on function public.get_dashboard(date, date, uuid, uuid) from public, anon;
revoke all on function public.get_report_lines(date, date, uuid, uuid, text, text, int, int) from public, anon;
revoke all on function public.get_product_usage_history(uuid, int, int) from public, anon;
grant execute on function public.get_dashboard(date, date, uuid, uuid) to authenticated;
grant execute on function public.get_report_lines(date, date, uuid, uuid, text, text, int, int) to authenticated;
grant execute on function public.get_product_usage_history(uuid, int, int) to authenticated;

-- ---------------------------------------------------------------------------
-- v_party_product_summary: party + product balances flattened for the UI
-- ---------------------------------------------------------------------------
create or replace view public.v_party_product_summary
with (security_invoker = true) as
select
  b.party_id,
  p.party_name,
  p.is_active as party_active,
  p.is_archived as party_archived,
  b.product_id,
  pr.product_name,
  pr.category,
  pr.is_active as product_active,
  pr.is_archived as product_archived,
  b.opening_quantity as opening_balance,
  b.total_received,
  b.total_replacement_paid,
  b.closing_balance as current_balance,
  b.last_transaction_date,
  b.transaction_count
from public.v_party_product_balances b
join public.parties p on p.id = b.party_id
join public.products pr on pr.id = b.product_id
where b.party_id is not null and b.product_id is not null;

grant select on public.v_party_product_summary to authenticated;
revoke all on public.v_party_product_summary from anon;

-- ---------------------------------------------------------------------------
-- Storage buckets + policies (attachments & import archives)
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values
  ('transaction-attachments', 'transaction-attachments', false),
  ('import-archives', 'import-archives', false)
on conflict (id) do nothing;

drop policy if exists "attachments_select_auth" on storage.objects;
create policy "attachments_select_auth" on storage.objects
  for select to authenticated
  using (bucket_id in ('transaction-attachments', 'import-archives'));

drop policy if exists "attachments_insert_auth" on storage.objects;
create policy "attachments_insert_auth" on storage.objects
  for insert to authenticated
  with check (bucket_id in ('transaction-attachments', 'import-archives'));

drop policy if exists "attachments_update_auth" on storage.objects;
create policy "attachments_update_auth" on storage.objects
  for update to authenticated
  using (bucket_id in ('transaction-attachments', 'import-archives'));

drop policy if exists "attachments_delete_auth" on storage.objects;
create policy "attachments_delete_auth" on storage.objects
  for delete to authenticated
  using (bucket_id in ('transaction-attachments', 'import-archives'));

notify pgrst, 'reload schema';
