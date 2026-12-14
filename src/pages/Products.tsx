import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Archive,
  ArchiveRestore,
  Boxes,
  Download,
  History,
  Layers,
  Pencil,
  Plus,
  Power,
  Search,
  Trash2,
} from 'lucide-react';
import { supabase, getErrorMessage, isDuplicateError, isHistoryError } from '../lib/supabase';
import type { ProductUsage } from '../lib/types';
import { cn, fmtDate, fmtQty } from '../lib/format';
import { useToast } from '../context/ToastContext';
import { ConfirmDialog, EmptyState, Modal, PageHeader, Spinner, StatusChip } from '../components/ui';
import { DataTable, type Column } from '../components/DataTable';
import { exportExcel, exportTablePdf } from '../lib/export';

interface BulkRow {
  product_name: string;
  category: string;
  description: string;
}

interface UsageRow {
  line_id: string;
  transaction_id: string;
  transaction_date: string;
  party_id: string;
  party_name: string;
  received_quantity: number;
  replacement_paid_quantity: number;
  reference_number: string | null;
  notes: string | null;
}

export default function Products() {
  const toast = useToast();
  const [rows, setRows] = useState<ProductUsage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive' | 'archived'>('all');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ProductUsage | null>(null);
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [description, setDescription] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkRows, setBulkRows] = useState<BulkRow[]>([
    { product_name: '', category: '', description: '' },
    { product_name: '', category: '', description: '' },
    { product_name: '', category: '', description: '' },
  ]);
  const [bulkSaving, setBulkSaving] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [bulkResult, setBulkResult] = useState<string[] | null>(null);

  const [confirm, setConfirm] = useState<{ kind: 'delete' | 'archive' | 'restore' | 'toggle'; product: ProductUsage } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const [usageProduct, setUsageProduct] = useState<ProductUsage | null>(null);
  const [usageRows, setUsageRows] = useState<UsageRow[]>([]);
  const [usageLoading, setUsageLoading] = useState(false);
  const [usageTotal, setUsageTotal] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { data, error: err } = await supabase
      .from('v_product_usage')
      .select('*')
      .order('product_name', { ascending: true });
    if (err) setError(getErrorMessage(err));
    else setRows((data ?? []) as ProductUsage[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (statusFilter === 'active' && (r.is_archived || !r.is_active)) return false;
      if (statusFilter === 'inactive' && (r.is_archived || r.is_active)) return false;
      if (statusFilter === 'archived' && !r.is_archived) return false;
      if (statusFilter !== 'archived' && r.is_archived && statusFilter !== 'all') return false;
      if (!q) return true;
      return (
        r.product_name.toLowerCase().includes(q) ||
        (r.category ?? '').toLowerCase().includes(q) ||
        (r.description ?? '').toLowerCase().includes(q)
      );
    });
  }, [rows, search, statusFilter]);

  const paged = filtered.slice((page - 1) * pageSize, page * pageSize);
  useEffect(() => setPage(1), [search, statusFilter, pageSize]);

  const categories = useMemo(
    () => Array.from(new Set(rows.map((r) => r.category).filter(Boolean))) as string[],
    [rows],
  );

  /* ------------------------------- actions -------------------------------- */
  const openAdd = () => {
    setEditing(null);
    setName('');
    setCategory('');
    setDescription('');
    setIsActive(true);
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (p: ProductUsage) => {
    setEditing(p);
    setName(p.product_name);
    setCategory(p.category ?? '');
    setDescription(p.description ?? '');
    setIsActive(p.is_active);
    setFormError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!name.trim()) {
      setFormError('Product name is required.');
      return;
    }
    setSaving(true);
    const payload = {
      product_name: name.trim(),
      category: category.trim() || null,
      description: description.trim() || null,
      is_active: isActive,
    };
    try {
      if (editing) {
        const { error: err } = await supabase.from('products').update(payload).eq('id', editing.id);
        if (err) {
          setFormError(isDuplicateError(err) ? 'A product with this name already exists.' : getErrorMessage(err));
          return;
        }
        toast.success('Product updated', payload.product_name);
      } else {
        const { error: err } = await supabase.from('products').insert(payload);
        if (err) {
          setFormError(isDuplicateError(err) ? 'A product with this name already exists.' : getErrorMessage(err));
          return;
        }
        toast.success('Product added', 'No stock or party balance was changed — products only identify replacement lines.');
      }
      setModalOpen(false);
      await load();
    } finally {
      setSaving(false);
    }
  };

  const handleBulkSave = async () => {
    setBulkError(null);
    setBulkResult(null);
    const cleaned = bulkRows
      .map((r) => ({ ...r, product_name: r.product_name.trim(), category: r.category.trim(), description: r.description.trim() }))
      .filter((r) => r.product_name);
    if (cleaned.length === 0) {
      setBulkError('Add at least one product name.');
      return;
    }
    const seen = new Set<string>();
    const duplicatesInInput: string[] = [];
    for (const r of cleaned) {
      const key = r.product_name.toLowerCase();
      if (seen.has(key)) duplicatesInInput.push(r.product_name);
      seen.add(key);
    }
    if (duplicatesInInput.length) {
      setBulkError(`Duplicate names in the list: ${Array.from(new Set(duplicatesInInput)).join(', ')}`);
      return;
    }
    setBulkSaving(true);
    try {
      const existing = new Set(rows.filter((r) => !r.is_archived).map((r) => r.product_name.trim().toLowerCase()));
      const toInsert = cleaned.filter((r) => !existing.has(r.product_name.toLowerCase()));
      const skipped = cleaned.filter((r) => existing.has(r.product_name.toLowerCase())).map((r) => r.product_name);
      const messages: string[] = [];
      if (skipped.length) messages.push(`Skipped ${skipped.length} existing: ${skipped.join(', ')}`);
      if (toInsert.length === 0) {
        setBulkError(messages.join(' · ') || 'All products already exist.');
        return;
      }
      const { error: err } = await supabase.from('products').insert(
        toInsert.map((r) => ({
          product_name: r.product_name,
          category: r.category || null,
          description: r.description || null,
          is_active: true,
        })),
      );
      if (err) {
        setBulkError(getErrorMessage(err));
        return;
      }
      messages.unshift(`Added ${toInsert.length} product${toInsert.length === 1 ? '' : 's'}.`);
      setBulkResult(messages);
      toast.success('Bulk products added', `${toInsert.length} product(s) created. No stock or balances changed.`);
      await load();
      setBulkRows([
        { product_name: '', category: '', description: '' },
        { product_name: '', category: '', description: '' },
        { product_name: '', category: '', description: '' },
      ]);
    } finally {
      setBulkSaving(false);
    }
  };

  const runConfirmAction = async () => {
    if (!confirm) return;
    const { kind, product } = confirm;
    setConfirmBusy(true);
    try {
      if (kind === 'delete') {
        const { error: err } = await supabase.from('products').delete().eq('id', product.id);
        if (err) {
          if (isHistoryError(err)) {
            toast.error('Cannot delete product', 'This product has transaction history. Archive it instead to preserve ledgers.');
          } else {
            toast.error('Could not delete product', getErrorMessage(err));
          }
          setConfirm(null);
          return;
        }
        toast.success('Product deleted', product.product_name);
      } else if (kind === 'archive') {
        const { error: err } = await supabase.from('products').update({ is_archived: true, is_active: false }).eq('id', product.id);
        if (err) toast.error('Could not archive product', getErrorMessage(err));
        else toast.success('Product archived', product.product_name);
      } else if (kind === 'restore') {
        const { error: err } = await supabase.from('products').update({ is_archived: false, is_active: true }).eq('id', product.id);
        if (err) toast.error('Could not restore product', getErrorMessage(err));
        else toast.success('Product restored', product.product_name);
      } else if (kind === 'toggle') {
        const { error: err } = await supabase.from('products').update({ is_active: !product.is_active }).eq('id', product.id);
        if (err) toast.error('Could not update status', getErrorMessage(err));
        else toast.success(product.is_active ? 'Product deactivated' : 'Product activated', product.product_name);
      }
      setConfirm(null);
      await load();
    } finally {
      setConfirmBusy(false);
    }
  };

  const openUsage = async (p: ProductUsage) => {
    setUsageProduct(p);
    setUsageRows([]);
    setUsageTotal(0);
    setUsageLoading(true);
    const { data, error: err } = await supabase.rpc('get_product_usage_history', {
      p_product_id: p.id,
      p_limit: 200,
      p_offset: 0,
    });
    if (err) toast.error('Could not load usage', getErrorMessage(err));
    else {
      const payload = data as { rows?: UsageRow[]; total?: number } | null;
      setUsageRows(payload?.rows ?? []);
      setUsageTotal(payload?.total ?? 0);
    }
    setUsageLoading(false);
  };

  const handleDeleteClick = (p: ProductUsage) => {
    if (Number(p.transactions_count) > 0) setConfirm({ kind: 'archive', product: p });
    else setConfirm({ kind: 'delete', product: p });
  };

  /* ------------------------------- exports -------------------------------- */
  const exportExcelList = () => {
    exportExcel(`products-${new Date().toISOString().slice(0, 10)}.xlsx`, [
      {
        name: 'Products',
        rows: [
          ['SL', 'Product Name', 'Category', 'Description', 'Parties Using', 'Transactions', 'Total Received', 'Replacement Paid', 'Net Balance', 'Last Used', 'Status'],
          ...filtered.map((p, i) => [
            i + 1,
            p.product_name,
            p.category ?? '',
            p.description ?? '',
            p.parties_count,
            p.transactions_count,
            Number(p.total_received),
            Number(p.total_replacement_paid),
            Number(p.net_quantity),
            p.last_used_date ?? '',
            p.is_archived ? 'Archived' : p.is_active ? 'Active' : 'Inactive',
          ]),
        ],
      },
    ]);
  };

  const exportPdfList = () => {
    exportTablePdf({
      meta: {
        title: 'Product Usage Summary',
        fileName: `products-${new Date().toISOString().slice(0, 10)}.pdf`,
        orientation: 'landscape',
        meta: [{ label: 'Products', value: String(filtered.length) }],
      },
      columns: [
        { header: 'SL', render: (r) => String(filtered.indexOf(r as unknown as ProductUsage) + 1) },
        { header: 'Product Name', dataKey: 'product_name' },
        { header: 'Category', render: (r) => String(r.category ?? '—') },
        { header: 'Parties', render: (r) => fmtQty(r.parties_count) },
        { header: 'Transactions', render: (r) => fmtQty(r.transactions_count) },
        { header: 'Total Received', render: (r) => fmtQty(r.total_received) },
        { header: 'Replacement Paid', render: (r) => fmtQty(r.total_replacement_paid) },
        { header: 'Net Balance', render: (r) => fmtQty(r.net_quantity) },
        { header: 'Last Used', render: (r) => fmtDate(String(r.last_used_date ?? '')) },
        { header: 'Status', render: (r) => (r.is_archived ? 'Archived' : r.is_active ? 'Active' : 'Inactive') },
      ],
      rows: filtered as unknown as Record<string, unknown>[],
      footNote: 'Products identify battery types in replacement transactions. Adding a product never creates stock or changes any party balance.',
    });
  };

  const columns: Column<ProductUsage>[] = [
    {
      key: 'name',
      header: 'Product',
      render: (p) => (
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 to-purple-700 text-xs font-bold text-white">
            <Boxes className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="truncate font-semibold text-navy-900">{p.product_name}</p>
            <p className="truncate text-xs text-slate-500">{p.description || p.category || '—'}</p>
          </div>
        </div>
      ),
    },
    {
      key: 'category',
      header: 'Category',
      render: (p) =>
        p.category ? (
          <span className="chip bg-violet-50 text-violet-700 ring-1 ring-inset ring-violet-200">
            <Layers className="h-3 w-3" /> {p.category}
          </span>
        ) : (
          <span className="text-slate-300">—</span>
        ),
    },
    { key: 'parties', header: 'Parties', align: 'center', render: (p) => <span className="tabular-nums text-slate-600">{p.parties_count}</span> },
    { key: 'txns', header: 'Transactions', align: 'center', render: (p) => <span className="tabular-nums text-slate-600">{p.transactions_count}</span> },
    { key: 'received', header: 'Received', align: 'right', render: (p) => <span className="tabular-nums font-medium text-emerald-600">{fmtQty(p.total_received)}</span> },
    { key: 'paid', header: 'Replacement Paid', align: 'right', render: (p) => <span className="tabular-nums font-medium text-pink-600">{fmtQty(p.total_replacement_paid)}</span> },
    {
      key: 'net',
      header: 'Net Balance',
      align: 'right',
      render: (p) => (
        <span
          className={cn(
            'inline-flex min-w-[56px] justify-end rounded-lg px-2 py-1 tabular-nums text-sm font-bold',
            Number(p.net_quantity) > 0 ? 'bg-sky-50 text-navy-900' : Number(p.net_quantity) < 0 ? 'bg-rose-50 text-rose-700' : 'bg-slate-100 text-slate-500',
          )}
        >
          {fmtQty(p.net_quantity)}
        </span>
      ),
    },
    { key: 'last', header: 'Last Used', render: (p) => <span className="whitespace-nowrap text-xs tabular-nums text-slate-500">{p.last_used_date ? fmtDate(p.last_used_date) : '—'}</span> },
    { key: 'status', header: 'Status', render: (p) => <StatusChip active={p.is_active} archived={p.is_archived} /> },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (p) => (
        <div className="flex items-center justify-end gap-1">
          <button onClick={() => openUsage(p)} title="Usage history" className="rounded-lg p-2 text-slate-500 transition hover:bg-violet-50 hover:text-violet-600">
            <History className="h-4 w-4" />
          </button>
          <button onClick={() => openEdit(p)} title="Edit product" className="rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 hover:text-navy-900">
            <Pencil className="h-4 w-4" />
          </button>
          {!p.is_archived && (
            <>
              <button onClick={() => setConfirm({ kind: 'toggle', product: p })} title={p.is_active ? 'Deactivate' : 'Activate'} className="rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 hover:text-amber-600">
                <Power className="h-4 w-4" />
              </button>
              <button onClick={() => setConfirm({ kind: 'archive', product: p })} title="Archive product" className="rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 hover:text-amber-600">
                <Archive className="h-4 w-4" />
              </button>
              <button onClick={() => handleDeleteClick(p)} title="Delete product" className="rounded-lg p-2 text-slate-500 transition hover:bg-rose-50 hover:text-rose-600">
                <Trash2 className="h-4 w-4" />
              </button>
            </>
          )}
          {p.is_archived && (
            <button onClick={() => setConfirm({ kind: 'restore', product: p })} title="Restore product" className="rounded-lg p-2 text-slate-500 transition hover:bg-emerald-50 hover:text-emerald-600">
              <ArchiveRestore className="h-4 w-4" />
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Products"
        subtitle="Battery products identify replacement lines. Adding or editing a product never creates stock or changes any party balance."
        actions={
          <>
            <button onClick={exportExcelList} className="btn-secondary btn-sm">
              <Download className="h-4 w-4" /> Excel
            </button>
            <button onClick={exportPdfList} className="btn-secondary btn-sm">
              <Download className="h-4 w-4" /> PDF
            </button>
            <button onClick={() => { setBulkError(null); setBulkResult(null); setBulkOpen(true); }} className="btn-secondary btn-sm">
              <Layers className="h-4 w-4" /> Bulk Entry
            </button>
            <button onClick={openAdd} className="btn-accent btn-sm">
              <Plus className="h-4 w-4" /> Add Product
            </button>
          </>
        }
      />

      <div className="card mb-4 flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by product name, category or description…"
            className="input !pl-10"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1">
          {(
            [
              ['all', 'All'],
              ['active', 'Active'],
              ['inactive', 'Inactive'],
              ['archived', 'Archived'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setStatusFilter(key)}
              className={cn(
                'rounded-lg px-3 py-1.5 text-xs font-semibold transition',
                statusFilter === key ? 'bg-white text-navy-900 shadow-sm' : 'text-slate-500 hover:text-slate-700',
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <DataTable
        columns={columns}
        rows={paged}
        loading={loading}
        error={error}
        onRetry={load}
        rowKey={(r) => r.id}
        page={page}
        pageSize={pageSize}
        total={filtered.length}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        emptyTitle="No products found"
        emptyDescription={search ? 'Try a different search term.' : 'Add battery products to use them in replacement entries.'}
        emptyIcon={<Boxes className="h-7 w-7" />}
        emptyAction={
          !search && (
            <button onClick={openAdd} className="btn-accent btn-sm">
              <Plus className="h-4 w-4" /> Add Product
            </button>
          )
        }
      />

      {/* Add / Edit product modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Product' : 'Add Product'}
        size="md"
        footer={
          <>
            <button onClick={() => setModalOpen(false)} className="btn-secondary btn-sm" disabled={saving}>
              Cancel
            </button>
            <button type="submit" form="product-form" className="btn-primary btn-sm" disabled={saving}>
              {saving && <Spinner className="h-4 w-4" />}
              {editing ? 'Save changes' : 'Add product'}
            </button>
          </>
        }
      >
        <form id="product-form" onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="label">Product name *</label>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. 200Ah Tubular Battery" autoFocus />
          </div>
          <div>
            <label className="label">Category</label>
            <input
              className="input"
              list="product-categories"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="e.g. Tubular, Maintenance Free, Solar"
            />
            <datalist id="product-categories">
              {categories.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </div>
          <div>
            <label className="label">Description</label>
            <textarea className="input min-h-[76px] resize-y" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional details…" />
          </div>
          <label className="flex items-center gap-2.5">
            <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500" />
            <span className="text-sm text-slate-700">Product is active</span>
          </label>
          <p className="rounded-xl bg-sky-50 px-3.5 py-2.5 text-xs leading-relaxed text-sky-800">
            Product names must be unique. Adding a product never creates stock and never changes any party balance.
          </p>
          {formError && <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700">{formError}</div>}
        </form>
      </Modal>

      {/* Bulk entry modal */}
      <Modal
        open={bulkOpen}
        onClose={() => !bulkSaving && setBulkOpen(false)}
        title="Bulk Product Entry"
        size="xl"
        footer={
          <>
            <button onClick={() => setBulkOpen(false)} className="btn-secondary btn-sm" disabled={bulkSaving}>
              Close
            </button>
            <button onClick={handleBulkSave} className="btn-primary btn-sm" disabled={bulkSaving}>
              {bulkSaving && <Spinner className="h-4 w-4" />}
              Save all products
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="rounded-xl bg-sky-50 px-3.5 py-2.5 text-xs leading-relaxed text-sky-800">
            Add multiple products at once. Existing product names are skipped automatically — duplicates are never created.
          </p>
          <div className="overflow-hidden rounded-xl border border-slate-200">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-2 font-bold">#</th>
                  <th className="px-3 py-2 font-bold">Product Name</th>
                  <th className="px-3 py-2 font-bold">Category</th>
                  <th className="px-3 py-2 font-bold">Description</th>
                  <th className="w-10 px-2 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {bulkRows.map((r, idx) => (
                  <tr key={idx}>
                    <td className="px-3 py-1.5 text-xs text-slate-400">{idx + 1}</td>
                    <td className="px-2 py-1.5">
                      <input
                        className="input-sm"
                        value={r.product_name}
                        onChange={(e) => setBulkRows((prev) => prev.map((x, i) => (i === idx ? { ...x, product_name: e.target.value } : x)))}
                        placeholder="Product name"
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <input
                        className="input-sm"
                        list="product-categories"
                        value={r.category}
                        onChange={(e) => setBulkRows((prev) => prev.map((x, i) => (i === idx ? { ...x, category: e.target.value } : x)))}
                        placeholder="Category"
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <input
                        className="input-sm"
                        value={r.description}
                        onChange={(e) => setBulkRows((prev) => prev.map((x, i) => (i === idx ? { ...x, description: e.target.value } : x)))}
                        placeholder="Description"
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <button
                        type="button"
                        onClick={() => setBulkRows((prev) => (prev.length === 1 ? prev : prev.filter((_, i) => i !== idx)))}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        title="Remove row"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button
            type="button"
            onClick={() => setBulkRows((prev) => [...prev, { product_name: '', category: '', description: '' }])}
            className="btn-secondary btn-sm"
          >
            <Plus className="h-4 w-4" /> Add row
          </button>
          {bulkError && <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700">{bulkError}</div>}
          {bulkResult && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-700">
              {bulkResult.map((m) => (
                <p key={m}>{m}</p>
              ))}
            </div>
          )}
        </div>
      </Modal>

      {/* Usage history modal */}
      <Modal
        open={!!usageProduct}
        onClose={() => setUsageProduct(null)}
        title={`Usage History — ${usageProduct?.product_name ?? ''}`}
        size="xl"
      >
        {usageLoading ? (
          <div className="flex justify-center py-10">
            <Spinner />
          </div>
        ) : usageRows.length === 0 ? (
          <EmptyState icon={<History className="h-7 w-7" />} title="No usage yet" description="This product has not been used in any replacement transaction." />
        ) : (
          <div>
            <p className="mb-3 text-xs text-slate-500">
              Showing {usageRows.length} of {usageTotal} transaction line(s) using this product across all parties.
            </p>
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full min-w-max text-sm">
                <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-3 py-2 font-bold">Date</th>
                    <th className="px-3 py-2 font-bold">Party</th>
                    <th className="px-3 py-2 text-right font-bold">Received</th>
                    <th className="px-3 py-2 text-right font-bold">Replacement Paid</th>
                    <th className="px-3 py-2 font-bold">Reference / CN</th>
                    <th className="px-3 py-2 font-bold">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {usageRows.map((u) => (
                    <tr key={u.line_id} className="table-row-hover">
                      <td className="px-3 py-2 whitespace-nowrap tabular-nums">{fmtDate(u.transaction_date)}</td>
                      <td className="px-3 py-2 font-semibold text-navy-900">{u.party_name}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-emerald-600">{fmtQty(u.received_quantity, { blankZero: true }) || '—'}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-pink-600">{fmtQty(u.replacement_paid_quantity, { blankZero: true }) || '—'}</td>
                      <td className="px-3 py-2 text-slate-600">{u.reference_number || '—'}</td>
                      <td className="px-3 py-2 text-slate-600">{u.notes || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={!!confirm}
        onCancel={() => !confirmBusy && setConfirm(null)}
        onConfirm={runConfirmAction}
        busy={confirmBusy}
        tone={confirm?.kind === 'delete' || confirm?.kind === 'archive' ? 'danger' : 'primary'}
        title={
          confirm?.kind === 'delete'
            ? 'Delete product?'
            : confirm?.kind === 'archive'
              ? 'Archive product?'
              : confirm?.kind === 'restore'
                ? 'Restore product?'
                : confirm?.product.is_active
                  ? 'Deactivate product?'
                  : 'Activate product?'
        }
        confirmLabel={
          confirm?.kind === 'delete'
            ? 'Delete product'
            : confirm?.kind === 'archive'
              ? 'Archive product'
              : confirm?.kind === 'restore'
                ? 'Restore product'
                : confirm?.product.is_active
                  ? 'Deactivate'
                  : 'Activate'
        }
        description={
          confirm && (
            <>
              {confirm.kind === 'delete' && (
                <p>
                  Permanently delete <strong>{confirm.product.product_name}</strong>? This is only allowed because the
                  product has no transaction history.
                </p>
              )}
              {confirm.kind === 'archive' && (
                <>
                  <p>
                    <strong>{confirm.product.product_name}</strong> has transaction history and cannot be permanently
                    deleted.
                  </p>
                  <p className="mt-2">Archiving keeps all ledger history intact and hides the product from new entries. You can restore it later.</p>
                </>
              )}
              {confirm.kind === 'restore' && (
                <p>
                  Restore <strong>{confirm.product.product_name}</strong> so it can be used in replacement entries again?
                </p>
              )}
              {confirm.kind === 'toggle' && (
                <p>
                  {confirm.product.is_active ? 'Deactivate' : 'Activate'} <strong>{confirm.product.product_name}</strong>?
                </p>
              )}
            </>
          )
        }
      />
    </div>
  );
}
