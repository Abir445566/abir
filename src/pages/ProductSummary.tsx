import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Download, FileSpreadsheet, FileText, PackageSearch, Search, X } from 'lucide-react';
import { supabase, getErrorMessage } from '../lib/supabase';
import type { Party, Product } from '../lib/types';
import { cn, fmtDate, fmtQty } from '../lib/format';
import { DataTable, type Column } from '../components/DataTable';
import { PageHeader } from '../components/ui';
import { exportExcel, exportTablePdf } from '../lib/export';

interface SummaryRow {
  party_id: string;
  party_name: string;
  party_active: boolean;
  party_archived: boolean;
  product_id: string;
  product_name: string;
  category: string | null;
  product_active: boolean;
  product_archived: boolean;
  opening_balance: number;
  total_received: number;
  total_replacement_paid: number;
  current_balance: number;
  last_transaction_date: string | null;
  transaction_count: number;
}

export default function ProductSummary() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [rows, setRows] = useState<SummaryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [parties, setParties] = useState<Party[]>([]);
  const [products, setProducts] = useState<Product[]>([]);

  const [search, setSearch] = useState('');
  const [partyId, setPartyId] = useState('');
  const [productId, setProductId] = useState(searchParams.get('product') ?? '');
  const [showZero, setShowZero] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [sRes, pRes, prRes] = await Promise.all([
      supabase.from('v_party_product_summary').select('*').order('party_name').order('product_name'),
      supabase.from('parties').select('*').order('party_name'),
      supabase.from('products').select('*').order('product_name'),
    ]);
    if (sRes.error) setError(getErrorMessage(sRes.error));
    else setRows((sRes.data ?? []) as SummaryRow[]);
    if (pRes.data) setParties(pRes.data as Party[]);
    if (prRes.data) setProducts(prRes.data as Product[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (partyId && r.party_id !== partyId) return false;
      if (productId && r.product_id !== productId) return false;
      if (!showZero) {
        const hasActivity =
          Number(r.opening_balance) !== 0 || Number(r.total_received) !== 0 || Number(r.total_replacement_paid) !== 0 || Number(r.current_balance) !== 0;
        if (!hasActivity) return false;
      }
      if (!q) return true;
      return (
        r.party_name.toLowerCase().includes(q) ||
        r.product_name.toLowerCase().includes(q) ||
        (r.category ?? '').toLowerCase().includes(q)
      );
    });
  }, [rows, search, partyId, productId, showZero]);

  useEffect(() => {
    setPage(1);
  }, [search, partyId, productId, showZero, pageSize]);

  const totals = useMemo(
    () => ({
      opening: filtered.reduce((a, r) => a + Number(r.opening_balance), 0),
      received: filtered.reduce((a, r) => a + Number(r.total_received), 0),
      paid: filtered.reduce((a, r) => a + Number(r.total_replacement_paid), 0),
      closing: filtered.reduce((a, r) => a + Number(r.current_balance), 0),
    }),
    [filtered],
  );

  const paged = filtered.slice((page - 1) * pageSize, page * pageSize);

  const exportExcelList = () => {
    exportExcel(`product-summary-${new Date().toISOString().slice(0, 10)}.xlsx`, [
      {
        name: 'Product Summary',
        rows: [
          ['Party', 'Product', 'Category', 'Opening Balance', 'Total Received', 'Total Replacement Paid', 'Current Balance', 'Last Transaction', 'Transactions'],
          ...filtered.map((r) => [
            r.party_name,
            r.product_name,
            r.category ?? '',
            Number(r.opening_balance),
            Number(r.total_received),
            Number(r.total_replacement_paid),
            Number(r.current_balance),
            r.last_transaction_date ?? '',
            r.transaction_count,
          ]),
          ['GRAND TOTAL', '', '', totals.opening, totals.received, totals.paid, totals.closing, '', ''],
        ],
      },
    ]);
  };

  const exportPdfList = () => {
    exportTablePdf({
      meta: {
        title: 'Party Product Summary — All Parties',
        fileName: `product-summary-${new Date().toISOString().slice(0, 10)}.pdf`,
        orientation: 'landscape',
        meta: [
          { label: 'Rows', value: String(filtered.length) },
          { label: 'Party filter', value: parties.find((p) => p.id === partyId)?.party_name ?? 'All parties' },
          { label: 'Product filter', value: products.find((p) => p.id === productId)?.product_name ?? 'All products' },
        ],
      },
      columns: [
        { header: 'Party', dataKey: 'party_name' },
        { header: 'Product', dataKey: 'product_name' },
        { header: 'Category', render: (r) => String(r.category ?? '—') },
        { header: 'Opening', render: (r) => fmtQty(r.opening_balance) },
        { header: 'Total Received', render: (r) => fmtQty(r.total_received) },
        { header: 'Replacement Paid', render: (r) => fmtQty(r.total_replacement_paid) },
        { header: 'Current Balance', render: (r) => fmtQty(r.current_balance) },
        { header: 'Last Txn', render: (r) => fmtDate(String(r.last_transaction_date ?? '')) },
      ],
      rows: filtered as unknown as Record<string, unknown>[],
      summary: [
        { label: 'Total Opening', value: fmtQty(totals.opening) },
        { label: 'Total Received', value: fmtQty(totals.received) },
        { label: 'Total Replacement Paid', value: fmtQty(totals.paid) },
        { label: 'Grand Current Balance', value: fmtQty(totals.closing) },
      ],
      footNote: 'Every product balance is independent for each party and is never mixed with other products.',
    });
  };

  const columns: Column<SummaryRow>[] = [
    {
      key: 'party',
      header: 'Party',
      render: (r) => (
        <Link to={`/parties/${r.party_id}`} className="font-semibold text-navy-900 hover:text-sky-600 hover:underline">
          {r.party_name}
        </Link>
      ),
    },
    {
      key: 'product',
      header: 'Product',
      render: (r) => (
        <Link
          to={`/parties/${r.party_id}?product=${r.product_id}`}
          className="group inline-flex flex-col"
          title="Open this party's filtered ledger for this product"
        >
          <span className="font-semibold text-slate-700 group-hover:text-sky-600 group-hover:underline">{r.product_name}</span>
          {r.category && <span className="text-[11px] text-slate-400">{r.category}</span>}
        </Link>
      ),
    },
    { key: 'opening', header: 'Opening Balance', align: 'right', render: (r) => <span className="tabular-nums text-slate-600">{fmtQty(r.opening_balance)}</span> },
    { key: 'received', header: 'Total Received', align: 'right', render: (r) => <span className="tabular-nums font-medium text-emerald-600">{fmtQty(r.total_received)}</span> },
    { key: 'paid', header: 'Total Replacement Paid', align: 'right', render: (r) => <span className="tabular-nums font-medium text-pink-600">{fmtQty(r.total_replacement_paid)}</span> },
    {
      key: 'balance',
      header: 'Current Balance',
      align: 'right',
      render: (r) => (
        <span
          className={cn(
            'inline-flex min-w-[60px] justify-end rounded-lg px-2 py-1 tabular-nums text-sm font-bold',
            Number(r.current_balance) > 0
              ? 'bg-sky-50 text-navy-900'
              : Number(r.current_balance) < 0
                ? 'bg-rose-50 text-rose-700'
                : 'bg-slate-100 text-slate-500',
          )}
        >
          {fmtQty(r.current_balance)}
        </span>
      ),
    },
    {
      key: 'last',
      header: 'Last Transaction',
      render: (r) => <span className="whitespace-nowrap text-xs tabular-nums text-slate-500">{r.last_transaction_date ? fmtDate(r.last_transaction_date) : '—'}</span>,
    },
  ];

  const activeFilters = [partyId, productId, search].filter(Boolean).length;

  return (
    <div>
      <PageHeader
        title="Product Summary"
        subtitle="Product-wise opening, received, replacement paid and current balance for every party."
        actions={
          <>
            <button onClick={exportExcelList} className="btn-secondary btn-sm">
              <FileSpreadsheet className="h-4 w-4" /> Excel
            </button>
            <button onClick={exportPdfList} className="btn-secondary btn-sm">
              <FileText className="h-4 w-4" /> PDF
            </button>
          </>
        }
      />

      <div className="card mb-4 p-4 sm:p-5">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
          <div className="md:col-span-2">
            <label className="label">Search</label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Party, product or category…"
                className="input-sm !pl-9"
              />
            </div>
          </div>
          <div>
            <label className="label">Party</label>
            <select className="input-sm" value={partyId} onChange={(e) => setPartyId(e.target.value)}>
              <option value="">All parties</option>
              {parties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.party_name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Product</label>
            <select
              className="input-sm"
              value={productId}
              onChange={(e) => {
                setProductId(e.target.value);
                setSearchParams(e.target.value ? { product: e.target.value } : {}, { replace: true });
              }}
            >
              <option value="">All products</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.product_name}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-xs font-medium text-slate-600">
            <input type="checkbox" checked={showZero} onChange={(e) => setShowZero(e.target.checked)} className="h-3.5 w-3.5 rounded border-slate-300 text-sky-600" />
            Include products with zero balance
          </label>
          {activeFilters > 0 && (
            <button
              onClick={() => {
                setSearch('');
                setPartyId('');
                setProductId('');
                setSearchParams({}, { replace: true });
              }}
              className="btn-ghost btn-sm"
            >
              <X className="h-3.5 w-3.5" /> Clear filters
            </button>
          )}
        </div>
      </div>

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: 'Opening Balance', value: totals.opening, tone: 'text-slate-700' },
          { label: 'Total Received', value: totals.received, tone: 'text-emerald-600' },
          { label: 'Total Replacement Paid', value: totals.paid, tone: 'text-pink-600' },
          { label: 'Grand Current Balance', value: totals.closing, tone: 'text-navy-900' },
        ].map((s) => (
          <div key={s.label} className="card p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{s.label}</p>
            <p className={cn('mt-1 text-xl font-bold tabular-nums sm:text-2xl', s.tone)}>{fmtQty(s.value)}</p>
          </div>
        ))}
      </div>

      <DataTable
        columns={columns}
        rows={paged}
        loading={loading}
        error={error}
        onRetry={load}
        rowKey={(r) => `${r.party_id}:${r.product_id}`}
        page={page}
        pageSize={pageSize}
        total={filtered.length}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        emptyTitle="No product balances found"
        emptyDescription={activeFilters > 0 ? 'Try changing or clearing the filters.' : 'Record replacement entries to build product-wise balances.'}
        emptyIcon={<PackageSearch className="h-7 w-7" />}
      />

      <p className="mt-3 flex items-center gap-1.5 text-xs text-slate-400">
        <Download className="h-3.5 w-3.5" /> Click a product name to open that party&apos;s ledger filtered to that product.
      </p>
    </div>
  );
}
