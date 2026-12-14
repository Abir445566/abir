# AL MADANI ENTERPRISE — Battery Factory Replacement Management System

A production-ready web application for tracking **battery replacement ledgers** — not inventory.
For every party and every product independently:

```
Closing Balance = Opening Balance + Battery Received (Dabit) − Replacement Paid
```

The grand balance for a party is the sum of its per-product closing balances. No money, prices or
currency are tracked anywhere in the system.

Built with **React 18 + TypeScript + Vite + Tailwind CSS** on the front end and **Supabase**
(Postgres 17, Auth, Storage, Row-Level Security, atomic RPCs) on the back end.

---

## Live Supabase project

The app is wired directly to a live Supabase project through `.env`:

| Setting | Value |
| --- | --- |
| Project ref | `qmkcigubwvtyammugqlh` |
| Project URL | `https://qmkcigubwvtyammugqlh.supabase.co` |
| Frontend key | publishable key (`VITE_SUPABASE_ANON_KEY`) — safe for the browser |
| Database | Postgres 17 (`ap-northeast-1`) |

> The **service-role key is never used in frontend code**. All privileged writes go through
> `security definer` RPCs that check `auth.uid()` and are executable only by the `authenticated` role.

Copy `.env.example` to `.env` and fill in your own project URL + publishable/anon key if you ever
need to point the app at a different Supabase project.

---

## Getting started

```bash
npm install
npm run dev       # http://localhost:5173  (binds 0.0.0.0, works behind preview proxies)
npm run build     # type-check + production bundle into dist/
npm run preview   # serve the production build on http://localhost:4173
npm run lint      # tsc --noEmit
```

### First run

1. Open the app and click **Create account** on the login screen.
2. Enter an email and a password (minimum 6 characters). Email confirmation is disabled on the
   project, so you are signed in immediately. Every account shares the same authenticated workspace.
3. Add products (**Products**), parties (**Parties**), then start recording replacements
   (**New Replacement Entry**) — or migrate the existing Excel workbook (**Excel Import**).

---

## Modules

| Route | Module | Highlights |
| --- | --- | --- |
| `/` | **Dashboard** | KPI cards (Total Battery Received, Total Replacement Paid, Total Outstanding Balance, Total Parties, Total Products, Active Parties, Transactions), Received vs Paid donut, monthly trend, party-wise & product-wise outstanding, top parties, monthly activity; filters by year / month / custom range / party / product; clickable party names |
| `/parties` | **Parties** | Search, create, edit, activate/deactivate, archive, delete (blocked when history exists), PDF ledger, party product summary, outstanding balance |
| `/parties/:id` | **Party Detail** | Product summary, full ledger, opening-balance editor, monthly statement PDF, party ledger PDF, audit trail |
| `/products` | **Products** | Add / bulk add, rename, category, activate/deactivate, delete only when no history (otherwise archive), duplicate-name validation, usage history. **Adding a product never creates stock or changes a balance.** |
| `/transactions/new` | **New Replacement Entry** | Date, searchable party picker, reference, notes, multiple product lines (product / received qty / replacement-paid qty / ref-CN / notes), add & remove rows, atomic save, edit, print receipt, validation (non-negative, ≥1 line, not both zero, party required) |
| `/transactions` | **All Transactions** | Search, date / party / product filters, pagination, edit, delete, view, audit |
| `/transactions/:id/edit` | **Edit Entry** | Same editor in edit mode with audit history |
| `/ledgers` · `/ledgers/:id` | **Party Ledgers** | Columns: SL No, Date, Product, Previous Balance, Battery Received, Replacement Paid, Closing Balance, Reference/CN, Notes. Running balance **per product independently**, opening rows, date & product filters, historical statements only include transactions up to the selected date, PDF + print |
| `/product-summary` | **Product Summary** | Product, Opening, Total Received, Total Paid, Current Balance, zero-balance products, grand total; click a product → filtered history (`?product=`) |
| `/reports` | **Reports** | Daily / monthly / yearly / custom range / party-wise / product-wise / received / paid / outstanding, with filters, pagination, PDF and Excel export |
| `/import` | **Excel Import** | Drag-and-drop workbook migration with preview, reconciliation, error report, idempotent re-import and import history |
| `/settings` | **Settings** | Company profile, account & password change, database overview, security posture |

---

## Business rules implemented in the database

- Balances are **never stored**. Every ledger row, summary, dashboard KPI and report is computed by
  Postgres from `opening_balances`, `transactions` and `transaction_items`.
- Running balances are partitioned **by product** — one product's transactions never influence
  another product's running balance.
- **One opening balance per (party, product)** (`unique (party_id, product_id)`), so duplicate
  openings are impossible; `upsert_opening_balance` updates in place.
- **Carry-forward is automatic**: a ledger/statement with `date_to = D` starts from the closing
  balance of everything up to `D`; editing or deleting a transaction recalculates all later rows.
- Deleting a party or product that has transaction history is blocked by a trigger
  (`PARTY_HAS_HISTORY` / `PRODUCT_HAS_HISTORY`). Archive instead.
- Every write to `parties`, `products`, `transactions`, `transaction_items` and `opening_balances`
  is recorded in `audit_logs` (`old_data` / `new_data` JSONB) by a trigger.
- `save_transaction` is atomic: header + lines are saved in one transaction, edits replace the
  lines, and re-using an `import_key` returns the existing transaction (idempotent imports).

### Database schema (`supabase/migrations/`)

