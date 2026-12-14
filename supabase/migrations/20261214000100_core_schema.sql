-- ============================================================================
-- AL MADANI ENTERPRISE – Battery Factory Replacement Management System
-- Migration 01: Core schema, constraints, indexes, triggers, audit, RLS, views
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Helper: updated_at trigger
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- parties
-- ---------------------------------------------------------------------------
create table if not exists public.parties (
  id             uuid primary key default gen_random_uuid(),
  party_name     text not null check (length(btrim(party_name)) > 0),
  contact_person text,
  phone          text,
  address        text,
  notes          text,
  is_active      boolean not null default true,
  is_archived    boolean not null default false,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create unique index if not exists parties_name_unique_active
  on public.parties (lower(btrim(party_name))) where is_archived = false;
create index if not exists parties_name_idx on public.parties (lower(btrim(party_name)));
create index if not exists parties_active_idx on public.parties (is_active, is_archived);

drop trigger if exists trg_parties_updated_at on public.parties;
create trigger trg_parties_updated_at before update on public.parties
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- products
-- ---------------------------------------------------------------------------
create table if not exists public.products (
  id           uuid primary key default gen_random_uuid(),
  product_name text not null check (length(btrim(product_name)) > 0),
  category     text,
  description  text,
  is_active    boolean not null default true,
  is_archived  boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create unique index if not exists products_name_unique_active
  on public.products (lower(btrim(product_name))) where is_archived = false;
create index if not exists products_name_idx on public.products (lower(btrim(product_name)));
create index if not exists products_active_idx on public.products (is_active, is_archived);

drop trigger if exists trg_products_updated_at on public.products;
create trigger trg_products_updated_at before update on public.products
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- transactions (header)
-- ---------------------------------------------------------------------------
create table if not exists public.transactions (
  id               uuid primary key default gen_random_uuid(),
  party_id         uuid not null references public.parties(id) on delete restrict,
  transaction_date date not null,
  reference_number text,
  notes            text,
  source           text not null default 'manual' check (source in ('manual', 'excel_import')),
  import_key       text,
  created_by       uuid references auth.users(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create unique index if not exists transactions_import_key_unique
  on public.transactions (import_key) where import_key is not null;
create index if not exists transactions_party_date_idx on public.transactions (party_id, transaction_date);
create index if not exists transactions_date_idx on public.transactions (transaction_date);
create index if not exists transactions_created_by_idx on public.transactions (created_by);

drop trigger if exists trg_transactions_updated_at on public.transactions;
create trigger trg_transactions_updated_at before update on public.transactions
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- transaction_items (product lines)
-- ---------------------------------------------------------------------------
create table if not exists public.transaction_items (
  id                        uuid primary key default gen_random_uuid(),
  transaction_id            uuid not null references public.transactions(id) on delete cascade,
  product_id                uuid not null references public.products(id) on delete restrict,
  received_quantity         numeric(14, 2) not null default 0 check (received_quantity >= 0),
  replacement_paid_quantity numeric(14, 2) not null default 0 check (replacement_paid_quantity >= 0),
  reference_number          text,
  notes                     text,
  created_at                timestamptz not null default now(),
  constraint transaction_items_positive_qty check (received_quantity + replacement_paid_quantity > 0)
);

create index if not exists transaction_items_txn_idx on public.transaction_items (transaction_id);
create index if not exists transaction_items_product_idx on public.transaction_items (product_id);

-- ---------------------------------------------------------------------------
-- opening_balances (one per party + product – no duplicate opening balances)
-- ---------------------------------------------------------------------------
create table if not exists public.opening_balances (
  id               uuid primary key default gen_random_uuid(),
  party_id         uuid not null references public.parties(id) on delete restrict,
  product_id       uuid not null references public.products(id) on delete restrict,
  opening_date     date not null default current_date,
  opening_quantity numeric(14, 2) not null default 0,
  notes            text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint opening_balances_party_product_unique unique (party_id, product_id)
);

create index if not exists opening_balances_party_idx on public.opening_balances (party_id);
create index if not exists opening_balances_product_idx on public.opening_balances (product_id);

drop trigger if exists trg_opening_balances_updated_at on public.opening_balances;
create trigger trg_opening_balances_updated_at before update on public.opening_balances
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- documents (receipt attachments / import archives – metadata for storage)
-- ---------------------------------------------------------------------------
create table if not exists public.transaction_attachments (
  id             uuid primary key default gen_random_uuid(),
  transaction_id uuid not null references public.transactions(id) on delete cascade,
  file_path      text not null,
  file_name      text not null,
  mime_type      text,
  size_bytes     bigint,
  uploaded_by    uuid default auth.uid(),
  created_at     timestamptz not null default now()
);
create index if not exists transaction_attachments_txn_idx on public.transaction_attachments (transaction_id);

-- ---------------------------------------------------------------------------
-- import_batches (Excel migration log)
-- ---------------------------------------------------------------------------
create table if not exists public.import_batches (
  id          uuid primary key default gen_random_uuid(),
  file_name   text,
  file_path   text,
  sheet_name  text,
  party_id    uuid references public.parties(id) on delete set null,
  imported_by uuid default auth.uid(),
  summary     jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists import_batches_created_idx on public.import_batches (created_at desc);

-- ---------------------------------------------------------------------------
-- audit_logs (immutable audit trail, written by triggers)
-- ---------------------------------------------------------------------------
create table if not exists public.audit_logs (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid,
  action      text not null,
  entity_type text not null,
  entity_id   uuid,
  old_data    jsonb,
  new_data    jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists audit_logs_entity_idx on public.audit_logs (entity_type, entity_id);
create index if not exists audit_logs_created_idx on public.audit_logs (created_at desc);
create index if not exists audit_logs_user_idx on public.audit_logs (user_id);

-- ---------------------------------------------------------------------------
-- Audit trigger function (security definer so writes bypass RLS)
-- ---------------------------------------------------------------------------
create or replace function public.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_action    text;
  v_entity_id uuid;
  v_old       jsonb;
  v_new       jsonb;
begin
  if tg_op = 'INSERT' then
    v_action := 'create';
    v_new := to_jsonb(new);
    v_old := null;
    v_entity_id := (v_new ->> 'id')::uuid;
  elsif tg_op = 'UPDATE' then
    v_action := 'update';
    v_new := to_jsonb(new);
    v_old := to_jsonb(old);
    v_entity_id := (v_new ->> 'id')::uuid;
  elsif tg_op = 'DELETE' then
    v_action := 'delete';
    v_old := to_jsonb(old);
    v_new := null;
    v_entity_id := (v_old ->> 'id')::uuid;
  else
    return null;
  end if;

  insert into public.audit_logs (user_id, action, entity_type, entity_id, old_data, new_data)
  values (auth.uid(), v_action, tg_table_name, v_entity_id, v_old, v_new);

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_audit_parties on public.parties;
create trigger trg_audit_parties after insert or update or delete on public.parties
  for each row execute function public.audit_row_change();

drop trigger if exists trg_audit_products on public.products;
create trigger trg_audit_products after insert or update or delete on public.products
  for each row execute function public.audit_row_change();

drop trigger if exists trg_audit_transactions on public.transactions;
create trigger trg_audit_transactions after insert or update or delete on public.transactions
  for each row execute function public.audit_row_change();

drop trigger if exists trg_audit_transaction_items on public.transaction_items;
create trigger trg_audit_transaction_items after insert or update or delete on public.transaction_items
  for each row execute function public.audit_row_change();

drop trigger if exists trg_audit_opening_balances on public.opening_balances;
create trigger trg_audit_opening_balances after insert or update or delete on public.opening_balances
  for each row execute function public.audit_row_change();

-- ============================================================================
-- VIEWS (security_invoker so RLS applies to the caller)
-- ============================================================================

-- Party + product balances (all time)
create or replace view public.v_party_product_balances
with (security_invoker = true) as
with ob as (
  select party_id, product_id,
         sum(opening_quantity) as opening_quantity,
         min(opening_date) as opening_date
  from public.opening_balances
  group by party_id, product_id
), tx as (
  select t.party_id, ti.product_id,
         sum(ti.received_quantity) as total_received,
         sum(ti.replacement_paid_quantity) as total_replacement_paid,
         count(distinct t.id) as transaction_count,
         max(t.transaction_date) as last_transaction_date
  from public.transaction_items ti
  join public.transactions t on t.id = ti.transaction_id
  group by t.party_id, ti.product_id
)
select
  coalesce(ob.party_id, tx.party_id) as party_id,
  coalesce(ob.product_id, tx.product_id) as product_id,
  coalesce(ob.opening_quantity, 0) as opening_quantity,
  coalesce(tx.total_received, 0) as total_received,
  coalesce(tx.total_replacement_paid, 0) as total_replacement_paid,
  coalesce(ob.opening_quantity, 0) + coalesce(tx.total_received, 0) - coalesce(tx.total_replacement_paid, 0) as closing_balance,
  ob.opening_date,
  coalesce(tx.transaction_count, 0) as transaction_count,
  tx.last_transaction_date
from ob
full join tx on tx.party_id = ob.party_id and tx.product_id = ob.product_id;

-- Party grand balances
create or replace view public.v_party_balances
with (security_invoker = true) as
select
  p.id as party_id,
  p.party_name,
  p.contact_person,
  p.phone,
  p.address,
  p.notes,
  p.is_active,
  p.is_archived,
  p.created_at,
  coalesce(sum(b.opening_quantity), 0) as opening_balance,
  coalesce(sum(b.total_received), 0) as total_received,
  coalesce(sum(b.total_replacement_paid), 0) as total_replacement_paid,
  coalesce(sum(b.closing_balance), 0) as closing_balance,
  count(b.product_id) filter (
    where b.product_id is not null
      and (coalesce(b.opening_quantity, 0) <> 0 or b.total_received <> 0 or b.total_replacement_paid <> 0)
  )::int as products_count,
  max(b.last_transaction_date) as last_transaction_date,
  coalesce(sum(b.transaction_count), 0)::bigint as transaction_count
from public.parties p
left join public.v_party_product_balances b on b.party_id = p.id
group by p.id;

-- Product usage history
create or replace view public.v_product_usage
with (security_invoker = true) as
select
  pr.id as product_id,
  pr.product_name,
  pr.category,
  pr.description,
  pr.is_active,
  pr.is_archived,
  pr.created_at,
  count(distinct t.party_id)::int as parties_count,
  count(distinct t.id)::int as transactions_count,
  coalesce(sum(ti.received_quantity), 0) as total_received,
  coalesce(sum(ti.replacement_paid_quantity), 0) as total_replacement_paid,
  coalesce(sum(ti.received_quantity - ti.replacement_paid_quantity), 0) as net_quantity,
  max(t.transaction_date) as last_used_date
from public.products pr
left join public.transaction_items ti on ti.product_id = pr.id
left join public.transactions t on t.id = ti.transaction_id
group by pr.id;

-- ============================================================================
-- RLS
-- ============================================================================
alter table public.parties enable row level security;
alter table public.products enable row level security;
alter table public.transactions enable row level security;
alter table public.transaction_items enable row level security;
alter table public.opening_balances enable row level security;
alter table public.audit_logs enable row level security;
alter table public.import_batches enable row level security;
alter table public.transaction_attachments enable row level security;

-- parties
drop policy if exists parties_select_auth on public.parties;
create policy parties_select_auth on public.parties for select to authenticated using (true);
drop policy if exists parties_insert_auth on public.parties;
create policy parties_insert_auth on public.parties for insert to authenticated with check (true);
drop policy if exists parties_update_auth on public.parties;
create policy parties_update_auth on public.parties for update to authenticated using (true) with check (true);
drop policy if exists parties_delete_auth on public.parties;
create policy parties_delete_auth on public.parties for delete to authenticated using (true);

-- products
drop policy if exists products_select_auth on public.products;
create policy products_select_auth on public.products for select to authenticated using (true);
drop policy if exists products_insert_auth on public.products;
create policy products_insert_auth on public.products for insert to authenticated with check (true);
drop policy if exists products_update_auth on public.products;
create policy products_update_auth on public.products for update to authenticated using (true) with check (true);
drop policy if exists products_delete_auth on public.products;
create policy products_delete_auth on public.products for delete to authenticated using (true);

-- transactions
drop policy if exists transactions_select_auth on public.transactions;
create policy transactions_select_auth on public.transactions for select to authenticated using (true);
drop policy if exists transactions_insert_auth on public.transactions;
create policy transactions_insert_auth on public.transactions for insert to authenticated with check (true);
drop policy if exists transactions_update_auth on public.transactions;
create policy transactions_update_auth on public.transactions for update to authenticated using (true) with check (true);
drop policy if exists transactions_delete_auth on public.transactions;
create policy transactions_delete_auth on public.transactions for delete to authenticated using (true);

-- transaction_items
drop policy if exists transaction_items_select_auth on public.transaction_items;
create policy transaction_items_select_auth on public.transaction_items for select to authenticated using (true);
drop policy if exists transaction_items_insert_auth on public.transaction_items;
create policy transaction_items_insert_auth on public.transaction_items for insert to authenticated with check (true);
drop policy if exists transaction_items_update_auth on public.transaction_items;
create policy transaction_items_update_auth on public.transaction_items for update to authenticated using (true) with check (true);
drop policy if exists transaction_items_delete_auth on public.transaction_items;
create policy transaction_items_delete_auth on public.transaction_items for delete to authenticated using (true);

-- opening_balances
drop policy if exists opening_balances_select_auth on public.opening_balances;
create policy opening_balances_select_auth on public.opening_balances for select to authenticated using (true);
drop policy if exists opening_balances_insert_auth on public.opening_balances;
create policy opening_balances_insert_auth on public.opening_balances for insert to authenticated with check (true);
drop policy if exists opening_balances_update_auth on public.opening_balances;
create policy opening_balances_update_auth on public.opening_balances for update to authenticated using (true) with check (true);
drop policy if exists opening_balances_delete_auth on public.opening_balances;
create policy opening_balances_delete_auth on public.opening_balances for delete to authenticated using (true);

-- audit_logs: read-only for authenticated; rows are written by security definer triggers
drop policy if exists audit_logs_select_auth on public.audit_logs;
create policy audit_logs_select_auth on public.audit_logs for select to authenticated using (true);

-- import_batches
drop policy if exists import_batches_select_auth on public.import_batches;
create policy import_batches_select_auth on public.import_batches for select to authenticated using (true);
drop policy if exists import_batches_insert_auth on public.import_batches;
create policy import_batches_insert_auth on public.import_batches for insert to authenticated with check (true);

-- transaction_attachments
drop policy if exists transaction_attachments_select_auth on public.transaction_attachments;
create policy transaction_attachments_select_auth on public.transaction_attachments for select to authenticated using (true);
drop policy if exists transaction_attachments_insert_auth on public.transaction_attachments;
create policy transaction_attachments_insert_auth on public.transaction_attachments for insert to authenticated with check (true);
drop policy if exists transaction_attachments_update_auth on public.transaction_attachments;
create policy transaction_attachments_update_auth on public.transaction_attachments for update to authenticated using (true) with check (true);
drop policy if exists transaction_attachments_delete_auth on public.transaction_attachments;
create policy transaction_attachments_delete_auth on public.transaction_attachments for delete to authenticated using (true);

-- ============================================================================
-- Grants
-- ============================================================================
grant usage on schema public to authenticated;

grant select, insert, update, delete on public.parties to authenticated;
grant select, insert, update, delete on public.products to authenticated;
grant select, insert, update, delete on public.transactions to authenticated;
grant select, insert, update, delete on public.transaction_items to authenticated;
grant select, insert, update, delete on public.opening_balances to authenticated;
grant select, insert, update, delete on public.transaction_attachments to authenticated;
grant select, insert on public.import_batches to authenticated;
grant select on public.audit_logs to authenticated;
grant select on public.v_party_product_balances to authenticated;
grant select on public.v_party_balances to authenticated;
grant select on public.v_product_usage to authenticated;

revoke all on public.parties from anon;
revoke all on public.products from anon;
revoke all on public.transactions from anon;
revoke all on public.transaction_items from anon;
revoke all on public.opening_balances from anon;
revoke all on public.audit_logs from anon;
revoke all on public.import_batches from anon;
revoke all on public.transaction_attachments from anon;
revoke all on public.v_party_product_balances from anon;
revoke all on public.v_party_balances from anon;
revoke all on public.v_product_usage from anon;

comment on table public.parties is 'AL MADANI ENTERPRISE replacement parties (customers / dealers)';
comment on table public.products is 'Battery products used to identify replacement ledger lines. Products never create stock.';
comment on table public.transactions is 'Replacement ledger header. One header per entry, one or many product lines.';
comment on table public.transaction_items is 'Replacement ledger lines: battery received (dabit) and replacement paid quantities per product.';
comment on table public.opening_balances is 'Opening carried-forward balance per party + product (unique pair).';
comment on table public.audit_logs is 'Immutable audit trail written by database triggers.';

notify pgrst, 'reload schema';
