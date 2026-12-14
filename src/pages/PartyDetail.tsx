import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  CalendarRange,
  Download,
  FileSpreadsheet,
  FileText,
  History,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Trash2,
  Wallet,
} from 'lucide-react';
import { supabase, getErrorMessage } from '../lib/supabase';
import type { AuditLogRow, LedgerRow, Party, Product, ProductSummaryRow, TransactionRow } from '../lib/types';
import {
  cn,
  fmtDate,
  fmtDateTime,
  fmtQty,
  monthEndISO,
  monthStartISO,
  MONTH_NAMES,
  todayISO,
} from '../lib/format';
import { useToast } from '../context/ToastContext';
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  FullPageLoader,
  Modal,
  Spinner,
  StatusChip,
} from '../components/ui';
import { exportExcel, exportLedgerPdf } from '../lib/export';

type Tab = 'ledger' | 'summary' | 'audit';

function Truncated({ text, className }: { text: string | null | undefined; className?: string }) {
  if (!text) return <span className="text-slate-300">—</span>;
  return (
    <span className={cn('block max-w-[180px] truncate', className)} title={text}>
      {text}
    </span>
  );
}

export default function PartyDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [party, setParty] = useState<Party | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [ledger, setLedger] = useState<LedgerRow[]>([]);
  const [summary, setSummary] = useState<ProductSummaryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingLedger, setLoadingLedger] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [tab, setTab] = useState<Tab>('ledger');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [productFilter, setProductFilter] = useState(searchParams.get('product') ?? '');

  const [openingModal, setOpeningModal] = useState(false);
  const [obProduct, setObProduct] = useState('');
  const [obDate, setObDate] = useState(todayISO());
  const [obQty, setObQty] = useState('');
  const [obNotes, setObNotes] = useState('');
  const [obSaving, setObSaving] = useState(false);
  const [obError, setObError] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<LedgerRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [detailTxn, setDetailTxn] = useState<TransactionRow | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [auditRows, setAuditRows] = useState<AuditLogRow[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditLoaded, setAuditLoaded] = useState(false);

  const [monthlyModal, setMonthlyModal] = useState(false);
  const [mYear, setMYear] = useState(new Date().getFullYear());
  const [mMonth, setMMonth] = useState(new Date().getMonth() + 1);
  const printRef = useRef<HTMLDivElement>(null);

  /* ----------------------------- data loading ----------------------------- */
  const loadParty = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    const [pRes, prRes] = await Promise.all([
      supabase.from('parties').select('*').eq('id', id).maybeSingle(),
      supabase.from('products').select('*').eq('is_archived', false).order('product_name'),
    ]);
    if (pRes.error) {
      setError(getErrorMessage(pRes.error));
      setLoading(false);
      return;
    }
    if (!pRes.data) {
      setError('Party not found. It may have been deleted.');
      setLoading(false);
      return;
    }
    setParty(pRes.data as Party);
    if (prRes.data) setProducts(prRes.data as Product[]);
    setLoading(false);
  }, [id]);

  const loadLedger = useCallback(async () => {
    if (!id) return;
    setLoadingLedger(true);
    const [lRes, sRes] = await Promise.all([
      supabase.rpc('get_party_ledger', {
        p_party_id: id,
        p_date_from: fromDate || null,
        p_date_to: toDate || null,
        p_product_id: productFilter || null,
      }),
      supabase.rpc('get_party_product_summary', { p_party_id: id, p_date_to: toDate || null }),
    ]);
    if (lRes.error) {
      toast.error('Could not load ledger', getErrorMessage(lRes.error));
    } else {
      setLedger((lRes.data ?? []) as LedgerRow[]);
    }
    if (!sRes.error && sRes.data) setSummary(sRes.data as ProductSummaryRow[]);
    setLoadingLedger(false);
  }, [id, fromDate, toDate, productFilter, toast]);

  useEffect(() => {
    loadParty();
  }, [loadParty]);

  useEffect(() => {
    loadLedger();
  }, [loadLedger]);

  /* ------------------------------- derived -------------------------------- */
  const transactionRows = useMemo(() => ledger.filter((r) => r.row_type === 'transaction'), [ledger]);

  const totals = useMemo(() => {
    const opening = summary.reduce((a, s) => a + Number(s.opening_balance), 0);
    const received = transactionRows.reduce((a, r) => a + Number(r.received_quantity), 0);
    const paid = transactionRows.reduce((a, r) => a + Number(r.replacement_paid_quantity), 0);
    // Grand balance = sum of per-product closing balances (last row of each product)
    const lastByProduct = new Map<string, number>();
    for (const r of ledger) lastByProduct.set(r.product_id, Number(r.closing_balance));
    const grand = Array.from(lastByProduct.values()).reduce((a, b) => a + b, 0);
    const summaryGrand = summary.reduce((a, s) => a + Number(s.current_balance), 0);
    return { opening, received, paid, grand: productFilter ? grand : summaryGrand };
  }, [summary, transactionRows, ledger, productFilter]);

  /* ------------------------------- actions -------------------------------- */
  const resetFilters = () => {
    setFromDate('');
    setToDate('');
    setProductFilter('');
    setSearchParams({}, { replace: true });
  };

  const openOpeningModal = (productId?: string) => {
    setObProduct(productId ?? '');
    setObDate(todayISO());
    setObQty('');
    setObNotes('');
    setObError(null);
    setOpeningModal(true);
  };

  const saveOpening = async () => {
    if (!id) return;
    setObError(null);
    if (!obProduct) {
      setObError('Select a product.');
      return;
    }
    if (!obDate) {
      setObError('Opening date is required.');
      return;
    }
    const qty = Number(obQty);
    if (obQty === '' || Number.isNaN(qty)) {
      setObError('Enter a valid opening quantity (may be zero or negative).');
      return;
    }
    setObSaving(true);
    try {
      const { error: err } = await supabase.rpc('upsert_opening_balance', {
        p_party_id: id,
        p_product_id: obProduct,
        p_opening_date: obDate,
        p_opening_quantity: qty,
        p_notes: obNotes || null,
      });
      if (err) {
        setObError(getErrorMessage(err));
        return;
      }
      toast.success('Opening balance saved', 'One opening balance is kept per party + product; existing values were updated.');
      setOpeningModal(false);
      await loadLedger();
    } finally {
      setObSaving(false);
    }
  };

  const deleteTransaction = async () => {
    if (!deleteTarget?.transaction_id) return;
    setDeleting(true);
    try {
      const { error: err } = await supabase.rpc('delete_transaction', {
        p_transaction_id: deleteTarget.transaction_id,
      });
      if (err) {
        toast.error('Could not delete transaction', getErrorMessage(err));
      } else {
        toast.success('Transaction deleted', 'All subsequent balances were recalculated automatically.');
        setDeleteTarget(null);
        await loadLedger();
      }
    } finally {
      setDeleting(false);
    }
  };

  const openDetail = async (txnId: string) => {
    setDetailLoading(true);
    setDetailTxn(null);
    setAuditRows([]);
    const { data, error: err } = await supabase
      .from('transactions')
      .select('*, transaction_items(*, products(product_name))')
      .eq('id', txnId)
      .maybeSingle();
    if (err) {
      toast.error('Could not load transaction', getErrorMessage(err));
      setDetailLoading(false);
      return;
    }
    if (!data) {
      setDetailTxn(null);
      setDetailLoading(false);
      return;
    }
    const row = data as unknown as {
      id: string;
      party_id: string;
      transaction_date: string;
      reference_number: string | null;
      notes: string | null;
      source: 'manual' | 'excel_import';
      created_by: string | null;
      created_at: string;
      updated_at: string;
      transaction_items: {
        id: string;
        transaction_id: string;
        product_id: string;
        received_quantity: number;
        replacement_paid_quantity: number;
        reference_number: string | null;
        notes: string | null;
        products: { product_name: string } | null;
      }[];
    };
    setDetailTxn({
      id: row.id,
      party_id: row.party_id,
      party_name: party?.party_name ?? '',
      transaction_date: row.transaction_date,
      reference_number: row.reference_number,
      notes: row.notes,
      source: row.source,
      created_by: row.created_by,
      created_at: row.created_at,
      updated_at: row.updated_at,
      items: (row.transaction_items ?? []).map((it) => ({
        id: it.id,
        transaction_id: it.transaction_id,
        product_id: it.product_id,
        product_name: it.products?.product_name ?? 'Unknown product',
        received_quantity: Number(it.received_quantity),
        replacement_paid_quantity: Number(it.replacement_paid_quantity),
        reference_number: it.reference_number,
        notes: it.notes,
      })),
    });
    setDetailLoading(false);
  };

  const loadAudit = useCallback(async (txnId: string) => {
    setAuditLoading(true);
    const { data, error: err } = await supabase.rpc('get_transaction_audit', {
      p_transaction_id: txnId,
      p_limit: 100,
    });
    if (!err && data) setAuditRows(data as AuditLogRow[]);
    setAuditLoading(false);
  }, []);

  const loadPartyAudit = useCallback(async () => {
    if (!id) return;
    setAuditLoading(true);
    const { data, error: err } = await supabase.rpc('get_party_audit', {
      p_party_id: id,
      p_limit: 150,
    });
    if (!err && data) setAuditRows(data as AuditLogRow[]);
    setAuditLoaded(true);
    setAuditLoading(false);
  }, [id]);

  useEffect(() => {
    if (tab === 'audit' && !auditLoaded) {
      loadPartyAudit();
    }
  }, [tab, auditLoaded, loadPartyAudit]);

  /* ------------------------------- exports -------------------------------- */
  const productFilterName = products.find((p) => p.id === productFilter)?.product_name ?? null;

  const exportPdf = (periodLabel?: { from?: string; to?: string; title?: string; fileName: string }) => {
    if (!party) return;
    if (ledger.length === 0) {
      toast.info('Nothing to export', 'No ledger rows for the selected filters.');
      return;
    }
    exportLedgerPdf({
      partyName: party.party_name,
      rows: ledger,
      productSummaries: summary,
      dateFrom: periodLabel?.from ?? (fromDate || null),
      dateTo: periodLabel?.to ?? (toDate || null),
      productFilterName,
      fileName: periodLabel?.fileName ?? `ledger-${party.party_name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.pdf`,
      title: periodLabel?.title,
    });
  };

  const exportMonthlyStatementPdf = async () => {
    if (!id || !party) return;
    const from = monthStartISO(mYear, mMonth);
    const to = monthEndISO(mYear, mMonth);
    const { data, error: err } = await supabase.rpc('get_party_ledger', {
      p_party_id: id,
      p_date_from: from,
      p_date_to: to,
      p_product_id: productFilter || null,
    });
    if (err) {
      toast.error('Export failed', getErrorMessage(err));
      return;
    }
    const rows = (data ?? []) as LedgerRow[];
    const { data: monthSummary } = await supabase.rpc('get_party_product_summary', {
      p_party_id: id,
      p_date_to: to,
    });
    const label = `${MONTH_NAMES[mMonth - 1]} ${mYear}`;
    exportLedgerPdf({
      partyName: party.party_name,
      rows,
      productSummaries: (monthSummary ?? []) as ProductSummaryRow[],
      dateFrom: from,
      dateTo: to,
      productFilterName,
      fileName: `statement-${party.party_name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${mYear}-${String(mMonth).padStart(2, '0')}.pdf`,
      title: `Monthly Statement — ${label} — ${party.party_name}`,
    });
    setMonthlyModal(false);
  };

  const exportLedgerExcel = () => {
    if (!party) return;
    exportExcel(
      `ledger-${party.party_name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${new Date().toISOString().slice(0, 10)}.xlsx`,
      [
        {
          name: 'Ledger',
          rows: [
            ['SL No.', 'Date', 'Product', 'Type', 'Previous Balance', 'Battery Received', 'Replacement Paid', 'Closing Balance', 'Reference / CN', 'Notes'],
            ...ledger.map((r, i) => [
              r.row_type === 'opening' ? '' : i + 1,
              fmtDate(r.entry_date),
              r.product_name,
              r.row_type === 'opening' ? 'Opening Balance' : 'Transaction',
              Number(r.previous_balance),
              r.row_type === 'opening' ? '' : Number(r.received_quantity),
              r.row_type === 'opening' ? '' : Number(r.replacement_paid_quantity),
              Number(r.closing_balance),
              r.reference_number ?? '',
              r.notes ?? '',
            ]),
          ],
        },
        {
          name: 'Product Summary',
          rows: [
            ['Product Name', 'Category', 'Opening Balance', 'Total Received', 'Total Replacement Paid', 'Current Balance', 'Last Transaction', 'Transactions'],
            ...summary.map((s) => [
              s.product_name,
              s.category ?? '',
              Number(s.opening_balance),
              Number(s.total_received),
              Number(s.total_replacement_paid),
              Number(s.current_balance),
              s.last_transaction_date ?? '',
              s.transaction_count,
            ]),
            ['GRAND TOTAL', '', Number(totals.opening), summary.reduce((a, s) => a + Number(s.total_received), 0), summary.reduce((a, s) => a + Number(s.total_replacement_paid), 0), summary.reduce((a, s) => a + Number(s.current_balance), 0), '', ''],
          ],
        },
      ],
    );
  };

  const handlePrint = () => window.print();

  /* ------------------------------- rendering ------------------------------ */
  if (loading) return <FullPageLoader label="Loading party ledger…" />;
  if (error || !party) {
    return (
      <div className="card">
        <ErrorState message={error ?? 'Party not found'} onRetry={loadParty} />
        <div className="pb-6 text-center">
          <Link to="/parties" className="btn-secondary btn-sm">
            <ArrowLeft className="h-4 w-4" /> Back to parties
          </Link>
        </div>
      </div>
    );
  }

  let slCounter = 0;
  const years = Array.from(new Set([new Date().getFullYear(), new Date().getFullYear() - 1])).sort((a, b) => b - a);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="no-print flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <Link to="/parties" className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-navy-900">
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Parties
          </Link>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight text-navy-900 sm:text-3xl">{party.party_name}</h1>
            <StatusChip active={party.is_active} archived={party.is_archived} />
          </div>
          <p className="mt-1 text-sm text-slate-500">
            {[party.contact_person, party.phone, party.address].filter(Boolean).join(' · ') || 'No contact details on record'}
          </p>
          {party.notes && <p className="mt-1 max-w-2xl text-xs text-slate-400">{party.notes}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link to={`/transactions/new?party=${party.id}`} className="btn-accent btn-sm">
            <Plus className="h-4 w-4" /> New Entry
          </Link>
          <button onClick={() => openOpeningModal()} className="btn-secondary btn-sm">
            <Wallet className="h-4 w-4" /> Opening Balance
          </button>
          <button onClick={() => exportPdf()} className="btn-secondary btn-sm">
            <FileText className="h-4 w-4" /> Ledger PDF
          </button>
          <button onClick={() => setMonthlyModal(true)} className="btn-secondary btn-sm">
            <CalendarRange className="h-4 w-4" /> Monthly Statement
          </button>
          <button onClick={exportLedgerExcel} className="btn-secondary btn-sm">
            <FileSpreadsheet className="h-4 w-4" /> Excel
          </button>
          <button onClick={handlePrint} className="btn-secondary btn-sm">
            <Printer className="h-4 w-4" /> Print
          </button>
        </div>
      </div>

      {/* Print-only heading */}
      <div id="print-area" className="hidden print:block">
        <div className="mb-4 border-b-2 border-navy-900 pb-3">
          <h1 className="text-xl font-bold">AL MADANI ENTERPRISE</h1>
          <p className="text-xs text-slate-500">Battery Factory Replacement Management System</p>
          <h2 className="mt-3 text-lg font-bold">Party Ledger — {party.party_name}</h2>
          <p className="text-xs text-slate-500">
            Period: {fromDate ? fmtDate(fromDate) : 'Beginning'} → {toDate ? fmtDate(toDate) : 'Today'}
            {productFilterName ? ` · Product: ${productFilterName}` : ''}
          </p>
        </div>
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="bg-slate-100 text-left">
              {['SL No.', 'Date', 'Product', 'Previous Balance', 'Battery Received', 'Replacement Paid', 'Closing Balance', 'Reference / CN', 'Notes'].map((h) => (
                <th key={h} className="border border-slate-300 px-2 py-1.5 font-bold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ledger.map((r, idx) => (
              <tr key={r.line_id + r.row_type}>
                <td className="border border-slate-300 px-2 py-1.5">{r.row_type === 'opening' ? '—' : ++slCounter}</td>
                <td className="border border-slate-300 px-2 py-1.5">{fmtDate(r.entry_date)}</td>
                <td className="border border-slate-300 px-2 py-1.5">{r.product_name}</td>
                <td className="border border-slate-300 px-2 py-1.5 text-right">{fmtQty(r.previous_balance)}</td>
                <td className="border border-slate-300 px-2 py-1.5 text-right">{r.row_type === 'opening' ? '—' : fmtQty(r.received_quantity)}</td>
                <td className="border border-slate-300 px-2 py-1.5 text-right">{r.row_type === 'opening' ? '—' : fmtQty(r.replacement_paid_quantity)}</td>
                <td className="border border-slate-300 px-2 py-1.5 text-right font-bold">{fmtQty(r.closing_balance)}</td>
                <td className="border border-slate-300 px-2 py-1.5">{r.reference_number ?? ''}</td>
                <td className="border border-slate-300 px-2 py-1.5">{r.notes ?? ''}</td>
              </tr>
            ))}
            {ledger.length === 0 && (
              <tr>
                <td colSpan={9} className="border border-slate-300 px-2 py-4 text-center text-slate-500">
                  No transactions for this period.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <div className="mt-4 flex justify-end">
          <div className="rounded border border-slate-300 px-4 py-2 text-sm font-bold">
            Party Grand Balance: {fmtQty(totals.grand)}
          </div>
        </div>
        <p className="mt-3 text-[10px] text-slate-400">
          Printed {fmtDateTime(new Date().toISOString())} · Each product balance is independent and carried forward automatically.
        </p>
      </div>

      {/* Balance stats */}
      <div className="no-print grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: 'Opening Balance', value: totals.opening, tone: 'text-slate-700' },
          { label: 'Battery Received', value: totals.received, tone: 'text-emerald-600' },
          { label: 'Replacement Paid', value: totals.paid, tone: 'text-pink-600' },
          { label: 'Party Grand Balance', value: totals.grand, tone: 'text-navy-900' },
        ].map((s) => (
          <div key={s.label} className="card p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{s.label}</p>
            <p className={cn('mt-1 text-2xl font-bold tabular-nums', s.tone)}>{fmtQty(s.value)}</p>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="no-print card p-4 sm:p-5">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="label">From date</label>
            <input type="date" className="input-sm w-40" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
          </div>
          <div>
            <label className="label">To date</label>
            <input type="date" className="input-sm w-40" value={toDate} onChange={(e) => setToDate(e.target.value)} />
          </div>
          <div className="min-w-[200px]">
            <label className="label">Product</label>
            <select
              className="input-sm"
              value={productFilter}
              onChange={(e) => {
                setProductFilter(e.target.value);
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
          <button
            onClick={() => {
              const today = new Date();
              setFromDate(monthStartISO(today.getFullYear(), today.getMonth() + 1));
              setToDate(monthEndISO(today.getFullYear(), today.getMonth() + 1));
            }}
            className="btn-secondary btn-sm"
          >
            This month
          </button>
          <button
            onClick={() => {
              setFromDate(`${new Date().getFullYear()}-01-01`);
              setToDate(`${new Date().getFullYear()}-12-31`);
            }}
            className="btn-secondary btn-sm"
          >
            This year
          </button>
          {(fromDate || toDate || productFilter) && (
            <button onClick={resetFilters} className="btn-ghost btn-sm">
              Clear filters
            </button>
          )}
          <span className="ml-auto text-xs text-slate-500">
            {ledger.length} row{ledger.length === 1 ? '' : 's'} shown
          </span>
        </div>
        <p className="mt-2.5 text-[11px] text-slate-400">
          Historical statements use only transactions up to the selected To date. Previous balance is each product&apos;s own carried-forward balance — products are never mixed.
        </p>
      </div>

      {/* Tabs */}
      <div className="no-print flex items-center gap-1 rounded-xl bg-slate-200/70 p-1 sm:w-fit">
        {(
          [
            ['ledger', 'Ledger', FileText],
            ['summary', 'Product Summary', Wallet],
            ['audit', 'Audit History', History],
          ] as [Tab, string, typeof FileText][]
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={cn(
              'flex flex-1 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition sm:flex-none',
              tab === key ? 'bg-white text-navy-900 shadow-sm' : 'text-slate-500 hover:text-slate-700',
            )}
          >
            <Icon className="h-4 w-4" /> {label}
          </button>
        ))}
      </div>

      {/* Ledger tab */}
      {tab === 'ledger' && (
        <div className="no-print overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-card">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
            <h3 className="text-sm font-bold text-navy-900">
              Party Ledger {productFilter ? `— ${productFilterName}` : '— All Products'}
            </h3>
            <button onClick={loadLedger} className="btn-ghost btn-sm" title="Refresh">
              <RefreshCw className={cn('h-4 w-4', loadingLedger && 'animate-spin')} />
            </button>
          </div>
          {loadingLedger ? (
            <div className="flex items-center justify-center py-14">
              <Spinner className="h-6 w-6 text-navy-700" />
            </div>
          ) : ledger.length === 0 ? (
            <EmptyState
              icon={<FileText className="h-7 w-7" />}
              title="No ledger entries"
              description={
                fromDate || toDate || productFilter
                  ? 'No transactions match the selected filters. Try clearing the date or product filter.'
                  : 'Record a replacement entry or add an opening balance to start this party ledger.'
              }
              action={
                <Link to={`/transactions/new?party=${party.id}`} className="btn-accent btn-sm">
                  <Plus className="h-4 w-4" /> New Replacement Entry
                </Link>
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-max border-collapse">
                <thead className="border-b border-slate-200 bg-slate-50/80">
                  <tr>
                    <th className="th text-center">SL No.</th>
                    <th className="th">Date</th>
                    <th className="th">Product</th>
                    <th className="th text-right">Previous Balance</th>
                    <th className="th text-right">Battery Received</th>
                    <th className="th text-right">Replacement Paid</th>
                    <th className="th text-right">Closing Balance</th>
                    <th className="th">Reference / CN No.</th>
                    <th className="th">Notes</th>
                    <th className="th text-right no-print">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ledger.map((r) => {
                    const isOpening = r.row_type === 'opening';
                    const sl = isOpening ? null : ++slCounter;
                    return (
                      <tr
                        key={`${r.row_type}-${r.line_id}`}
                        className={cn(
                          'transition-colors',
                          isOpening ? 'bg-amber-50/60' : 'table-row-hover cursor-pointer',
                        )}
                        onClick={() => {
                          if (!isOpening && r.transaction_id) openDetail(r.transaction_id);
                        }}
                      >
                        <td className="td text-center tabular-nums text-slate-500">
                          {isOpening ? '—' : String(sl).padStart(2, '0')}
                        </td>
                        <td className="td whitespace-nowrap tabular-nums">{fmtDate(r.entry_date)}</td>
                        <td className="td">
                          <div className="flex items-center gap-2">
                            <span className="max-w-[180px] truncate font-semibold text-navy-900" title={r.product_name}>
                              {r.product_name}
                            </span>
                            {isOpening && (
                              <span className="chip bg-amber-100 text-amber-700">Opening</span>
                            )}
                          </div>
                        </td>
                        <td className="td text-right tabular-nums text-slate-500">{fmtQty(r.previous_balance)}</td>
                        <td className="td text-right tabular-nums font-semibold text-emerald-600">
                          {isOpening ? <span className="text-slate-300">—</span> : fmtQty(r.received_quantity, { blankZero: true }) || <span className="text-slate-300">0</span>}
                        </td>
                        <td className="td text-right tabular-nums font-semibold text-pink-600">
                          {isOpening ? <span className="text-slate-300">—</span> : fmtQty(r.replacement_paid_quantity, { blankZero: true }) || <span className="text-slate-300">0</span>}
                        </td>
                        <td className="td text-right">
                          <span
                            className={cn(
                              'inline-flex min-w-[56px] justify-end rounded-lg px-2 py-1 tabular-nums font-bold',
                              Number(r.closing_balance) > 0
                                ? 'bg-sky-50 text-navy-900'
                                : Number(r.closing_balance) < 0
                                  ? 'bg-rose-50 text-rose-700'
                                  : 'bg-slate-100 text-slate-500',
                            )}
                          >
                            {fmtQty(r.closing_balance)}
                          </span>
                        </td>
                        <td className="td">
                          <Truncated text={r.reference_number} />
                        </td>
                        <td className="td">
                          <Truncated text={r.notes} />
                        </td>
                        <td className="td text-right no-print" onClick={(e) => e.stopPropagation()}>
                          {!isOpening && r.transaction_id && (
                            <div className="flex items-center justify-end gap-1">
                              <button
                                onClick={() => navigate(`/transactions/${r.transaction_id}/edit`)}
                                title="Edit transaction"
                                className="rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 hover:text-navy-900"
                              >
                                <Pencil className="h-4 w-4" />
                              </button>
                              <button
                                onClick={() => setDeleteTarget(r)}
                                title="Delete transaction"
                                className="rounded-lg p-2 text-slate-500 transition hover:bg-rose-50 hover:text-rose-600"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="border-t-2 border-slate-200 bg-slate-50">
                  <tr>
                    <td className="td font-bold" colSpan={4}>
                      Totals (selected period){productFilter ? ` — ${productFilterName}` : ''}
                    </td>
                    <td className="td text-right font-bold tabular-nums text-emerald-700">{fmtQty(totals.received)}</td>
                    <td className="td text-right font-bold tabular-nums text-pink-700">{fmtQty(totals.paid)}</td>
                    <td className="td text-right">
                      <span className="inline-flex min-w-[56px] justify-end rounded-lg bg-navy-900 px-2 py-1 tabular-nums font-bold text-white">
                        {fmtQty(totals.grand)}
                      </span>
                    </td>
                    <td className="td" colSpan={3}></td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Product summary tab */}
      {tab === 'summary' && (
        <div className="no-print overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-card">
          <div className="flex flex-col gap-1 border-b border-slate-200 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="text-sm font-bold text-navy-900">Party Product Summary</h3>
              <p className="text-xs text-slate-500">Each product carries its own balance. Click a product to view its filtered ledger.</p>
            </div>
            <Link to={`/transactions/new?party=${party.id}`} className="btn-secondary btn-sm">
              <Plus className="h-4 w-4" /> New Entry
            </Link>
          </div>
          {summary.length === 0 ? (
            <EmptyState
              icon={<Wallet className="h-7 w-7" />}
              title="No product balances yet"
              description="Product-wise balances will appear here once this party has transactions or opening balances."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-max border-collapse">
                <thead className="border-b border-slate-200 bg-slate-50/80">
                  <tr>
                    <th className="th">Product Name</th>
                    <th className="th">Category</th>
                    <th className="th text-right">Opening Balance</th>
                    <th className="th text-right">Total Received</th>
                    <th className="th text-right">Total Replacement Paid</th>
                    <th className="th text-right">Current Balance</th>
                    <th className="th text-right">Last Transaction</th>
                    <th className="th no-print" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {summary.map((s) => (
                    <tr
                      key={s.product_id}
                      className="table-row-hover cursor-pointer"
                      onClick={() => {
                        setProductFilter(s.product_id);
                        setSearchParams({ product: s.product_id }, { replace: true });
                        setTab('ledger');
                      }}
                    >
                      <td className="td font-semibold text-navy-900">{s.product_name}</td>
                      <td className="td text-slate-500">{s.category || '—'}</td>
                      <td className="td text-right tabular-nums text-slate-600">{fmtQty(s.opening_balance)}</td>
                      <td className="td text-right tabular-nums text-emerald-600">{fmtQty(s.total_received)}</td>
                      <td className="td text-right tabular-nums text-pink-600">{fmtQty(s.total_replacement_paid)}</td>
                      <td className="td text-right">
                        <span
                          className={cn(
                            'inline-flex min-w-[56px] justify-end rounded-lg px-2 py-1 tabular-nums font-bold',
                            Number(s.current_balance) > 0
                              ? 'bg-sky-50 text-navy-900'
                              : Number(s.current_balance) < 0
                                ? 'bg-rose-50 text-rose-700'
                                : 'bg-slate-100 text-slate-500',
                          )}
                        >
                          {fmtQty(s.current_balance)}
                        </span>
                      </td>
                      <td className="td whitespace-nowrap text-right tabular-nums text-slate-500">
                        {s.last_transaction_date ? fmtDate(s.last_transaction_date) : '—'}
                      </td>
                      <td className="td text-right no-print" onClick={(e) => e.stopPropagation()}>
                        <button
                          onClick={() => openOpeningModal(s.product_id)}
                          title="Set opening balance"
                          className="rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 hover:text-navy-900"
                        >
                          <Wallet className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t-2 border-slate-200 bg-slate-50">
                  <tr>
                    <td className="td font-bold" colSpan={2}>
                      Party Grand Total
                    </td>
                    <td className="td text-right font-bold tabular-nums">{fmtQty(totals.opening)}</td>
                    <td className="td text-right font-bold tabular-nums text-emerald-700">
                      {fmtQty(summary.reduce((a, s) => a + Number(s.total_received), 0))}
                    </td>
                    <td className="td text-right font-bold tabular-nums text-pink-700">
                      {fmtQty(summary.reduce((a, s) => a + Number(s.total_replacement_paid), 0))}
                    </td>
                    <td className="td text-right">
                      <span className="inline-flex min-w-[56px] justify-end rounded-lg bg-navy-900 px-2 py-1 tabular-nums font-bold text-white">
                        {fmtQty(summary.reduce((a, s) => a + Number(s.current_balance), 0))}
                      </span>
                    </td>
                    <td className="td" colSpan={2} />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Audit tab */}
      {tab === 'audit' && (
        <div className="no-print overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-card">
          <div className="border-b border-slate-200 px-4 py-3">
            <h3 className="text-sm font-bold text-navy-900">Audit History — {party.party_name}</h3>
            <p className="text-xs text-slate-500">Every create, edit and delete performed on this party and its ledger is recorded.</p>
          </div>
          {auditLoading ? (
            <div className="flex justify-center py-12">
              <Spinner />
            </div>
          ) : auditRows.length === 0 ? (
            <EmptyState icon={<History className="h-7 w-7" />} title="No audit records yet" description="Audit entries are created automatically when records change." />
          ) : (
            <div className="divide-y divide-slate-100">
              {auditRows.map((a) => (
                <div key={a.id} className="flex flex-col gap-1.5 px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={cn(
                          'chip uppercase',
                          a.action === 'create' && 'bg-emerald-50 text-emerald-700',
                          a.action === 'update' && 'bg-sky-50 text-sky-700',
                          a.action === 'delete' && 'bg-rose-50 text-rose-700',
                        )}
                      >
                        {a.action}
                      </span>
                      <span className="text-xs font-semibold text-slate-600">{a.entity_type}</span>
                      <span className="text-xs text-slate-400">{a.user_email || 'system'}</span>
                    </div>
                    <p className="mt-1 break-all text-[11px] text-slate-400">Entity ID: {a.entity_id}</p>
                  </div>
                  <span className="shrink-0 text-xs tabular-nums text-slate-500">{fmtDateTime(a.created_at)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Opening balance modal */}
      <Modal
        open={openingModal}
        onClose={() => !obSaving && setOpeningModal(false)}
        title="Opening Balance"
        size="md"
        footer={
          <>
            <button onClick={() => setOpeningModal(false)} className="btn-secondary btn-sm" disabled={obSaving}>
              Cancel
            </button>
            <button onClick={saveOpening} className="btn-primary btn-sm" disabled={obSaving}>
              {obSaving && <Spinner className="h-4 w-4" />}
              Save opening balance
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="rounded-xl bg-sky-50 px-3.5 py-2.5 text-xs leading-relaxed text-sky-800">
            One opening balance is kept per party + product (no duplicates). Saving again for the same product
            updates the existing opening balance.
          </p>
          <div>
            <label className="label">Product *</label>
            <select className="input" value={obProduct} onChange={(e) => setObProduct(e.target.value)}>
              <option value="">Select a product…</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.product_name}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Opening date *</label>
              <input type="date" className="input" value={obDate} onChange={(e) => setObDate(e.target.value)} />
            </div>
            <div>
              <label className="label">Opening quantity *</label>
              <input
                type="number"
                step="any"
                className="input"
                value={obQty}
                onChange={(e) => setObQty(e.target.value)}
                placeholder="e.g. 50"
              />
            </div>
          </div>
          <div>
            <label className="label">Notes</label>
            <input className="input" value={obNotes} onChange={(e) => setObNotes(e.target.value)} placeholder="e.g. Carried forward from previous ledger" />
          </div>
          {obError && <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700">{obError}</div>}
        </div>
      </Modal>

      {/* Transaction detail modal */}
      <Modal
        open={!!detailTxn || detailLoading}
        onClose={() => {
          setDetailTxn(null);
          setDetailLoading(false);
        }}
        title="Transaction Details"
        size="lg"
        footer={
          detailTxn && (
            <>
              <button
                onClick={() => {
                  setDeleteTarget({
                    row_type: 'transaction',
                    line_id: detailTxn.id,
                    transaction_id: detailTxn.id,
                    entry_date: detailTxn.transaction_date,
                    product_id: '',
                    product_name: '',
                    opening_quantity: 0,
                    previous_balance: 0,
                    received_quantity: detailTxn.items.reduce((a, i) => a + Number(i.received_quantity), 0),
                    replacement_paid_quantity: detailTxn.items.reduce((a, i) => a + Number(i.replacement_paid_quantity), 0),
                    closing_balance: 0,
                    reference_number: detailTxn.reference_number,
                    notes: detailTxn.notes,
                    created_at: detailTxn.created_at,
                  });
                  setDetailTxn(null);
                }}
                className="btn-danger btn-sm"
              >
                <Trash2 className="h-4 w-4" /> Delete
              </button>
              <button onClick={() => navigate(`/transactions/${detailTxn.id}/edit`)} className="btn-primary btn-sm">
                <Pencil className="h-4 w-4" /> Edit transaction
              </button>
            </>
          )
        }
      >
        {detailLoading ? (
          <div className="flex justify-center py-10">
            <Spinner />
          </div>
        ) : detailTxn ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Date</p>
                <p className="font-semibold text-navy-900">{fmtDate(detailTxn.transaction_date)}</p>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Reference</p>
                <p className="font-semibold text-navy-900">{detailTxn.reference_number || '—'}</p>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Source</p>
                <p className="font-semibold text-navy-900">{detailTxn.source === 'excel_import' ? 'Excel Import' : 'Manual Entry'}</p>
              </div>
              <div className="col-span-2 sm:col-span-3">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Notes</p>
                <p className="text-slate-700">{detailTxn.notes || '—'}</p>
              </div>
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
                  {detailTxn.items.map((it) => (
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
            <div className="flex flex-wrap gap-2">
              <button
                onClick={async () => {
                  await loadAudit(detailTxn.id);
                }}
                className="btn-secondary btn-sm"
              >
                <History className="h-4 w-4" /> Load audit trail
              </button>
              <button onClick={() => navigate(`/transactions/${detailTxn.id}/edit?print=1`)} className="btn-secondary btn-sm">
                <Printer className="h-4 w-4" /> Open receipt
              </button>
            </div>
            {auditRows.length > 0 && (
              <div className="rounded-xl border border-slate-200 p-3">
                <p className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">Audit trail</p>
                <div className="max-h-48 space-y-1.5 overflow-y-auto text-xs">
                  {auditRows
                    .filter((a) => a.entity_type === 'transactions' && a.entity_id === detailTxn.id)
                    .map((a) => (
                      <div key={a.id} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5">
                        <span className="font-semibold capitalize text-slate-700">{a.action}</span>
                        <span className="text-slate-500">{a.user_email || 'system'}</span>
                        <span className="tabular-nums text-slate-400">{fmtDateTime(a.created_at)}</span>
                      </div>
                    ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <EmptyState title="Transaction not found" />
        )}
      </Modal>

      {/* Delete confirmation */}
      <ConfirmDialog
        open={!!deleteTarget}
        onCancel={() => !deleting && setDeleteTarget(null)}
        onConfirm={deleteTransaction}
        busy={deleting}
        title="Delete transaction?"
        confirmLabel="Delete transaction"
        description={
          <div className="space-y-2">
            <p>
              This transaction dated <strong>{deleteTarget ? fmtDate(deleteTarget.entry_date) : ''}</strong> and all
              its product lines will be permanently removed.
            </p>
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
              All subsequent running balances for {party.party_name} will be recalculated automatically. The deletion
              is recorded in the audit log.
            </p>
          </div>
        }
      />

      {/* Monthly statement modal */}
      <Modal
        open={monthlyModal}
        onClose={() => setMonthlyModal(false)}
        title="Monthly Statement PDF"
        size="sm"
        footer={
          <>
            <button onClick={() => setMonthlyModal(false)} className="btn-secondary btn-sm">
              Cancel
            </button>
            <button onClick={exportMonthlyStatementPdf} className="btn-primary btn-sm">
              <Download className="h-4 w-4" /> Generate PDF
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Choose a month. The statement includes the carried-forward previous balance and all transactions up to
            the end of that month.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Month</label>
              <select className="input" value={mMonth} onChange={(e) => setMMonth(Number(e.target.value))}>
                {MONTH_NAMES.map((mn, i) => (
                  <option key={mn} value={i + 1}>
                    {mn}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Year</label>
              <select className="input" value={mYear} onChange={(e) => setMYear(Number(e.target.value))}>
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </Modal>
    </div>
  );
}
