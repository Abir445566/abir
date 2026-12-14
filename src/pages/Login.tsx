import { useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { BatteryCharging, Eye, EyeOff, Lock, Mail, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { getErrorMessage } from '../lib/supabase';
import { Spinner } from '../components/ui';

export default function Login() {
  const { session, signIn, signUp, loading } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (!loading && session) {
    return <Navigate to="/" replace />;
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (!email.trim() || !password) {
      setError('Please enter your email and password.');
      return;
    }
    if (mode === 'signup') {
      if (password.length < 6) {
        setError('Password must be at least 6 characters long.');
        return;
      }
      if (password !== confirm) {
        setError('Passwords do not match.');
        return;
      }
    }

    setBusy(true);
    try {
      if (mode === 'signin') {
        const { error: err } = await signIn(email, password);
        if (err) {
          setError(err === 'Invalid login credentials' ? 'Invalid email or password.' : err);
        } else {
          const from = (location.state as { from?: string } | null)?.from;
          navigate(from || '/', { replace: true });
        }
      } else {
        const { error: err, needsConfirmation } = await signUp(email, password);
        if (err) {
          setError(err);
        } else if (needsConfirmation) {
          setNotice('Account created. Please check your email to confirm your address, then sign in.');
          setMode('signin');
        } else {
          navigate('/', { replace: true });
        }
      }
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-navy-950 px-4 py-10">
      {/* ambient background */}
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute -left-40 -top-40 h-[480px] w-[480px] rounded-full bg-sky-500/20 blur-3xl" />
        <div className="absolute -bottom-48 -right-32 h-[520px] w-[520px] rounded-full bg-navy-600/40 blur-3xl" />
        <div
          className="absolute inset-0 opacity-[0.07]"
          style={{
            backgroundImage:
              'linear-gradient(rgba(255,255,255,0.6) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.6) 1px, transparent 1px)',
            backgroundSize: '44px 44px',
          }}
        />
      </div>

      <div className="relative grid w-full max-w-5xl gap-10 lg:grid-cols-[1.05fr_1fr] lg:items-center">
        {/* Brand panel */}
        <div className="hidden text-white lg:block">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-sky-400 to-sky-600 shadow-xl shadow-sky-900/40">
              <BatteryCharging className="h-6 w-6 text-white" />
            </div>
            <div>
              <p className="text-sm font-extrabold uppercase tracking-[0.2em] text-sky-300">
                Al Madani Enterprise
              </p>
              <p className="text-xs text-slate-400">Battery Factory Replacement System</p>
            </div>
          </div>
          <h1 className="mt-10 text-4xl font-bold leading-tight tracking-tight">
            Every party ledger,
            <br />
            <span className="bg-gradient-to-r from-sky-300 to-sky-500 bg-clip-text text-transparent">
              every product balance
            </span>
            <br />
            in one place.
          </h1>
          <p className="mt-4 max-w-md text-sm leading-relaxed text-slate-400">
            Replace the Excel workbook with a secure, real-time replacement ledger. Battery received
            increases the party balance, replacement paid decreases it — independently for every product.
          </p>
          <div className="mt-8 grid grid-cols-2 gap-3">
            {[
              ['Party-wise ledgers', 'Independent, product-separated carry-forward'],
              ['Automatic running balance', 'Recalculated on every edit or delete'],
              ['Power BI-style dashboard', 'Live KPIs and interactive charts'],
              ['Audit trail & security', 'Row Level Security + immutable audit log'],
            ].map(([title, desc]) => (
              <div key={title} className="rounded-2xl border border-white/10 bg-white/[0.04] p-4 backdrop-blur">
                <p className="text-sm font-semibold text-white">{title}</p>
                <p className="mt-1 text-xs leading-relaxed text-slate-400">{desc}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Login card */}
        <div className="mx-auto w-full max-w-md rounded-3xl border border-white/10 bg-white p-7 shadow-2xl sm:p-9">
          <div className="mb-6 flex items-center gap-3 lg:hidden">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-navy-900">
              <BatteryCharging className="h-5 w-5 text-sky-400" />
            </div>
            <div>
              <p className="text-xs font-extrabold uppercase tracking-[0.18em] text-navy-900">
                Al Madani Enterprise
              </p>
              <p className="text-[11px] text-slate-500">Battery Factory Replacement System</p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-navy-900">
            <ShieldCheck className="h-5 w-5 text-sky-600" />
            <h2 className="text-xl font-bold">{mode === 'signin' ? 'Sign in to continue' : 'Create your account'}</h2>
          </div>
          <p className="mt-1 text-sm text-slate-500">
            {mode === 'signin'
              ? 'Enter your credentials to access the replacement ledger.'
              : 'Register a new operator account for this workspace.'}
          </p>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div>
              <label className="label">Email address</label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@almadani.com"
                  className="input !pl-10"
                />
              </div>
            </div>

            <div>
              <label className="label">Password</label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type={showPw ? 'text' : 'password'}
                  autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="input !pl-10 !pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowPw((s) => !s)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  aria-label="Toggle password visibility"
                >
                  {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {mode === 'signup' && (
              <div>
                <label className="label">Confirm password</label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type={showPw ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    placeholder="••••••••"
                    className="input !pl-10"
                  />
                </div>
              </div>
            )}

            {error && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700">
                {error}
              </div>
            )}
            {notice && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-700">
                {notice}
              </div>
            )}

            <button type="submit" disabled={busy} className="btn-primary w-full !py-3">
              {busy && <Spinner className="h-4 w-4" />}
              {mode === 'signin' ? 'Sign in' : 'Create account'}
            </button>
          </form>

          <div className="mt-6 text-center text-sm text-slate-500">
            {mode === 'signin' ? (
              <>
                Don&apos;t have an account?{' '}
                <button
                  onClick={() => {
                    setMode('signup');
                    setError(null);
                  }}
                  className="font-semibold text-sky-600 hover:text-sky-700"
                >
                  Create account
                </button>
              </>
            ) : (
              <>
                Already have an account?{' '}
                <button
                  onClick={() => {
                    setMode('signin');
                    setError(null);
                  }}
                  className="font-semibold text-sky-600 hover:text-sky-700"
                >
                  Sign in
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
