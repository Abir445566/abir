import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  ArrowDownCircle,
  ArrowUpCircle,
  Boxes,
  CalendarRange,
  Filter,
  PackageSearch,
  RefreshCw,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import { supabase, getErrorMessage } from '../lib/supabase';
import type { DashboardData, Party, Product } from '../lib/types';
import { cn, fmtQty, monthLabel, monthStartISO, monthEndISO, MONTH_NAMES } from '../lib/format';
import { EmptyState, ErrorState, KpiSkeleton, Skeleton } from '../components/ui';

type FilterMode = 'all' | 'year' | 'month' | 'custom';

const COLORS = {
  blue: '#3b82f6',
  sky: '#0ea5e9',
  green: '#10b981',
  pink: '#ec4899',
  navy: '#1e3c66',
  amber: '#f59e0b',
  violet: '#8b5cf6',
};

function KpiCard({
  label,
  value,
  icon,
  tone,
  delay,
  hint,
}: {
  label: string;
  value: string;
  icon: React.ReactNode;
  tone: 'green' | 'pink' | 'blue' | 'navy' | 'sky' | 'violet';
  delay?: number;
  hint?: string;
}) {
  const tones: Record<string, string> = {
    green: 'from-emerald-500 to-emerald-600 shadow-emerald-500/25',
    pink: 'from-pink-500 to-rose-500 shadow-pink-500/25',
    blue: 'from-blue-500 to-blue-600 shadow-blue-500/25',
    navy: 'from-navy-700 to-navy-900 shadow-navy-900/25',
    sky: 'from-sky-500 to-cyan-500 shadow-sky-500/25',
    violet: 'from-violet-500 to-purple-600 shadow-violet-500/25',
  };
  return (
    <div
      className="card group relative overflow-hidden p-5 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-card-hover animate-fade-up"
      style={{ animationDelay: `${delay ?? 0}ms` }}
    >
      <div className="flex items-start justify-between gap-3">
        <div
          className={cn(
            'flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br text-white shadow-lg transition-transform group-hover:scale-105',
            tones[tone],
          )}
        >
          {icon}
        </div>
        {hint && <span className="rounded-lg bg-slate-100 px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">{hint}</span>}
      </div>
      <p className="mt-4 text-2xl font-bold tracking-tight text-navy-900 sm:text-[26px]">{value}</p>
      <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
    </div>
  );
}