| File | Contents |
| --- | --- |
| `20261214000100_core_schema.sql` | Tables `parties`, `products`, `transactions`, `transaction_items`, `opening_balances`, `transaction_attachments`, `import_batches`, `audit_logs`; views `v_party_product_balances`, `v_party_balances`, `v_product_usage`, `v_party_product_summary`; `set_updated_at`, `audit_row_change` + audit triggers; indexes; RLS (`*_auth` policies) and grants |
| `20261214000200_functions_transactions_ledger.sql` | `assert_authenticated`, `get_party_ledger`, `get_party_product_summary`, `get_transactions_page`, `get_transaction_audit`, `get_party_audit` |
| `20261214000300_dashboard_reports_import.sql` | `save_transaction` (with `import_key`), `delete_transaction`, `upsert_opening_balance`, delete-protection triggers, `get_dashboard`, `get_report_lines`, `get_product_usage_history`, storage buckets `transaction-attachments` & `import-archives` (private) + policies |

RPCs are all `security definer`, `set search_path = public`, `revoke`d from `public`/`anon` and
`grant execute ... to authenticated`.

| RPC | Purpose |
| --- | --- |
| `save_transaction(p_transaction_id, p_party_id, p_transaction_date, p_reference_number, p_notes, p_items jsonb, p_import_key) → uuid` | Atomic create/update of a replacement entry; idempotent when `p_import_key` is supplied |
| `delete_transaction(p_transaction_id)` | Delete an entry (lines cascade) |
| `upsert_opening_balance(p_party_id, p_product_id, p_opening_date, p_opening_quantity, p_notes) → uuid` | Create or update the single opening balance for a party + product |
| `get_party_ledger(p_party_id, p_date_from, p_date_to, p_product_id)` | Running ledger rows (`opening` / `transaction`) with previous & closing balances per product |
| `get_party_product_summary(p_party_id, p_date_to)` | Opening, received, paid, current balance, last date, count per product |
| `get_transactions_page(p_date_from, p_date_to, p_party_id, p_product_id, p_search, p_limit, p_offset)` | Paged entries with nested product lines |
| `get_transaction_audit(p_transaction_id, p_limit)` · `get_party_audit(p_party_id, p_limit)` | Audit trails |
| `get_dashboard(p_date_from, p_date_to, p_party_id, p_product_id)` | KPIs + chart series in one round trip |
| `get_report_lines(p_date_from, p_date_to, p_party_id, p_product_id, p_direction, p_search, p_limit, p_offset)` | Flat report lines (`received` / `paid`) |
| `get_product_usage_history(p_product_id, p_limit, p_offset)` | Transactions that used a product |

Storage buckets: `transaction-attachments` and `import-archives` (both **private**, authenticated-only
policies). The app never needs a service-role key for them.

---

## Excel migration

`Excel Import` reads the legacy workbook (e.g. `AL MADANI ENTERPRISE COMPANY REPLACE (3).xlsx`):

- Detects columns by header heuristics (SL, Date, Product, Previous Balance, Battery Received,
  Replacement Paid, Closing Balance, Reference/CN, Notes).
- Treats each ledger sheet as one party (sheet name = party name, editable in the preview).
  `Fariya International Ledger 1` and `Ledger 2` stay **two separate parties** — never merged.
- Skips Summary / Dashboard sheets; flags ambiguous rows (missing date, negative qty, no qty)
  for manual review instead of inventing values.
- Extracts opening balances, reconciles the computed closing balance against the workbook's own
  closing balance and shows mismatches before anything is written.
- Imports idempotently with `partyImportKey(fileHash, sheetName, rowNumber)` as `import_key`, so a
  re-import skips already-imported rows and reports them as "already imported".
- Produces a downloadable error / reconciliation report (`.xlsx`) and logs each run in
  `import_batches` (optionally archiving the original file to `import-archives`).

> Product names in the workbook are treated as ledger categories — importing never creates stock
> or alters balances other than the actual historical quantities.

---

## Security

- Supabase Auth (email + password), session persisted and refreshed by `supabase-js`.
- Every route except `/login` is protected (`ProtectedRoute` + auth listener).
- Row-Level Security on all tables; `anon` has no grants.
- All privileged operations are `security definer` RPCs that call `assert_authenticated()`.
- Audit trail on all business tables.
- Only the publishable key is shipped to the browser.

---

## Project structure

```
src/
  App.tsx                 routes + protected layout
  main.tsx                entry point
  index.css               Tailwind + Inter font + design tokens
  layout/Layout.tsx       navy sidebar + top bar shell
  components/ui.tsx       Spinner, Skeletons, EmptyState, ErrorState, Modal, ConfirmDialog, Pagination, StatusChip, PageHeader
  components/DataTable.tsx generic typed table
  context/AuthContext.tsx AuthProvider / useAuth
  context/ToastContext.tsx ToastProvider / useToast
  lib/supabase.ts         client + error helpers
  lib/types.ts            shared TypeScript interfaces
  lib/format.ts           quantity / date / CSV formatting
  lib/export.ts           PDF (jspdf + autotable) & Excel (xlsx) exports
  lib/excelImport.ts      workbook parser & reconciliation
  pages/                  Dashboard, Parties, PartyDetail, Products, TransactionEntry, Transactions,
                          Ledgers, ProductSummary, Reports, ExcelImport, Settings, Login
supabase/migrations/      SQL migrations applied to the live project
```

## Design

Navy/blue brand identity (`navy` Tailwind palette), white cards, rounded corners, responsive from
mobile to wide desktop, recharts visualisations, loading skeletons, toast notifications, confirmation
dialogs and explicit empty/error states throughout. No mock data, no hardcoded balances — every
number comes from Supabase.
