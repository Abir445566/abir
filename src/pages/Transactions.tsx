import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Pencil,
  Plus,
  Printer,
  ReceiptText,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { supabase, getErrorMessage } from '../lib/supabase';
import type { Party, Product, TransactionRow } from '../lib/types';
import { fmtDate, fmtDateTime, fmtQty } from '../lib/format';
import { useToast } from '../context/ToastContext';
import { ConfirmDialog, EmptyState, Modal, PageHeader, Spinner } from '../components/ui';
import { DataTable, type Column } from '../components/DataTable';
import { exportExcel, exportTablePdf } from '../lib/export';

export default function Transactions() {
  const navigate = useNavigate();
  const toast = useToast();

  const [rows, setRows] = useState<TransactionRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [parties, setParties] = useState<Party[]>([]);
  const [products, setProducts] = useState<Product[]>([]);

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [partyId, setPartyId] = useState('');
  const [productId, setProductId] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const [detail, setDetail] = useState<TransactionRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TransactionRow | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, partyId, productId, fromDate, toDate, pageSize]);

  useEffect(() => {
    (async () => {
      const [pRes, prRes] = await Promise.all([
        supabase.from('parties').select('*').eq('is_archived', false).order('party_name'),
        supabase.from('products').select('*').eq('is_archived', false).order('product_name'),
      ]);
      if (pRes.data) setParties(pRes.data as Party[]);
      if (prRes.data) setProducts(prRes.data as Product[]);
    })();
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { data, error: err } = await supabase.rpc('get_transactions_page', {
      p_date_from: fromDate || null,
      p_date_to: toDate || null,
      p_party_id: partyId || null,
      p_product_id: productId || null,
      p_search: debouncedSearch || null,
      p_limit: pageSize,
      p_offset: (page - 1) * pageSize,
    });
    if (err) {
      setError(getErrorMessage(err));
      setLoading(false);
      return;
    }
    const payload = data as { total?: number; rows?: TransactionRow[] } | null;
    setRows(payload?.rows ?? []);
    setTotal(payload?.total ?? 0);
    setLoading(false);
  }, [fromDate, toDate, partyId, productId, debouncedSearch, page, pageSize]);

  useEffect(() => {
    load();
  }, [load]);

  const activeFilters = [partyId, productId, fromDate, toDate, debouncedSearch].filter(Boolean).length;

  const clearFilters = () => {
    setSearch('');
    setDebouncedSearch('');
    setPartyId('');
    setProductId('');
    setFromDate('');
    setToDate('');
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const { error: err } = await supabase.rpc('delete_transaction', { p_transaction_id: deleteTarget.id });
      if (err) {
        toast.error('Could not delete transaction', getErrorMessage(err));
      } else {
        toast.success('Transaction deleted', 'All subsequent balances were recalculated automatically.');
        setDeleteTarget(null);
        await load();
      }
    } finally {
      setDeleting(false);
    }
  };

  const fetchAllForExport = async () => {
    const { data, error: err } = await supabase.rpc('get_transactions_page', {
      p_date_from: fromDate || null,
      p_date_to: toDate || null,
      p_party_id: partyId || null,
      p_product_id: productId || null,
      p_search: debouncedSearch || null,
      p_limit: 500,
      p_offset: 0,
    });
    if (err) {
      toast.error('Export failed', getErrorMessage(err));
      return null;
    }
    const payload = data as { total?: number; rows?: TransactionRow[] } | null;
    if ((payload?.total ?? 0) > 500) {
      toast.info('Export limited to the latest 500 transactions', 'Narrow the date range to export more.');
    }
    return payload?.rows ?? [];
  };

  const exportExcelList = async () => {
    setExporting(true);
    try {
      const all = await fetchAllForExport();
      if (!all) return;
      const flat: (string | number)[][] = [
        ['Transaction Date', 'Party', 'Product', 'Battery Received', 'Replacement Paid', 'Reference / CN', 'Line Notes', 'Transaction Reference', 'Transaction Notes', 'Source'],
      ];
      all.forEach((t) => {
        t.items.forEach((it) => {
          flat.push([
            t.transaction_date,
            t.party_name,
            it.product_name,
            Number(it.received_quantity),
            Number(it.replacement_paid_quantity),
            it.reference_number ?? '',
            it.notes ?? '',
            t.reference_number ?? '',
            t.notes ?? '',
            t.source === 'excel_import' ? 'Excel Import' : 'Manual',
          ]);
        });
      });
      exportExcel(`transactions-${new Date().toISOString().slice(0, 10)}.xlsx`, [{ name: 'Transactions', rows: flat }]);
    } finally {
      setExporting(false);
    }
  };

  const exportPdfList = async () => {
    setExporting(true);
    try {
      const all = await fetchAllForExport();
      if (!all) return;
      const flatRows: Record<string, unknown>[] = [];
      all.forEach((t) => {
        t.items.forEach((it) => {
          flatRows.push({
            date: fmtDate(t.transaction_date),
            party: t.party_name,
            product: it.product_name,
            recv: fmtQty(it.received_quantity),
            paid: fmtQty(it.replacement_paid_quantity),
            ref: it.reference_number || t.reference_number || '—',
            notes: it.notes || t.notes || '',
          });
        });
      });
      exportTablePdf({
        meta: {
          title: 'All Replacement Transactions',
          fileName: `transactions-${new Date().toISOString().slice(0, 10)}.pdf`,
          orientation: 'landscape',
          meta: [
            { label: 'Records', value: String(all.length) },
            { label: 'Period', value: `${fromDate ? fmtDate(fromDate) : 'Beginning'} → ${toDate ? fmtDate(toDate) : 'Today'}` },
          ],
        },
        columns: [
          { header: 'Date', dataKey: 'date' },
          { header: 'Party', dataKey: 'party' },
          { header: 'Product', dataKey: 'product' },
          { header: 'Battery Received', dataKey: 'recv' },
          { header: 'Replacement Paid', dataKey: 'paid' },
          { header: 'Reference / CN', dataKey: 'ref' },
          { header: 'Notes', dataKey: 'notes' },
        ],
        rows: flatRows,
        summary: [
          { label: 'Total Received', value: fmtQty(flatRows.reduce((a, r) => a + Number(String(r.recv).replace(/,/g, '')), 0)) },
          { label: 'Total Replacement Paid', value: fmtQty(flatRows.reduce((a, r) => a + Number(String(r.paid).replace(/,/g, '')), 0)) },
        ],
      });
    } finally {
      setExporting(false);
    }
  };

  const columns: Column<TransactionRow>[] = useMemo(
    () => [
      {
        key: 'date',
        header: 'Date',
        render: (t) => <span className="whitespace-nowrap font-semibold tabular-nums text-navy-900">{fmtDate(t.transaction_date)}</span>,
      },
      {
        key: 'party',
        header: 'Party',
        render: (t) => (
          <Link
            to={`/parties/${t.party_id}`}
            onClick={(e) => e.stopPropagation()}
            className="font-semibold text-sky-700 hover:underline"
          >
            {t.party_name}
          </Link>
        ),
      },
      {
        key: 'items',
        header: 'Products',
        render: (t) => (
          <div className="flex max-w-[360px] flex-wrap gap-1.5">
            {t.items.map((it) => (
              <span key={it.id} className="chip bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-200">
                {it.product_name}
                {Number(it.received_quantity) > 0 && <span className="text-emerald-600"> +{fmtQty(it.received_quantity)}</span>}
                {Number(it.replacement_paid_quantity) > 0 && <span className="text-pink-600"> −{fmtQty(it.replacement_paid_quantity)}</span>}
              </span>
            ))}
          </div>
        ),
      },
      {
        key: 'recv',
        header: 'Received',
        align: 'right',
        render: (t) => (
          <span className="tabular-nums font-bold text-emerald-600">
            {fmtQty(t.items.reduce((a, i) => a + Number(i.received_quantity), 0))}
          </span>
        ),
      },
      {
        key: 'paid',
        header: 'Replacement Paid',
        align: 'right',
        render: (t) => (
          <span className="tabular-nums font-bold text-pink-600">
            {fmtQty(t.items.reduce((a, i) => a + Number(i.replacement_paid_quantity), 0))}
          </span>
        ),
      },
      {
        key: 'ref',
        header: 'Reference',
        render: (t) => (
          <span className="block max-w-[160px] truncate text-slate-600" title={t.reference_number ?? ''}>
            {t.reference_number || '—'}
          </span>
        ),
      },
      {
        key: 'source',
        header: 'Source',
        render: (t) =>
          t.source === 'excel_import' ? (
            <span className="chip bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-200">Excel</span>
          ) : (
            <span className="chip bg-sky-50 text-sky-700 ring-1 ring-inset ring-sky-200">Manual</span>
          ),
      },
      {
        key: 'actions',
        header: 'Actions',
        align: 'right',
        render: (t) => (
          <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
            <button onClick={() => setDetail(t)} title="View details" className="rounded-lg p-2 text-slate-500 transition hover:bg-sky-50 hover:text-sky-600">
              <Eye className="h-4 w-4" />
            </button>
            <button onClick={() => navigate(`/transactions/${t.id}/edit`)} title="Edit" className="rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 hover:text-navy-900">
              <Pencil className="h-4 w-4" />
            </button>
            <button onClick={() => setDeleteTarget(t)} title="Delete" className="rounded-lg p-2 text-slate-500 transition hover:bg-rose-50 hover:text-rose-600">
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        ),
      },
    ],
    [navigate],
  );

  return (
    <div>
      <PageHeader
        title="All Transactions"
        subtitle="Every replacement entry across all parties, with search, filters and exports."
        actions={
          <>
            <button onClick={exportExcelList} disabled={exporting} className="btn-secondary btn-sm">
              <FileSpreadsheet className="h-4 w-4" /> Excel
            </button>
            <button onClick={exportPdfList} disabled={exporting} className="btn-secondary btn-sm">
              <FileText className="h-4 w-4" /> PDF
            </button>
            <Link to="/transactions/new" className="btn-accent btn-sm">
              <Plus className="h-4 w-4" /> New Entry
            </Link>
          </>
        }
      />

      {/* Filters */}
      <div className="card mb-4 p-4 sm:p-5">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-6">
          <div className="xl:col-span-2">
            <label className="label">Search</label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Party, product, reference, notes…"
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
            <select className="input-sm" value={productId} onChange={(e) => setProductId(e.target.value)}>
              <option value="">All products</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.product_name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">From</label>
            <input type="date" className="input-sm" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
          </div>
          <div>
            <label className="label">To</label>
            <input type="date" className="input-sm" value={toDate} onChange={(e) => setToDate(e.target.value)} />
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-slate-500">
            {activeFilters > 0 ? `${activeFilters} filter${activeFilters === 1 ? '' : 's'} active` : 'No filters applied'} ·{' '}
            <span className="font-semibold text-slate-700">{total.toLocaleString()}</span> transaction{total === 1 ? '' : 's'}
          </span>
          {activeFilters > 0 && (
            <button onClick={clearFilters} className="btn-ghost btn-sm">
              <X className="h-3.5 w-3.5" /> Clear filters
            </button>
          )}
        </div>
      </div>

      <DataTable
        columns={columns}
        rows={rows}
        loading={loading}
        error={error}
        onRetry={load}
        rowKey={(r) => r.id}
        onRowClick={(r) => setDetail(r)}
        page={page}
        pageSize={pageSize}
        total={total}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        emptyTitle="No transactions found"
        emptyDescription={activeFilters > 0 ? 'Try changing or clearing the filters.' : 'Create your first replacement entry to see it here.'}
        emptyIcon={<ReceiptText className="h-7 w-7" />}
        emptyAction={
          activeFilters === 0 && (
            <Link to="/transactions/new" className="btn-accent btn-sm">
              <Plus className="h-4 w-4" /> New Replacement Entry
            </Link>
          )
        }
      />

      {/* Detail modal */}
      <Modal
        open={!!detail}
        onClose={() => setDetail(null)}
        title="Transaction Details"
        size="lg"
        footer={
          detail && (
            <>
              <button
                onClick={() => {
                  setDeleteTarget(detail);
                  setDetail(null);
                }}
                className="btn-danger btn-sm"
              >
                <Trash2 className="h-4 w-4" /> Delete
              </button>
              <button onClick={() => navigate(`/transactions/${detail.id}/edit`)} className="btn-primary btn-sm">
                <Pencil className="h-4 w-4" /> Edit transaction
              </button>
              <button
                onClick={() => {
                  exportTablePdf({
                    meta: {
                      title: `Replacement Receipt — ${detail.party_name}`,
                      fileName: `receipt-${detail.party_name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${detail.transaction_date}.pdf`,
                      orientation: 'portrait',
                      meta: [
                        { label: 'Party', value: detail.party_name },
                        { label: 'Date', value: fmtDate(detail.transaction_date) },
                        { label: 'Reference', value: detail.reference_number || '—' },
                      ],
                    },
                    columns: [
                      { header: 'SL', render: (r) => String(detail.items.indexOf(r as never) + 1) },
                      { header: 'Product', dataKey: 'product' },
                      { header: 'Battery Received', dataKey: 'recv' },
                      { header: 'Replacement Paid', dataKey: 'paid' },
                      { header: 'Reference / CN', dataKey: 'ref' },
                      { header: 'Notes', dataKey: 'notes' },
                    ],
                    rows: detail.items.map((it) => ({
                      product: it.product_name,
                      recv: fmtQty(it.received_quantity),
                      paid: fmtQty(it.replacement_paid_quantity),
                      ref: it.reference_number || '—',
                      notes: it.notes || '—',
                    })),
                    summary: [
                      { label: 'Total Received', value: fmtQty(detail.items.reduce((a, i) => a + Number(i.received_quantity), 0)) },
                      { label: 'Total Replacement Paid', value: fmtQty(detail.items.reduce((a, i) => a + Number(i.replacement_paid_quantity), 0)) },
                    ],
                  });
                }}
                className="btn-secondary btn-sm"
              >
                <Printer className="h-4 w-4" /> Receipt PDF
              </button>
            </>
          )
        }
      >
        {detail && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Party</p>
                <Link to={`/parties/${detail.party_id}`} className="font-semibold text-sky-700 hover:underline">
                  {detail.party_name}
                </Link>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Date</p>
                <p className="font-semibold text-navy-900">{fmtDate(detail.transaction_date)}</p>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Reference</p>
                <p className="font-semibold text-navy-900">{detail.reference_number || '—'}</p>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Entered</p>
                <p className="text-xs text-slate-600">{fmtDateTime(detail.created_at)}</p>
              </div>
              {detail.notes && (
                <div className="col-span-2 sm:col-span-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Notes</p>
                  <p className="text-slate-700">{detail.notes}</p>
                </div>
              )}
            </div>
            <div className="overflow-hidden rounded-xl border border-slate-200">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-3 py-2 font-bold">Product</th>
                    <th className="px-3 py-2 text-right font-bold">Received</th>
                    <th className="px-3 py-2 text-right font-bold">Replacement Paid</th>
                    <th className="px-3 py-2 font-bold">Reference / CN</th>
                    <th className="px-3 py-2 font-bold">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {detail.items.map((it) => (
                    <tr key={it.id}>
                      <td className="px-3 py-2 font-semibold text-navy-900">{it.product_name}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-emerald-600">{fmtQty(it.received_quantity)}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-pink-600">{fmtQty(it.replacement_paid_quantity)}</td>
                      <td className="px-3 py-2 text-slate-600">{it.reference_number || '—'}</td>
                      <td className="px-3 py-2 text-slate-600">{it.notes || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={!!deleteTarget}
        onCancel={() => !deleting && setDeleteTarget(null)}
        onConfirm={handleDelete}
        busy={deleting}
        title="Delete transaction?"
        confirmLabel="Delete transaction"
        description={
          deleteTarget && (
            <div className="space-y-2">
              <p>
                The transaction for <strong>{deleteTarget.party_name}</strong> dated{' '}
                <strong>{fmtDate(deleteTarget.transaction_date)}</strong> with {deleteTarget.items.length} product line(s) will be
                permanently deleted.
              </p>
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                All subsequent running balances for this party will be recalculated automatically. The deletion is recorded in the
                audit log.
              </p>
            </div>
          )
        }
      />
    </div>
  );
}