function ChartCard({
  title,
  subtitle,
  children,
  className,
  loading,
  actions,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  className?: string;
  loading?: boolean;
  actions?: React.ReactNode;
}) {
  return (
    <div className={cn('card flex flex-col p-5 sm:p-6', className)}>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-navy-900">{title}</h3>
          {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
        </div>
        {actions}
      </div>
      <div className="min-h-0 flex-1">
        {loading ? (
          <div className="flex h-full min-h-[220px] items-center justify-center">
            <div className="w-full space-y-3">
              <Skeleton className="h-6 w-1/3" />
              <Skeleton className="h-40 w-full" />
              <Skeleton className="h-4 w-2/3" />
            </div>
          </div>
        ) : (
          children
        )}
      </div>
    </div>
  );
}

const tooltipStyle = {
  contentStyle: {
    borderRadius: 12,
    border: '1px solid #e2e8f0',
    boxShadow: '0 8px 24px rgba(16,35,63,0.12)',
    fontSize: 12,
  },
};

function truncate(s: string, n = 18) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

export default function Dashboard() {
  const navigate = useNavigate();
  const now = new Date();
  const [mode, setMode] = useState<FilterMode>('all');
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [fromDate, setFromDate] = useState(monthStartISO(now.getFullYear(), now.getMonth() + 1));
  const [toDate, setToDate] = useState(monthEndISO(now.getFullYear(), now.getMonth() + 1));
  const [partyId, setPartyId] = useState('');
  const [productId, setProductId] = useState('');

  const [parties, setParties] = useState<Party[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const dateRange = useMemo(() => {
    if (mode === 'all') return { from: null as string | null, to: null as string | null };
    if (mode === 'year') return { from: `${year}-01-01`, to: `${year}-12-31` };
    if (mode === 'month') return { from: monthStartISO(year, month), to: monthEndISO(year, month) };
    return { from: fromDate || null, to: toDate || null };
  }, [mode, year, month, fromDate, toDate]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [pRes, prRes] = await Promise.all([
        supabase.from('parties').select('*').eq('is_archived', false).order('party_name'),
        supabase.from('products').select('*').eq('is_archived', false).order('product_name'),
      ]);
      if (cancelled) return;
      if (pRes.data) setParties(pRes.data as Party[]);
      if (prRes.data) setProducts(prRes.data as Product[]);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const fetchDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { data: res, error: err } = await supabase.rpc('get_dashboard', {
      p_date_from: dateRange.from,
      p_date_to: dateRange.to,
      p_party_id: partyId || null,
      p_product_id: productId || null,
    });
    if (err) {
      setError(getErrorMessage(err));
      setLoading(false);
      return;
    }
    setData(res as DashboardData);
    setLoading(false);
  }, [dateRange.from, dateRange.to, partyId, productId]);

  useEffect(() => {
    fetchDashboard();
  }, [fetchDashboard, refreshKey]);

  const kpis = data?.kpis;
  const years = useMemo(() => {
    const ys = new Set<number>();
    ys.add(now.getFullYear());
    ys.add(now.getFullYear() - 1);
    for (let y = 2020; y <= now.getFullYear() + 1; y++) ys.add(y);
    return Array.from(ys).sort((a, b) => b - a);
  }, [now]);

  const activeFilterCount = [partyId, productId].filter(Boolean).length + (mode !== 'all' ? 1 : 0);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-sky-600">
            <TrendingUp className="h-3.5 w-3.5" /> Executive Overview
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-navy-900 sm:text-3xl">Dashboard</h1>
          <p className="mt-1 text-sm text-slate-500">
            Real-time battery replacement KPIs and analytics across all parties and products.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link to="/transactions/new" className="btn-accent btn-sm">
            <ArrowUpCircle className="h-4 w-4" /> New Replacement Entry
          </Link>
          <button onClick={() => setRefreshKey((k) => k + 1)} className="btn-secondary btn-sm" title="Refresh">
            <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} /> Refresh
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="card p-4 sm:p-5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-navy-900">
            <Filter className="h-4 w-4 text-sky-600" /> Filters
            {activeFilterCount > 0 && (
              <span className="chip bg-sky-50 text-sky-700 ring-1 ring-inset ring-sky-200">{activeFilterCount} active</span>
            )}
          </div>
          {activeFilterCount > 0 && (
            <button
              onClick={() => {
                setMode('all');
                setPartyId('');
                setProductId('');
              }}
              className="text-xs font-semibold text-slate-500 hover:text-navy-900"
            >
              Reset filters
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1">
            {(
              [
                ['all', 'All Time'],
                ['year', 'Year'],
                ['month', 'Month'],
                ['custom', 'Custom Range'],
              ] as [FilterMode, string][]
            ).map(([m, label]) => (
              <button
                key={m}
                onClick={() => setMode(m)}
                className={cn(
                  'rounded-lg px-3 py-1.5 text-xs font-semibold transition',
                  mode === m ? 'bg-white text-navy-900 shadow-sm' : 'text-slate-500 hover:text-slate-700',
                )}
              >
                {label}
              </button>
            ))}
          </div>

          {(mode === 'year' || mode === 'month') && (
            <div>
              <label className="label">Year</label>
              <select className="input-sm w-32" value={year} onChange={(e) => setYear(Number(e.target.value))}>
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
          )}
          {mode === 'month' && (
            <div>
              <label className="label">Month</label>
              <select className="input-sm w-40" value={month} onChange={(e) => setMonth(Number(e.target.value))}>
                {MONTH_NAMES.map((mn, i) => (
                  <option key={mn} value={i + 1}>
                    {mn}
                  </option>
                ))}
              </select>
            </div>
          )}
          {mode === 'custom' && (
            <>
              <div>
                <label className="label">From</label>
                <input type="date" className="input-sm w-40" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
              </div>
              <div>
                <label className="label">To</label>
                <input type="date" className="input-sm w-40" value={toDate} onChange={(e) => setToDate(e.target.value)} />
              </div>
            </>
          )}

          <div className="min-w-[180px] flex-1 sm:max-w-[220px]">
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
          <div className="min-w-[180px] flex-1 sm:max-w-[220px]">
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
        </div>

        {mode !== 'all' && (
          <p className="mt-3 flex items-center gap-1.5 text-xs text-slate-500">
            <CalendarRange className="h-3.5 w-3.5" />
            Reporting period:{' '}
            <span className="font-semibold text-navy-800">
              {dateRange.from ? dateRange.from.split('-').reverse().join('-') : 'Start'} →{' '}
              {dateRange.to ? dateRange.to.split('-').reverse().join('-') : 'Today'}
            </span>
            <span className="text-slate-400">(outstanding balances are calculated up to the end of this period)</span>
          </p>
        )}
      </div>

      {error ? (
        <div className="card">
          <ErrorState message={error} onRetry={fetchDashboard} />
        </div>
      ) : (
        <>
          {/* KPI cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6">
            {loading || !kpis ? (
              Array.from({ length: 6 }).map((_, i) => <KpiSkeleton key={i} />)
            ) : (
              <>
                <KpiCard
                  label="Total Battery Received"
                  value={fmtQty(kpis.total_received)}
                  icon={<ArrowDownCircle className="h-5 w-5" />}
                  tone="green"
                  hint="Dabit"
                  delay={0}
                />
                <KpiCard
                  label="Total Replacement Paid"
                  value={fmtQty(kpis.total_replacement_paid)}
                  icon={<ArrowUpCircle className="h-5 w-5" />}
                  tone="pink"
                  delay={40}
                />
                <KpiCard
                  label="Total Outstanding Balance"
                  value={fmtQty(kpis.total_outstanding)}
                  icon={<Wallet className="h-5 w-5" />}
                  tone="blue"
                  hint="Closing"
                  delay={80}
                />
                <KpiCard
                  label="Total Parties"
                  value={fmtQty(kpis.total_parties)}
                  icon={<Users className="h-5 w-5" />}
                  tone="navy"
                  delay={120}
                />
                <KpiCard
                  label="Total Products"
                  value={fmtQty(kpis.total_products)}
                  icon={<Boxes className="h-5 w-5" />}
                  tone="violet"
                  delay={160}
                />
                <KpiCard
                  label="Active Parties"
                  value={fmtQty(kpis.active_parties)}
                  icon={<Activity className="h-5 w-5" />}
                  tone="sky"
                  delay={200}
                />
              </>
            )}
          </div>

          {/* Row: Donut + Monthly trend */}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            <ChartCard
              title="Received vs Replacement Paid"
              subtitle="Quantity split for the selected period"
              loading={loading}
              className="xl:col-span-1"
            >
              {data && data.donut.every((d) => Number(d.value) === 0) ? (
                <EmptyState title="No movement yet" description="Add a replacement entry to see the split." className="!py-8" />
              ) : (
                <div className="h-[260px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={data?.donut.map((d, i) => ({ ...d, color: i === 0 ? COLORS.green : COLORS.pink }))}
                        dataKey="value"
                        nameKey="name"
                        innerRadius={62}
                        outerRadius={92}
                        paddingAngle={3}
                        strokeWidth={0}
                      >
                        {(data?.donut ?? []).map((_, i) => (
                          <Cell key={i} fill={i === 0 ? COLORS.green : COLORS.pink} />
                        ))}
                      </Pie>
                      <Tooltip {...tooltipStyle} formatter={(v: number) => fmtQty(v)} />
                      <Legend
                        verticalAlign="bottom"
                        iconType="circle"
                        formatter={(value) => <span className="text-xs text-slate-600">{value}</span>}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              )}
            </ChartCard>

            <ChartCard
              title="Monthly Received vs Replacement Trend"
              subtitle="Battery received and replacement paid per month"
              loading={loading}
              className="xl:col-span-2"
            >
              {data && data.monthly.length === 0 ? (
                <EmptyState title="No monthly activity" description="No transactions in the selected filters." className="!py-8" />
              ) : (
                <div className="h-[260px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={(data?.monthly ?? []).map((m) => ({ ...m, label: monthLabel(m.month) }))} margin={{ top: 5, right: 10, left: -10, bottom: 0 }}>
                      <defs>
                        <linearGradient id="gRecv" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor={COLORS.green} stopOpacity={0.28} />
                          <stop offset="95%" stopColor={COLORS.green} stopOpacity={0} />
                        </linearGradient>
                        <linearGradient id="gPaid" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor={COLORS.pink} stopOpacity={0.25} />
                          <stop offset="95%" stopColor={COLORS.pink} stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e8edf4" vertical={false} />
                      <XAxis dataKey="label" tickLine={false} axisLine={false} />
                      <YAxis tickLine={false} axisLine={false} />
                      <Tooltip {...tooltipStyle} formatter={(v: number) => fmtQty(v)} />
                      <Legend formatter={(value) => <span className="text-xs text-slate-600">{value}</span>} />
                      <Area type="monotone" dataKey="received" name="Battery Received" stroke={COLORS.green} strokeWidth={2.4} fill="url(#gRecv)" />
                      <Area type="monotone" dataKey="paid" name="Replacement Paid" stroke={COLORS.pink} strokeWidth={2.4} fill="url(#gPaid)" />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </ChartCard>
          </div>

          {/* Row: Party outstanding + Product outstanding */}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <ChartCard
              title="Party-wise Outstanding Balance"
              subtitle="Top parties by closing balance — click a bar to open the ledger"
              loading={loading}
            >
              {data && data.party_outstanding.length === 0 ? (
                <EmptyState title="No party balances" description="Balances will appear once parties have transactions or opening balances." className="!py-8" />
              ) : (
                <div style={{ height: Math.max(240, (data?.party_outstanding.length ?? 0) * 34) }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      layout="vertical"
                      data={data?.party_outstanding ?? []}
                      margin={{ top: 0, right: 24, left: 8, bottom: 0 }}
                      onClick={(state) => {
                        const id = (state?.activePayload?.[0]?.payload as { party_id?: string } | undefined)?.party_id;
                        if (id) navigate(`/parties/${id}`);
                      }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#e8edf4" horizontal={false} />
                      <XAxis type="number" tickLine={false} axisLine={false} />
                      <YAxis
                        type="category"
                        dataKey="party_name"
                        width={120}
                        tickLine={false}
                        axisLine={false}
                        tick={{ fontSize: 11 }}
                        tickFormatter={(v: string) => truncate(v, 16)}
                      />
                      <Tooltip {...tooltipStyle} formatter={(v: number) => [fmtQty(v), 'Outstanding']} cursor={{ fill: 'rgba(59,130,246,0.06)' }} />
                      <Bar dataKey="balance" radius={[0, 6, 6, 0]} barSize={18} className="cursor-pointer">
                        {(data?.party_outstanding ?? []).map((entry, i) => (
                          <Cell key={i} fill={entry.balance >= 0 ? COLORS.blue : COLORS.pink} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </ChartCard>

            <ChartCard
              title="Product-wise Outstanding Balance"
              subtitle="Closing replacement balance by battery product"
              loading={loading}
            >
              {data && data.product_outstanding.length === 0 ? (
                <EmptyState title="No product balances" description="Product balances will appear once transactions are recorded." className="!py-8" />
              ) : (
                <div style={{ height: Math.max(240, (data?.product_outstanding.length ?? 0) * 34) }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart layout="vertical" data={data?.product_outstanding ?? []} margin={{ top: 0, right: 24, left: 8, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e8edf4" horizontal={false} />
                      <XAxis type="number" tickLine={false} axisLine={false} />
                      <YAxis
                        type="category"
                        dataKey="product_name"
                        width={120}
                        tickLine={false}
                        axisLine={false}
                        tick={{ fontSize: 11 }}
                        tickFormatter={(v: string) => truncate(v, 16)}
                      />
                      <Tooltip {...tooltipStyle} formatter={(v: number) => [fmtQty(v), 'Outstanding']} cursor={{ fill: 'rgba(16,185,129,0.06)' }} />
                      <Bar dataKey="balance" radius={[0, 6, 6, 0]} barSize={18}>
                        {(data?.product_outstanding ?? []).map((entry, i) => (
                          <Cell key={i} fill={entry.balance >= 0 ? COLORS.green : COLORS.pink} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </ChartCard>
          </div>

          {/* Row: Top parties + Monthly activity */}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <ChartCard title="Top Parties by Outstanding Balance" subtitle="Highest closing balances — click to open ledger" loading={loading}>
              {data && data.top_parties.length === 0 ? (
                <EmptyState title="No outstanding balances" description="All parties currently have zero or negative balances." className="!py-8" />
              ) : (
                <div className="space-y-2.5">
                  {(data?.top_parties ?? []).map((tp, idx) => {
                    const max = Math.max(...(data?.top_parties ?? []).map((x) => Number(x.balance)), 1);
                    const pct = Math.max(4, (Number(tp.balance) / max) * 100);
                    return (
                      <Link
                        key={tp.party_id}
                        to={`/parties/${tp.party_id}`}
                        className="group flex items-center gap-3 rounded-xl px-2 py-2 transition hover:bg-sky-50/70"
                      >
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-navy-900 text-[11px] font-bold text-white">
                          {idx + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-sm font-semibold text-slate-700 group-hover:text-sky-700">
                              {tp.party_name}
                            </span>
                            <span className="shrink-0 text-sm font-bold tabular-nums text-navy-900">
                              {fmtQty(tp.balance)}
                            </span>
                          </div>
                          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-blue-500 to-sky-400 transition-all duration-500"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      </Link>
                    );
                  })}
                </div>
              )}
            </ChartCard>

            <ChartCard
              title="Monthly Transaction Activity"
              subtitle="Number of replacement transactions per month"
              loading={loading}
              actions={
                <Link to="/transactions" className="text-xs font-semibold text-sky-600 hover:text-sky-700">
                  View all →
                </Link>
              }
            >
              {data && data.monthly_activity.length === 0 ? (
                <EmptyState title="No transaction activity" description="Transactions will be charted by month." icon={<PackageSearch className="h-7 w-7" />} className="!py-8" />
              ) : (
                <div className="h-[260px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={(data?.monthly_activity ?? []).map((m) => ({ ...m, label: monthLabel(m.month) }))} margin={{ top: 5, right: 10, left: -10, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e8edf4" vertical={false} />
                      <XAxis dataKey="label" tickLine={false} axisLine={false} />
                      <YAxis tickLine={false} axisLine={false} allowDecimals={false} />
                      <Tooltip {...tooltipStyle} />
                      <Bar dataKey="transactions" name="Transactions" radius={[6, 6, 0, 0]} barSize={26}>
                        {(data?.monthly_activity ?? []).map((_, i) => (
                          <Cell key={i} fill={i % 2 === 0 ? COLORS.sky : COLORS.navy} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </ChartCard>
          </div>
        </>
      )}
    </div>
  );
}
