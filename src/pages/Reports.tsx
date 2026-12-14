import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CalendarDays,
  CalendarRange,
  Download,
  FileSpreadsheet,
  FileText,
  Filter,
  Search,
  Wallet,
  X,
} from 'lucide-react';
import { supabase, getErrorMessage } from '../lib/supabase';
import type { Party, PartyBalance, Product, ReportLine } from '../lib/types';
import { cn, fmtDate, fmtQty, monthEndISO, monthStartISO, MONTH_NAMES } from '../lib/format';
import { DataTable, type Column } from '../components/DataTable';
import { PageHeader, Skeleton } from '../components/ui';
import { exportExcel, exportTablePdf } from '../lib/export';
import { useToast } from '../context/ToastContext';

type ReportType =
  | 'daily'
  | 'monthly'
  | 'yearly'
  | 'custom'
  | 'party'
  | 'product'
  | 'received'
  | 'paid'
  | 'outstanding';

const REPORT_TYPES: { key: ReportType; label: string; icon: typeof FileText; hint: string }[] = [
  { key: 'daily', label: 'Daily Report', icon: CalendarDays, hint: 'Transactions of a single day' },
  { key: 'monthly', label: 'Monthly Report', icon: CalendarRange, hint: 'One month, carries previous balance' },
  { key: 'yearly', label: 'Yearly Report', icon: CalendarRange, hint: 'Whole year with carry-forward' },
  { key: 'custom', label: 'Custom Range', icon: Filter, hint: 'Any from → to date range' },
  { key: 'party', label: 'Party-wise', icon: FileText, hint: 'Balances per party' },
  { key: 'product', label: 'Product-wise', icon: FileText, hint: 'Balances per product' },
  { key: 'received', label: 'Received', icon: Download, hint: 'Battery received lines only' },
  { key: 'paid', label: 'Replacement Paid', icon: Download, hint: 'Replacement paid lines only' },
  { key: 'outstanding', label: 'Outstanding', icon: Wallet, hint: 'Closing balance per party' },
];

const now = new Date();

