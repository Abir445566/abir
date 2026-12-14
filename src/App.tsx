import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import Layout from './layout/Layout';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Parties from './pages/Parties';
import PartyDetail from './pages/PartyDetail';
import Products from './pages/Products';
import TransactionEntry from './pages/TransactionEntry';
import Transactions from './pages/Transactions';
import Ledgers from './pages/Ledgers';
import ProductSummary from './pages/ProductSummary';
import Reports from './pages/Reports';
import ExcelImport from './pages/ExcelImport';
import Settings from './pages/Settings';
import { FullPageLoader } from './components/ui';

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { session, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100">
        <FullPageLoader label="Preparing workspace…" />
      </div>
    );
  }
  if (!session) {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }
  return <>{children}</>;
}

export default function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route
              element={
                <RequireAuth>
                  <Layout />
                </RequireAuth>
              }
            >
              <Route path="/" element={<Dashboard />} />
              <Route path="/parties" element={<Parties />} />
              <Route path="/parties/:id" element={<PartyDetail />} />
              <Route path="/products" element={<Products />} />
              <Route path="/transactions/new" element={<TransactionEntry />} />
              <Route path="/transactions/:id/edit" element={<TransactionEntry />} />
              <Route path="/transactions" element={<Transactions />} />
              <Route path="/ledgers" element={<Ledgers />} />
              <Route path="/ledgers/:id" element={<PartyDetail />} />
              <Route path="/product-summary" element={<ProductSummary />} />
              <Route path="/reports" element={<Reports />} />
              <Route path="/import" element={<ExcelImport />} />
              <Route path="/settings" element={<Settings />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </ToastProvider>
    </AuthProvider>
  );
}
