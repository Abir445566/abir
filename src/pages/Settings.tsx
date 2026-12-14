import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Building2,
  CheckCircle2,
  Database,
  HardDrive,
  KeyRound,
  LogOut,
  RefreshCw,
  ShieldCheck,
  User,
  Users,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { supabase, getErrorMessage } from '../lib/supabase';
import { PageHeader, Spinner } from '../components/ui';
import { fmtDateTime } from '../lib/format';

interface DbCounts {
  parties: number;
  activeParties: number;
  archivedParties: number;
  products: number;
  transactions: number;
  lines: number;
  openings: number;
  audit: number;
  imports: number;
}

export default function Settings() {
  const { user, signOut } = useAuth();
  const toast = useToast();
  const [counts, setCounts] = useState<DbCounts | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);

  const loadCounts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [p, pr, t, ti, ob, al, ib] = await Promise.all([
        supabase.from('parties').select('id, is_active, is_archived'),
        supabase.from('products').select('id'),
        supabase.from('transactions').select('id', { count: 'exact', head: true }),
        supabase.from('transaction_items').select('id', { count: 'exact', head: true }),
        supabase.from('opening_balances').select('id', { count: 'exact', head: true }),
        supabase.from('audit_logs').select('id', { count: 'exact', head: true }),
        supabase.from('import_batches').select('id', { count: 'exact', head: true }),
      ]);
      const parties = (p.data ?? []) as { is_active: boolean; is_archived: boolean }[];
      setCounts({
        parties: parties.length,
        activeParties: parties.filter((x) => !x.is_archived && x.is_active).length,
        archivedParties: parties.filter((x) => x.is_archived).length,
        products: (pr.data ?? []).length,
        transactions: t.count ?? 0,
        lines: ti.count ?? 0,
        openings: ob.count ?? 0,
        audit: al.count ?? 0,
        imports: ib.count ?? 0,
      });
    } catch (err) {
      setError(getErrorMessage(err));
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    loadCounts();
  }, [loadCounts]);

  const changePassword = async () => {
    setPwError(null);
    if (newPassword.length < 6) {
      setPwError('Password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwError('Passwords do not match.');
      return;
    }
    setPwBusy(true);
    const { error: err } = await supabase.auth.updateUser({ password: newPassword });
    setPwBusy(false);
    if (err) {
      setPwError(err.message);
    } else {
      toast.success('Password updated', 'Use your new password the next time you sign in.');
      setNewPassword('');
      setConfirmPassword('');
    }
  };

  return (
    <div>
      <PageHeader
        title="Settings"
        subtitle="Workspace overview, account security and data health."
        actions={
          <button onClick={loadCounts} className="btn-secondary btn-sm">
            <RefreshCw className="h-4 w-4" /> Refresh
          </button>
        }
      />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {/* Company */}
        <div className="card-pad">
          <div className="mb-4 flex items-center gap-2">
            <Building2 className="h-4 w-4 text-sky-600" />
            <h2 className="text-sm font-bold text-navy-900">Company</h2>
          </div>
          <div className="flex items-center gap-4">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-navy-800 to-navy-950 text-lg font-extrabold text-white">
              AM
            </div>
            <div>
              <p className="text-lg font-bold text-navy-900">AL MADANI ENTERPRISE</p>
              <p className="text-sm text-slate-500">Battery Factory Replacement Management System</p>
            </div>
          </div>
          <div className="mt-5 space-y-2 text-sm text-slate-600">
            <p className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-500" /> Battery Received (Dabit) increases the party balance
            </p>
            <p className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-500" /> Replacement Paid decreases the party balance
            </p>
            <p className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-500" /> Balances are maintained independently per product
            </p>
            <p className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-500" /> Closing = Opening + Received − Replacement Paid
            </p>
          </div>
        </div>

        {/* Account */}
        <div className="card-pad">
          <div className="mb-4 flex items-center gap-2">
            <User className="h-4 w-4 text-sky-600" />
            <h2 className="text-sm font-bold text-navy-900">Account & Security</h2>
          </div>
          <div className="rounded-xl bg-slate-50 p-3.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Signed in as</p>
            <p className="mt-0.5 break-all text-sm font-semibold text-navy-900">{user?.email ?? '—'}</p>
            <p className="mt-0.5 text-xs text-slate-500">Last sign-in: {user?.last_sign_in_at ? fmtDateTime(user.last_sign_in_at) : '—'}</p>
          </div>

          <div className="mt-4 space-y-3">
            <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-500">
              <KeyRound className="h-3.5 w-3.5" /> Change password
            </p>
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="New password (min 6 characters)"
              className="input-sm"
              autoComplete="new-password"
            />
            <input
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Confirm new password"
              className="input-sm"
              autoComplete="new-password"
            />
            {pwError && <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{pwError}</p>}
            <div className="flex items-center gap-2">
              <button onClick={changePassword} disabled={pwBusy || !newPassword} className="btn-primary btn-sm">
                {pwBusy && <Spinner className="h-4 w-4" />} Update password
              </button>
              <button onClick={() => signOut()} className="btn-secondary btn-sm">
                <LogOut className="h-4 w-4" /> Sign out
              </button>
            </div>
          </div>

          <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-xs leading-relaxed text-emerald-800">
            <p className="flex items-center gap-1.5 font-bold"><ShieldCheck className="h-4 w-4" /> Security posture</p>
            <ul className="mt-1.5 list-disc space-y-0.5 pl-4">
              <li>Row Level Security enabled on every table — anonymous access is revoked</li>
              <li>Only authenticated users can read or write replacement data</li>
              <li>Multi-line entries are saved atomically through a security-definer function</li>
              <li>Writes are guarded by validation, triggers and an immutable audit log</li>
              <li>Only the publishable (anon) key is used in the browser — no service-role key in frontend code</li>
            </ul>
          </div>
        </div>

        {/* Data health */}
        <div className="card-pad xl:col-span-2">
          <div className="mb-4 flex items-center gap-2">
            <Database className="h-4 w-4 text-sky-600" />
            <h2 className="text-sm font-bold text-navy-900">Database overview</h2>
          </div>
          {error ? (
            <p className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700">{error}</p>
          ) : loading || !counts ? (
            <div className="flex justify-center py-8">
              <Spinner />
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
                {[
                  ['Parties', counts.parties, 'text-navy-900'],
                  ['Active Parties', counts.activeParties, 'text-emerald-600'],
                  ['Archived Parties', counts.archivedParties, 'text-slate-500'],
                  ['Products', counts.products, 'text-violet-600'],
                  ['Transactions', counts.transactions, 'text-sky-700'],
                  ['Transaction Lines', counts.lines, 'text-sky-700'],
                  ['Opening Balances', counts.openings, 'text-amber-700'],
                  ['Audit Records', counts.audit, 'text-slate-600'],
                  ['Import Batches', counts.imports, 'text-slate-600'],
                ].map(([label, val, tone]) => (
                  <div key={label as string} className="rounded-xl bg-slate-50 p-3.5">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{label as string}</p>
                    <p className={`mt-0.5 text-2xl font-bold tabular-nums ${tone as string}`}>{val as number}</p>
                  </div>
                ))}
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <Link to="/parties" className="btn-secondary btn-sm"><Users className="h-4 w-4" /> Parties</Link>
                <Link to="/import" className="btn-secondary btn-sm"><HardDrive className="h-4 w-4" /> Excel Import</Link>
                <Link to="/reports" className="btn-secondary btn-sm">Reports</Link>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
