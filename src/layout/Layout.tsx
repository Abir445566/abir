import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  BatteryCharging,
  BookOpen,
  Boxes,
  FileSpreadsheet,
  FileText,
  LayoutDashboard,
  LogOut,
  Menu,
  PackageSearch,
  PlusCircle,
  ReceiptText,
  Settings as SettingsIcon,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { cn } from '../lib/format';

const NAV = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/parties', label: 'Parties', icon: Users },
  { to: '/products', label: 'Products', icon: Boxes },
  { to: '/transactions/new', label: 'New Replacement Entry', icon: PlusCircle },
  { to: '/transactions', label: 'All Transactions', icon: ReceiptText, end: true },
  { to: '/ledgers', label: 'Party Ledgers', icon: BookOpen },
  { to: '/product-summary', label: 'Product Summary', icon: PackageSearch },
  { to: '/reports', label: 'Reports', icon: FileText },
  { to: '/import', label: 'Excel Import', icon: FileSpreadsheet },
  { to: '/settings', label: 'Settings', icon: SettingsIcon },
];

function Brand({ compact }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-sky-400 to-sky-600 shadow-lg shadow-sky-900/30">
        <BatteryCharging className="h-5 w-5 text-white" />
      </div>
      {!compact && (
        <div className="min-w-0">
          <p className="truncate text-[13px] font-extrabold uppercase tracking-wider text-white">
            Al Madani
          </p>
          <p className="truncate text-[10px] font-medium uppercase tracking-widest text-sky-300/80">
            Enterprise
          </p>
        </div>
      )}
    </div>
  );
}

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();

  const handleSignOut = async () => {
    await signOut();
    navigate('/login');
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between px-5 py-5">
        <Brand />
      </div>

      <div className="mx-3 mb-3 rounded-xl border border-white/10 bg-white/5 px-3 py-2.5">
        <p className="text-[10px] font-semibold uppercase tracking-widest text-sky-300/70">
          Replacement Ledger
        </p>
        <p className="mt-0.5 truncate text-xs font-medium text-slate-200">
          Battery Factory System
        </p>
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto px-3 pb-4">
        {NAV.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={onNavigate}
              className={({ isActive }) =>
                cn(
                  'group flex items-center gap-3 rounded-xl px-3 py-2.5 text-[13px] font-semibold transition-all duration-150',
                  isActive
                    ? 'bg-gradient-to-r from-sky-500/90 to-sky-600/80 text-white shadow-lg shadow-sky-950/40'
                    : 'text-slate-300/90 hover:bg-white/8 hover:bg-white/10 hover:text-white',
                )
              }
            >
              {({ isActive }) => (
                <>
                  <Icon
                    className={cn(
                      'h-[18px] w-[18px] shrink-0 transition-transform group-hover:scale-105',
                      isActive ? 'text-white' : 'text-sky-300/70',
                    )}
                  />
                  <span className="truncate">{item.label}</span>
                </>
              )}
            </NavLink>
          );
        })}
      </nav>

      <div className="border-t border-white/10 px-3 py-3">
        <div className="flex items-center gap-3 rounded-xl px-2 py-1.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-sky-500/20 text-xs font-bold text-sky-200">
            {(user?.email?.[0] ?? 'A').toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold text-white">{user?.email ?? 'Operator'}</p>
            <p className="text-[10px] text-sky-300/70">Signed in</p>
          </div>
          <button
            onClick={handleSignOut}
            title="Sign out"
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

export default function Layout() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  return (
    <div className="min-h-screen bg-slate-100">
      {/* Desktop sidebar */}
      <aside className="no-print fixed inset-y-0 left-0 z-40 hidden w-64 bg-gradient-to-b from-navy-900 via-navy-900 to-navy-950 shadow-sidebar lg:block">
        <SidebarContent />
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden">
          <div
            className="absolute inset-0 bg-navy-950/60 backdrop-blur-[2px] animate-fade-in"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="absolute inset-y-0 left-0 w-72 max-w-[85vw] bg-gradient-to-b from-navy-900 to-navy-950 shadow-2xl animate-fade-in">
            <button
              onClick={() => setMobileOpen(false)}
              className="absolute right-3 top-5 rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
              aria-label="Close menu"
            >
              <X className="h-5 w-5" />
            </button>
            <SidebarContent onNavigate={() => setMobileOpen(false)} />
          </aside>
        </div>
      )}

      {/* Main area */}
      <div className="lg:pl-64">
        {/* Mobile topbar */}
        <header className="no-print sticky top-0 z-30 flex items-center justify-between border-b border-slate-200 bg-white/90 px-4 py-3 backdrop-blur lg:hidden">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-navy-900">
              <BatteryCharging className="h-4 w-4 text-sky-400" />
            </div>
            <span className="text-sm font-extrabold uppercase tracking-wider text-navy-900">
              Al Madani
            </span>
          </div>
          <button
            onClick={() => setMobileOpen(true)}
            className="rounded-xl border border-slate-200 p-2 text-slate-600"
            aria-label="Open menu"
          >
            <Menu className="h-5 w-5" />
          </button>
        </header>

        <main className="min-h-screen bg-gradient-to-br from-sky-50/60 via-slate-100 to-slate-100 px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
          <div className="mx-auto max-w-[1500px] animate-fade-up">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