export default function Reports() {
  const toast = useToast();
  const [type, setType] = useState<ReportType>('monthly');
  const [partyId, setPartyId] = useState('');
  const [productId, setProductId] = useState('');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  const [day, setDay] = useState(() => now.toISOString().slice(0, 10));
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [fromDate, setFromDate] = useState(monthStartISO(now.getFullYear(), now.getMonth() + 1));
  const [toDate, setToDate] = useState(monthEndISO(now.getFullYear(), now.getMonth() + 1));

  const [parties, setParties] = useState<Party[]>([]);
  const [products, setProducts] = useState<Product[]>([]);

  const [lines, setLines] = useState<ReportLine[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const [partyRows, setPartyRows] = useState<PartyBalance[]>([]);
  const [partyLoading, setPartyLoading] = useState(false);
  const [productRows, setProductRows] = useState<
    { product_id: string; product_name: string; category: string | null; parties_count: number; transactions_count: number; total_received: number; total_replacement_paid: number; net_quantity: number }[]
  >([]);
  const [productLoading, setProductLoading] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(t);
  }, [search]);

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

  /* Compute active date range from report type */
  const range = useMemo(() => {
    if (type === 'daily') return { from: day, to: day };
    if (type === 'monthly') return { from: monthStartISO(year, month), to: monthEndISO(year, month) };
    if (type === 'yearly') return { from: `${year}-01-01`, to: `${year}-12-31` };
    if (type === 'custom') return { from: fromDate || null, to: toDate || null };
    if (type === 'product' && productId) return { from: fromDate || null, to: toDate || null };
    if (type === 'party' || type === 'outstanding') return { from: fromDate || null, to: toDate || null };
    return { from: fromDate || null, to: toDate || null };
  }, [type, day, year, month, fromDate, toDate, productId]);

  const direction = type === 'received' ? 'received' : type === 'paid' ? 'paid' : null;
  const isLineReport = !['party', 'product', 'outstanding'].includes(type);

  const loadLines = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { data, error: err } = await supabase.rpc('get_report_lines', {
      p_date_from: range.from,
      p_date_to: range.to,
      p_party_id: partyId || null,
      p_product_id: productId || null,
      p_direction: direction,
      p_search: debouncedSearch || null,
      p_limit: pageSize,
      p_offset: (page - 1) * pageSize,
    });
    if (err) {
      setError(getErrorMessage(err));
    } else {
      const payload = data as { total?: number; rows?: ReportLine[] } | null;
      setLines(payload?.rows ?? []);
      setTotal(payload?.total ?? 0);
    }
    setLoading(false);
  }, [range.from, range.to, partyId, productId, direction, debouncedSearch, page, pageSize]);

  const loadPartyRows = useCallback(async () => {
    setPartyLoading(true);
    // Outstanding / party-wise: calculate closing balances up to range.to
    if (type === 'outstanding' || type === 'party') {
      const { data, error: err } = await supabase.rpc('get_dashboard', {
        p_date_from: range.from,
        p_date_to: range.to,
        p_party_id: partyId || null,
        p_product_id: productId || null,
      });
      if (err) {
        setError(getErrorMessage(err));
        setPartyRows([]);
      } else {
        const payload = data as { party_outstanding?: { party_id: string; party_name: string; balance: number }[] } | null;
        const mapped: PartyBalance[] = (payload?.party_outstanding ?? []).map((p) => ({
          id: p.party_id,
          party_id: p.party_id,
          party_name: p.party_name,
          contact_person: null,
          phone: null,
          address: null,
          notes: null,
          is_active: true,
          is_archived: false,
          created_at: '',
          updated_at: '',
          opening_balance: 0,
          total_received: 0,
          total_replacement_paid: 0,
          closing_balance: p.balance,
          products_count: 0,
          last_transaction_date: null,
          transaction_count: 0,
        })) as unknown as PartyBalance[];
        // Keep party balance displayed in closing_balance; also fetch full rows when no filters
        setPartyRows(mapped);
      }
    }
    setPartyLoading(false);
  }, [type, range.from, range.to, partyId, productId]);

  const loadProductRows = useCallback(async () => {
    setProductLoading(true);
    const { data, error: err } = await supabase
      .from('v_product_usage')
      .select('*')
      .eq('is_archived', false)
      .order('product_name');
    if (err) {
      setError(getErrorMessage(err));
      setProductRows([]);
    } else {
      setProductRows(
        ((data ?? []) as { product_id: string; product_name: string; category: string | null; parties_count: number; transactions_count: number; total_received: number; total_replacement_paid: number; net_quantity: number }[]),
      );
    }
    setProductLoading(false);
  }, []);

  useEffect(() => {
    setPage(1);
  }, [type, day, year, month, fromDate, toDate, partyId, productId, debouncedSearch, pageSize]);

  useEffect(() => {
    if (isLineReport) loadLines();
    if (type === 'party' || type === 'outstanding') loadPartyRows();
    if (type === 'product') loadProductRows();
  }, [isLineReport, type, loadLines, loadPartyRows, loadProductRows]);

  const totals = useMemo(
    () => ({
      received: lines.reduce((a, l) => a + Number(l.received_quantity), 0),
      paid: lines.reduce((a, l) => a + Number(l.replacement_paid_quantity), 0),
    }),
    [lines],
  );

  const reportTitle = useMemo(() => {
    const t = REPORT_TYPES.find((r) => r.key === type)?.label ?? 'Report';
    if (type === 'daily') return `${t} — ${fmtDate(day)}`;
    if (type === 'monthly') return `${t} — ${MONTH_NAMES[month - 1]} ${year}`;
    if (type === 'yearly') return `${t} — ${year}`;
    return t;
  }, [type, day, month, year]);

  const periodText =
    range.from || range.to ? `${range.from ? fmtDate(range.from) : 'Beginning'} → ${range.to ? fmtDate(range.to) : 'Today'}` : 'All time';

  const filterMeta = [
    { label: 'Period', value: periodText },
    { label: 'Party', value: parties.find((p) => p.id === partyId)?.party_name ?? 'All parties' },
    { label: 'Product', value: products.find((p) => p.id === productId)?.product_name ?? 'All products' },
  ];

  /* ------------------------------ exports -------------------------------- */
  const fetchAllLines = async () => {
    const { data, error: err } = await supabase.rpc('get_report_lines', {
      p_date_from: range.from,
      p_date_to: range.to,
      p_party_id: partyId || null,
      p_product_id: productId || null,
      p_direction: direction,
      p_search: debouncedSearch || null,
      p_limit: 5000,
      p_offset: 0,
    });
    if (err) {
      toast.error('Export failed', getErrorMessage(err));
      return null;
    }
    const payload = data as { total?: number; rows?: ReportLine[] } | null;
    if ((payload?.total ?? 0) > 5000) {
      toast.info('Export limited to 5,000 lines', 'Narrow the filters to export more.');
    }
    return payload?.rows ?? [];
  };

  const exportExcelReport = async () => {
    if (isLineReport) {
      const all = await fetchAllLines();
      if (!all) return;
      exportExcel(`report-${type}-${new Date().toISOString().slice(0, 10)}.xlsx`, [
        {
          name: 'Report',
          rows: [
            [`AL MADANI ENTERPRISE — ${reportTitle}`],
            [`Period: ${periodText}`],
            [],
            ['SL', 'Date', 'Party', 'Product', 'Category', 'Battery Received', 'Replacement Paid', 'Net', 'Reference / CN', 'Notes'],
            ...all.map((l, i) => [
              i + 1,
              l.transaction_date,
              l.party_name,
              l.product_name,
              l.category ?? '',
              Number(l.received_quantity),
              Number(l.replacement_paid_quantity),
              Number(l.received_quantity) - Number(l.replacement_paid_quantity),
              l.reference_number ?? '',
              l.notes ?? '',
            ]),
            [
              '',
              '',
              '',
              '',
              'TOTAL',
              all.reduce((a, l) => a + Number(l.received_quantity), 0),
              all.reduce((a, l) => a + Number(l.replacement_paid_quantity), 0),
              all.reduce((a, l) => a + Number(l.received_quantity) - Number(l.replacement_paid_quantity), 0),
              '',
              '',
            ],
          ],
        },
      ]);
    } else if (type === 'outstanding' || type === 'party') {
      exportExcel(`report-${type}-${new Date().toISOString().slice(0, 10)}.xlsx`, [
        {
          name: 'Report',
          rows: [
            [`AL MADANI ENTERPRISE — ${reportTitle}`],
            [`Period: ${periodText}`],
            [],
            ['SL', 'Party', 'Closing Balance'],
            ...partyRows.map((p, i) => [i + 1, p.party_name, Number(p.closing_balance)]),
            ['', 'GRAND TOTAL', partyRows.reduce((a, p) => a + Number(p.closing_balance), 0)],
          ],
        },
      ]);
    } else {
      exportExcel(`report-product-${new Date().toISOString().slice(0, 10)}.xlsx`, [
        {
          name: 'Product Report',
          rows: [
            [`AL MADANI ENTERPRISE — ${reportTitle}`],
            [],
            ['SL', 'Product', 'Category', 'Parties', 'Transactions', 'Total Received', 'Replacement Paid', 'Net Balance'],
            ...productRows.map((p, i) => [
              i + 1,
              p.product_name,
              p.category ?? '',
              p.parties_count,
              p.transactions_count,
              Number(p.total_received),
              Number(p.total_replacement_paid),
              Number(p.net_quantity),
            ]),
          ],
        },
      ]);
    }
  };

  const exportPdfReport = async () => {
    if (isLineReport) {
      const all = await fetchAllLines();
      if (!all) return;
      exportTablePdf({
        meta: {
          title: `AL MADANI ENTERPRISE — ${reportTitle}`,
          fileName: `report-${type}-${new Date().toISOString().slice(0, 10)}.pdf`,
          orientation: 'landscape',
          meta: filterMeta,
        },
        columns: [
          { header: 'SL', render: (r) => String(all.indexOf(r as never) + 1) },
          { header: 'Date', render: (r) => fmtDate(String(r.transaction_date)) },
          { header: 'Party', dataKey: 'party_name' },
          { header: 'Product', dataKey: 'product_name' },
          { header: 'Battery Received', render: (r) => fmtQty(r.received_quantity) },
          { header: 'Replacement Paid', render: (r) => fmtQty(r.replacement_paid_quantity) },
          { header: 'Net', render: (r) => fmtQty(Number(r.received_quantity) - Number(r.replacement_paid_quantity)) },
          { header: 'Reference / CN', render: (r) => String(r.reference_number || '—') },
          { header: 'Notes', render: (r) => String(r.notes || '') },
        ],
        rows: all as unknown as Record<string, unknown>[],
        summary: [
          { label: 'Total Battery Received', value: fmtQty(all.reduce((a, l) => a + Number(l.received_quantity), 0)) },
          { label: 'Total Replacement Paid', value: fmtQty(all.reduce((a, l) => a + Number(l.replacement_paid_quantity), 0)) },
          { label: 'Net Movement', value: fmtQty(all.reduce((a, l) => a + Number(l.received_quantity) - Number(l.replacement_paid_quantity), 0)) },
        ],
        footNote: 'Balances are independent per product. Historical statements use only transactions up to the selected end date.',
      });
    } else if (type === 'outstanding' || type === 'party') {
      exportTablePdf({
        meta: {
          title: `AL MADANI ENTERPRISE — ${reportTitle}`,
          fileName: `report-${type}-${new Date().toISOString().slice(0, 10)}.pdf`,
          orientation: 'portrait',
          meta: filterMeta,
        },
        columns: [
          { header: 'SL', render: (r) => String(partyRows.indexOf(r as never) + 1) },
          { header: 'Party', dataKey: 'party_name' },
          { header: 'Closing Balance', render: (r) => fmtQty(r.closing_balance) },
        ],
        rows: partyRows as unknown as Record<string, unknown>[],
        summary: [{ label: 'Total Outstanding', value: fmtQty(partyRows.reduce((a, p) => a + Number(p.closing_balance), 0)) }],
        footNote: `Closing balance calculated as of ${range.to ? fmtDate(range.to) : 'today'} — opening + received − replacement paid, independently per product.`,
      });
    } else {
      exportTablePdf({
        meta: {
          title: `AL MADANI ENTERPRISE — ${reportTitle}`,
          fileName: `report-product-${new Date().toISOString().slice(0, 10)}.pdf`,
          orientation: 'landscape',
          meta: [{ label: 'Products', value: String(productRows.length) }],
        },
        columns: [
          { header: 'SL', render: (r) => String(productRows.indexOf(r as never) + 1) },
          { header: 'Product', dataKey: 'product_name' },
          { header: 'Category', render: (r) => String(r.category ?? '—') },
          { header: 'Parties', render: (r) => fmtQty(r.parties_count) },
          { header: 'Transactions', render: (r) => fmtQty(r.transactions_count) },
          { header: 'Total Received', render: (r) => fmtQty(r.total_received) },
          { header: 'Replacement Paid', render: (r) => fmtQty(r.total_replacement_paid) },
          { header: 'Net Balance', render: (r) => fmtQty(r.net_quantity) },
        ],
        rows: productRows as unknown as Record<string, unknown>[],
        summary: [
          { label: 'Total Received', value: fmtQty(productRows.reduce((a, p) => a + Number(p.total_received), 0)) },
          { label: 'Total Replacement Paid', value: fmtQty(productRows.reduce((a, p) => a + Number(p.total_replacement_paid), 0)) },
          { label: 'Total Net Balance', value: fmtQty(productRows.reduce((a, p) => a + Number(p.net_quantity), 0)) },
        ],
      });
    }
  };

  /* ------------------------------ columns -------------------------------- */
  const lineColumns: Column<ReportLine>[] = useMemo(
    () => [
      { key: 'date', header: 'Date', render: (l) => <span className="whitespace-nowrap tabular-nums font-semibold text-navy-900">{fmtDate(l.transaction_date)}</span> },
      {
        key: 'party',
        header: 'Party',
        render: (l) => (
          <Link to={`/parties/${l.party_id}`} className="font-semibold text-sky-700 hover:underline">
            {l.party_name}
          </Link>
        ),
      },
      { key: 'product', header: 'Product', render: (l) => <span className="font-medium text-slate-700">{l.product_name}</span> },
      { key: 'recv', header: 'Battery Received', align: 'right', render: (l) => <span className="tabular-nums font-semibold text-emerald-600">{fmtQty(l.received_quantity, { blankZero: true }) || '—'}</span> },
      { key: 'paid', header: 'Replacement Paid', align: 'right', render: (l) => <span className="tabular-nums font-semibold text-pink-600">{fmtQty(l.replacement_paid_quantity, { blankZero: true }) || '—'}</span> },
      { key: 'ref', header: 'Reference / CN', render: (l) => <span className="block max-w-[160px] truncate text-slate-600" title={l.reference_number ?? ''}>{l.reference_number || '—'}</span> },
      { key: 'notes', header: 'Notes', render: (l) => <span className="block max-w-[200px] truncate text-slate-500" title={l.notes ?? ''}>{l.notes || '—'}</span> },
    ],
    [],
  );

  const partyColumns: Column<PartyBalance>[] = useMemo(
    () => [
      { key: 'sl', header: 'SL', render: (p) => <span className="tabular-nums text-slate-400">{(page - 1) * pageSize + partyRows.indexOf(p) + 1}</span> },
      {
        key: 'party',
        header: 'Party',
        render: (p) => (
          <Link to={`/parties/${(p as unknown as { party_id?: string }).party_id || p.id}`} className="font-semibold text-navy-900 hover:text-sky-600 hover:underline">
            {p.party_name}
          </Link>
        ),
      },
      {
        key: 'balance',
        header: 'Closing Balance',
        align: 'right',
        render: (p) => (
          <span
            className={cn(
              'inline-flex min-w-[64px] justify-end rounded-lg px-2 py-1 tabular-nums font-bold',
              Number(p.closing_balance) > 0 ? 'bg-sky-50 text-navy-900' : Number(p.closing_balance) < 0 ? 'bg-rose-50 text-rose-700' : 'bg-slate-100 text-slate-500',
            )}
          >
            {fmtQty(p.closing_balance)}
          </span>
        ),
      },
    ],
    [page, pageSize, partyRows],
  );

  const productColumns: Column<(typeof productRows)[number]>[] = useMemo(
    () => [
      { key: 'sl', header: 'SL', render: (r) => <span className="tabular-nums text-slate-400">{productRows.indexOf(r) + 1}</span> },
      {
        key: 'product',
        header: 'Product',
        render: (r) => (
          <Link
            to={`/product-summary?product=${r.product_id}`}
            className="font-semibold text-navy-900 hover:text-sky-600 hover:underline"
            title="Open product summary filtered to this product"
          >
            {r.product_name}
          </Link>
        ),
      },
      { key: 'category', header: 'Category', render: (r) => <span className="text-slate-500">{r.category || '—'}</span> },
      { key: 'parties', header: 'Parties', align: 'center', render: (r) => <span className="tabular-nums">{r.parties_count}</span> },
      { key: 'txns', header: 'Transactions', align: 'center', render: (r) => <span className="tabular-nums">{r.transactions_count}</span> },
      { key: 'recv', header: 'Total Received', align: 'right', render: (r) => <span className="tabular-nums font-semibold text-emerald-600">{fmtQty(r.total_received)}</span> },
      { key: 'paid', header: 'Replacement Paid', align: 'right', render: (r) => <span className="tabular-nums font-semibold text-pink-600">{fmtQty(r.total_replacement_paid)}</span> },
      {
        key: 'net',
        header: 'Net Balance',
        align: 'right',
        render: (r) => (
          <span className={cn('inline-flex min-w-[56px] justify-end rounded-lg px-2 py-1 tabular-nums font-bold', Number(r.net_quantity) > 0 ? 'bg-sky-50 text-navy-900' : Number(r.net_quantity) < 0 ? 'bg-rose-50 text-rose-700' : 'bg-slate-100 text-slate-500')}>
            {fmtQty(r.net_quantity)}
          </span>
        ),
      },
    ],
    [productRows],
  );

  const years = useMemo(() => {
    const ys = new Set<number>([now.getFullYear(), now.getFullYear() - 1]);
    for (let y = 2020; y <= now.getFullYear() + 1; y++) ys.add(y);
    return Array.from(ys).sort((a, b) => b - a);
  }, []);

  return (
    <div>
      <PageHeader
        title="Reports"
        subtitle="Daily, monthly, yearly, custom range, party-wise, product-wise, received, replacement paid and outstanding reports — all exportable to PDF and Excel."
        actions={
          <>
            <button onClick={exportExcelReport} className="btn-secondary btn-sm">
              <FileSpreadsheet className="h-4 w-4" /> Export Excel
            </button>
            <button onClick={exportPdfReport} className="btn-secondary btn-sm">
              <FileText className="h-4 w-4" /> Export PDF
            </button>
          </>
        }
      />

      {/* Report type selector */}
      <div className="card mb-4 p-4 sm:p-5">
        <p className="mb-3 text-xs font-bold uppercase tracking-wide text-slate-500">Report type</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-9">
          {REPORT_TYPES.map((r) => {
            const Icon = r.icon;
            return (
              <button
                key={r.key}
                onClick={() => setType(r.key)}
                title={r.hint}
                className={cn(
                  'flex flex-col items-start gap-1.5 rounded-xl border px-3 py-2.5 text-left transition',
                  type === r.key
                    ? 'border-sky-500 bg-sky-50 text-navy-900 shadow-sm ring-2 ring-sky-500/20'
                    : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50',
                )}
              >
                <Icon className={cn('h-4 w-4', type === r.key ? 'text-sky-600' : 'text-slate-400')} />
                <span className="text-xs font-semibold leading-tight">{r.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Filters */}
      <div className="card mb-4 p-4 sm:p-5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-6">
          {type === 'daily' && (
            <div>
              <label className="label">Date</label>
              <input type="date" className="input-sm" value={day} onChange={(e) => setDay(e.target.value)} />
            </div>
          )}
          {(type === 'monthly' || type === 'yearly') && (
            <>
              {(type === 'monthly' || type === 'yearly') && (
                <div>
                  <label className="label">Year</label>
                  <select className="input-sm" value={year} onChange={(e) => setYear(Number(e.target.value))}>
                    {years.map((y) => (
                      <option key={y} value={y}>{y}</option>
                    ))}
                  </select>
                </div>
              )}
              {type === 'monthly' && (
                <div>
                  <label className="label">Month</label>
                  <select className="input-sm" value={month} onChange={(e) => setMonth(Number(e.target.value))}>
                    {MONTH_NAMES.map((mn, i) => (
                      <option key={mn} value={i + 1}>{mn}</option>
                    ))}
                  </select>
                </div>
              )}
            </>
          )}
          {!['daily', 'monthly', 'yearly'].includes(type) && (
            <>
              <div>
                <label className="label">From date <span className="normal-case text-slate-400">(optional)</span></label>
                <input type="date" className="input-sm" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
              </div>
              <div>
                <label className="label">To date <span className="normal-case text-slate-400">(optional)</span></label>
                <input type="date" className="input-sm" value={toDate} onChange={(e) => setToDate(e.target.value)} />
              </div>
            </>
          )}
          {type !== 'product' && (
            <div>
              <label className="label">Party</label>
              <select className="input-sm" value={partyId} onChange={(e) => setPartyId(e.target.value)}>
                <option value="">All parties</option>
                {parties.map((p) => (
                  <option key={p.id} value={p.id}>{p.party_name}</option>
                ))}
              </select>
            </div>
          )}
          {type !== 'product' && (
            <div>
              <label className="label">Product</label>
              <select className="input-sm" value={productId} onChange={(e) => setProductId(e.target.value)}>
                <option value="">All products</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>{p.product_name}</option>
                ))}
              </select>
            </div>
          )}
          {isLineReport && (
            <div className="xl:col-span-2">
              <label className="label">Search</label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Party, product, reference, notes…"
                  className="input-sm !pl-9"
                />
              </div>
            </div>
          )}
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span>
            <span className="font-semibold text-navy-800">{reportTitle}</span> · Period:{' '}
            <span className="font-semibold text-navy-800">{periodText}</span>
          </span>
          {(['party', 'outstanding', 'product'] as ReportType[]).includes(type) && (
            <span className="flex items-center gap-1.5">
              <Wallet className="h-3.5 w-3.5" /> Balances are calculated up to the selected To date — future transactions are excluded.
            </span>
          )}
          {['monthly', 'yearly', 'daily'].includes(type) && (
            <button
              type="button"
              onClick={() => {
                setType('outstanding');
                if (type === 'monthly') {
                  setFromDate(monthStartISO(year, month));
                  setToDate(monthEndISO(year, month));
                } else if (type === 'yearly') {
                  setFromDate(`${year}-01-01`);
                  setToDate(`${year}-12-31`);
                } else {
                  setFromDate(day);
                  setToDate(day);
                }
              }}
              className="text-xs font-semibold text-sky-600 hover:text-sky-700"
            >
              View closing balances for this period →
            </button>
          )}
        </div>
      </div>

      {/* Summary chips for line reports */}
      {isLineReport && !loading && (
        <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="card p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Report Lines</p>
            <p className="mt-1 text-xl font-bold tabular-nums text-navy-900">{total.toLocaleString()}</p>
          </div>
          <div className="card p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Battery Received (page)</p>
            <p className="mt-1 text-xl font-bold tabular-nums text-emerald-600">{fmtQty(totals.received)}</p>
          </div>
          <div className="card p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Replacement Paid (page)</p>
            <p className="mt-1 text-xl font-bold tabular-nums text-pink-600">{fmtQty(totals.paid)}</p>
          </div>
          <div className="card p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Net (page)</p>
            <p className="mt-1 text-xl font-bold tabular-nums text-navy-900">{fmtQty(totals.received - totals.paid)}</p>
          </div>
        </div>
      )}

      {/* Results */}
      {isLineReport && (
        <DataTable
          columns={lineColumns}
          rows={lines}
          loading={loading}
          error={error}
          onRetry={loadLines}
          rowKey={(l) => l.line_id}
          page={page}
          pageSize={pageSize}
          total={total}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          emptyTitle="No report lines"
          emptyDescription="No transactions match this report's period and filters."
          emptyIcon={<FileText className="h-7 w-7" />}
        />
      )}

      {(type === 'party' || type === 'outstanding') && (
        <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-card">
          {partyLoading ? (
            <div className="space-y-3 p-5">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-6" />
              ))}
            </div>
          ) : partyRows.length === 0 ? (
            <div className="px-6 py-12 text-center text-sm text-slate-500">No party balances for this period.</div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse">
                  <thead className="border-b border-slate-200 bg-slate-50/80">
                    <tr>
                      <th className="th">SL</th>
                      <th className="th">Party</th>
                      <th className="th text-right">Closing Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {partyRows.map((p, i) => (
                      <tr key={p.id} className="table-row-hover">
                        <td className="td tabular-nums text-slate-400">{i + 1}</td>
                        <td className="td">
                          <Link to={`/parties/${p.id}`} className="font-semibold text-navy-900 hover:text-sky-600 hover:underline">
                            {p.party_name}
                          </Link>
                        </td>
                        <td className="td text-right">
                          <span
                            className={cn(
                              'inline-flex min-w-[64px] justify-end rounded-lg px-2 py-1 tabular-nums font-bold',
                              Number(p.closing_balance) > 0 ? 'bg-sky-50 text-navy-900' : Number(p.closing_balance) < 0 ? 'bg-rose-50 text-rose-700' : 'bg-slate-100 text-slate-500',
                            )}
                          >
                            {fmtQty(p.closing_balance)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="border-t-2 border-slate-200 bg-slate-50">
                    <tr>
                      <td className="td" colSpan={2}>
                        <span className="font-bold">Grand Total — Closing Balance as of {range.to ? fmtDate(range.to) : 'today'}</span>
                      </td>
                      <td className="td text-right">
                        <span className="inline-flex min-w-[64px] justify-end rounded-lg bg-navy-900 px-2 py-1 tabular-nums font-bold text-white">
                          {fmtQty(partyRows.reduce((a, p) => a + Number(p.closing_balance), 0))}
                        </span>
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {type === 'product' && (
        <DataTable
          columns={productColumns}
          rows={productRows}
          loading={productLoading}
          error={error}
          onRetry={loadProductRows}
          rowKey={(r) => r.product_id}
          emptyTitle="No products"
          emptyDescription="Add products and record replacement entries to build this report."
        />
      )}
    </div>
  );
}
