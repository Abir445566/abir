import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { BookOpen, Download, Search } from 'lucide-react';
import { supabase, getErrorMessage } from '../lib/supabase';
import type { PartyBalance } from '../lib/types';
import { cn, fmtDate, fmtQty } from '../lib/format';
import { EmptyState, ErrorState, PageHeader, Skeleton } from '../components/ui';

export default function Ledgers() {
  const navigate = useNavigate();
  const [rows, setRows] = useState<PartyBalance[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { data, error: err } = await supabase
      .from('v_party_balances')
      .select('*')
      .eq('is_archived', false)
      .order('closing_balance', { ascending: false });
    if (err) setError(getErrorMessage(err));
    else setRows((data ?? []) as PartyBalance[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) =>
        r.party_name.toLowerCase().includes(q) ||
        (r.contact_person ?? '').toLowerCase().includes(q) ||
        (r.phone ?? '').toLowerCase().includes(q),
    );
  }, [rows, search]);

  const grandTotal = filtered.reduce((a, r) => a + Number(r.closing_balance), 0);
  const totalReceived = filtered.reduce((a, r) => a + Number(r.total_received), 0);
  const totalPaid = filtered.reduce((a, r) => a + Number(r.total_replacement_paid), 0);

  return (
    <div>
      <PageHeader
        title="Party Ledgers"
        subtitle="Open any party's independent replacement ledger. Every party keeps its own product-separated running balances."
      />

      <div className="card mb-4 p-4">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search parties by name, contact or phone…"
            className="input !pl-10"
          />
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="card-pad space-y-3">
              <Skeleton className="h-5 w-2/3" />
              <Skeleton className="h-4 w-1/2" />
              <Skeleton className="h-8 w-28" />
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="card">
          <ErrorState message={error} onRetry={load} />
        </div>
      ) : filtered.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<BookOpen className="h-7 w-7" />}
            title="No party ledgers yet"
            description={search ? 'No party matches your search.' : 'Add parties and record replacement entries to open ledgers.'}
          />
        </div>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="card p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Total Received (all parties)</p>
              <p className="mt-1 text-xl font-bold tabular-nums text-emerald-600">{fmtQty(totalReceived)}</p>
            </div>
            <div className="card p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Total Replacement Paid</p>
              <p className="mt-1 text-xl font-bold tabular-nums text-pink-600">{fmtQty(totalPaid)}</p>
            </div>
            <div className="card p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Grand Outstanding</p>
              <p className="mt-1 text-xl font-bold tabular-nums text-navy-900">{fmtQty(grandTotal)}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {filtered.map((p, idx) => (
              <Link
                key={p.id}
                to={`/parties/${p.id}`}
                className="card group relative overflow-hidden p-5 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-card-hover animate-fade-up"
                style={{ animationDelay: `${Math.min(idx * 25, 300)}ms` }}
              >
                <div
                  className={cn(
                    'absolute inset-x-0 top-0 h-1',
                    Number(p.closing_balance) > 0
                      ? 'bg-gradient-to-r from-sky-500 to-blue-500'
                      : Number(p.closing_balance) < 0
                        ? 'bg-gradient-to-r from-pink-500 to-rose-500'
                        : 'bg-slate-200',
                  )}
                />
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-base font-bold text-navy-900 group-hover:text-sky-700">{p.party_name}</p>
                    <p className="mt-0.5 truncate text-xs text-slate-500">
                      {[p.contact_person, p.phone].filter(Boolean).join(' · ') || 'No contact details'}
                    </p>
                  </div>
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-navy-900 text-xs font-bold text-white transition group-hover:bg-sky-600">
                    {p.party_name.slice(0, 2).toUpperCase()}
                  </span>
                </div>

                <div className="mt-4 flex items-end justify-between gap-2">
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Closing Balance</p>
                    <p
                      className={cn(
                        'text-2xl font-bold tabular-nums',
                        Number(p.closing_balance) > 0 ? 'text-navy-900' : Number(p.closing_balance) < 0 ? 'text-rose-600' : 'text-slate-400',
                      )}
                    >
                      {fmtQty(p.closing_balance)}
                    </p>
                  </div>
                  <div className="text-right text-xs text-slate-500">
                    <p>
                      <span className="font-semibold text-emerald-600">{fmtQty(p.total_received)}</span> received
                    </p>
                    <p>
                      <span className="font-semibold text-pink-600">{fmtQty(p.total_replacement_paid)}</span> paid
                    </p>
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-500">
                  <span className="flex items-center gap-1.5">
                    <BookOpen className="h-3.5 w-3.5 text-sky-500" />
                    {p.products_count} product{p.products_count === 1 ? '' : 's'} · {p.transaction_count} txn{p.transaction_count === 1 ? '' : 's'}
                  </span>
                  <span className="tabular-nums">{p.last_transaction_date ? fmtDate(p.last_transaction_date) : '—'}</span>
                </div>
              </Link>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
