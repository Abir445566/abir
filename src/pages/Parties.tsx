import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  Archive,
  ArchiveRestore,
  BookOpen,
  Download,
  Eye,
  Pencil,
  Plus,
  Power,
  Search,
  Trash2,
  Users,
} from 'lucide-react';
import { supabase, getErrorMessage, isDuplicateError, isHistoryError } from '../lib/supabase';
import type { PartyBalance } from '../lib/types';
import { cn, fmtDate, fmtQty } from '../lib/format';
import { useToast } from '../context/ToastContext';
import { ConfirmDialog, EmptyState, Modal, PageHeader, Spinner, StatusChip } from '../components/ui';
import { DataTable, type Column } from '../components/DataTable';
import { exportExcel, exportTablePdf } from '../lib/export';

interface PartyFormState {
  party_name: string;
  contact_person: string;
  phone: string;
  address: string;
  notes: string;
  is_active: boolean;
}

const emptyForm: PartyFormState = {
  party_name: '',
  contact_person: '',
  phone: '',
  address: '',
  notes: '',
  is_active: true,
};

export default function Parties() {
  const toast = useToast();
  const [rows, setRows] = useState<PartyBalance[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive' | 'archived'>('all');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<PartyBalance | null>(null);
  const [form, setForm] = useState<PartyFormState>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [confirm, setConfirm] = useState<{ kind: 'delete' | 'archive' | 'restore' | 'toggle'; party: PartyBalance } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { data, error: err } = await supabase
      .from('v_party_balances')
      .select('*')
      .order('party_name', { ascending: true });
    if (err) {
      setError(getErrorMessage(err));
    } else {
      setRows((data ?? []) as PartyBalance[]);
    }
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
        r.party_name.toLowerCase().includes(q) ||
        (r.contact_person ?? '').toLowerCase().includes(q) ||
        (r.phone ?? '').toLowerCase().includes(q) ||
        (r.address ?? '').toLowerCase().includes(q)
      );
    });
  }, [rows, search, statusFilter]);

  const paged = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filtered.slice(start, start + pageSize);
  }, [filtered, page, pageSize]);

  useEffect(() => {
    setPage(1);
  }, [search, statusFilter, pageSize]);

  const openAdd = () => {
    setEditing(null);
    setForm(emptyForm);
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (p: PartyBalance) => {
    setEditing(p);
    setForm({
      party_name: p.party_name,
      contact_person: p.contact_person ?? '',
      phone: p.phone ?? '',
      address: p.address ?? '',
      notes: p.notes ?? '',
      is_active: p.is_active,
    });
    setFormError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!form.party_name.trim()) {
      setFormError('Party name is required.');
      return;
    }
    setSaving(true);
    const payload = {
      party_name: form.party_name.trim(),
      contact_person: form.contact_person.trim() || null,
      phone: form.phone.trim() || null,
      address: form.address.trim() || null,
      notes: form.notes.trim() || null,
      is_active: form.is_active,
    };
    try {
      if (editing) {
        const { error: err } = await supabase.from('parties').update(payload).eq('id', editing.id);
        if (err) {
          setFormError(isDuplicateError(err) ? 'A party with this name already exists.' : getErrorMessage(err));
          return;
        }
        toast.success('Party updated', payload.party_name);
      } else {
        const { error: err } = await supabase.from('parties').insert(payload);
        if (err) {
          setFormError(isDuplicateError(err) ? 'A party with this name already exists.' : getErrorMessage(err));
          return;
        }
        toast.success('Party added', payload.party_name);
      }
      setModalOpen(false);
      await load();
    } finally {
      setSaving(false);
    }
  };

  const runConfirmAction = async () => {
    if (!confirm) return;
    const { kind, party } = confirm;
    setConfirmBusy(true);
    try {
      if (kind === 'delete') {
        const { error: err } = await supabase.from('parties').delete().eq('id', party.id);
        if (err) {
          if (isHistoryError(err)) {
            toast.error(
              'Cannot delete party',
              'This party has transaction history. Archive it instead to preserve the ledger.',
            );
          } else {
            toast.error('Could not delete party', getErrorMessage(err));
          }
          setConfirm(null);
          return;
        }
        toast.success('Party deleted', party.party_name);
      } else if (kind === 'archive') {
        const { error: err } = await supabase
          .from('parties')
          .update({ is_archived: true, is_active: false })
          .eq('id', party.id);
        if (err) {
          toast.error('Could not archive party', getErrorMessage(err));
        } else {
          toast.success('Party archived', `${party.party_name} is preserved with its full ledger.`);
        }
      } else if (kind === 'restore') {
        const { error: err } = await supabase
          .from('parties')
          .update({ is_archived: false, is_active: true })
          .eq('id', party.id);
        if (err) {
          toast.error('Could not restore party', getErrorMessage(err));
        } else {
          toast.success('Party restored', party.party_name);
        }
      } else if (kind === 'toggle') {
        const { error: err } = await supabase
          .from('parties')
          .update({ is_active: !party.is_active })
          .eq('id', party.id);
        if (err) {
          toast.error('Could not update status', getErrorMessage(err));
        } else {
          toast.success(party.is_active ? 'Party deactivated' : 'Party activated', party.party_name);
        }
      }
      setConfirm(null);
      await load();
    } finally {
      setConfirmBusy(false);
    }
  };

  const handleDeleteClick = (p: PartyBalance) => {
    const hasHistory = Number(p.transaction_count) > 0 || Number(p.opening_balance) !== 0 || Number(p.products_count) > 0;
    if (hasHistory) {
      setConfirm({ kind: 'archive', party: p });
    } else {
      setConfirm({ kind: 'delete', party: p });
    }
  };

  const exportPartyListPdf = () => {
    exportTablePdf({
      meta: {
        title: 'Party List — Outstanding Balances',
        fileName: `parties-${new Date().toISOString().slice(0, 10)}.pdf`,
        orientation: 'landscape',
        meta: [
          { label: 'Parties', value: String(filtered.length) },
          { label: 'Status filter', value: statusFilter },
        ],
      },
      columns: [
        { header: 'SL', render: (r) => String(filtered.indexOf(r as unknown as PartyBalance) + 1) },
        { header: 'Party Name', dataKey: 'party_name' },
        { header: 'Contact Person', render: (r) => String(r.contact_person ?? '—') },
        { header: 'Phone', render: (r) => String(r.phone ?? '—') },
        { header: 'Opening', render: (r) => fmtQty(r.opening_balance) },
        { header: 'Received', render: (r) => fmtQty(r.total_received) },
        { header: 'Replacement Paid', render: (r) => fmtQty(r.total_replacement_paid) },
        { header: 'Closing Balance', render: (r) => fmtQty(r.closing_balance) },
        { header: 'Products', render: (r) => fmtQty(r.products_count) },
        { header: 'Last Txn', render: (r) => fmtDate(String(r.last_transaction_date ?? '')) },
        { header: 'Status', render: (r) => (r.is_archived ? 'Archived' : r.is_active ? 'Active' : 'Inactive') },
      ],
      rows: filtered as unknown as Record<string, unknown>[],
      summary: [
        { label: 'Total Outstanding', value: fmtQty(filtered.reduce((a, r) => a + Number(r.closing_balance), 0)) },
        { label: 'Total Received', value: fmtQty(filtered.reduce((a, r) => a + Number(r.total_received), 0)) },
        { label: 'Total Replacement Paid', value: fmtQty(filtered.reduce((a, r) => a + Number(r.total_replacement_paid), 0)) },
      ],
    });
  };

  const exportPartyListExcel = () => {
    exportExcel(`parties-${new Date().toISOString().slice(0, 10)}.xlsx`, [
      {
        name: 'Parties',
        rows: [
          ['SL', 'Party Name', 'Contact Person', 'Phone', 'Address', 'Opening Balance', 'Total Received', 'Replacement Paid', 'Closing Balance', 'Products', 'Last Transaction', 'Status', 'Notes'],
          ...filtered.map((p, i) => [
            i + 1,
            p.party_name,
            p.contact_person ?? '',
            p.phone ?? '',
            p.address ?? '',
            Number(p.opening_balance),
            Number(p.total_received),
            Number(p.total_replacement_paid),
            Number(p.closing_balance),
            Number(p.products_count),
            p.last_transaction_date ?? '',
            p.is_archived ? 'Archived' : p.is_active ? 'Active' : 'Inactive',
            p.notes ?? '',
          ]),
        ],
      },
    ]);
  };

  const exportLedger = async (p: PartyBalance) => {
    const { data, error: err } = await supabase.rpc('get_party_ledger', {
      p_party_id: p.id,
      p_date_from: null,
      p_date_to: null,
      p_product_id: null,
    });
    if (err) {
      toast.error('Export failed', getErrorMessage(err));
      return;
    }
    const { exportLedgerPdf } = await import('../lib/export');
    const { data: summary } = await supabase.rpc('get_party_product_summary', {
      p_party_id: p.id,
      p_date_to: null,
    });
    exportLedgerPdf({
      partyName: p.party_name,
      rows: (data ?? []) as never,
      productSummaries: (summary ?? []) as never,
      fileName: `ledger-${p.party_name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.pdf`,
    });
  };

  const columns: Column<PartyBalance>[] = [
    {
      key: 'party',
      header: 'Party',
      render: (p) => (
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-navy-700 to-navy-900 text-xs font-bold text-white">
            {p.party_name.slice(0, 2).toUpperCase()}
          </div>
          <div className="min-w-0">
            <Link
              to={`/parties/${p.id}`}
              onClick={(e) => e.stopPropagation()}
              className="block truncate font-semibold text-navy-900 hover:text-sky-600 hover:underline"
            >
              {p.party_name}
            </Link>
            <p className="truncate text-xs text-slate-500">
              {p.contact_person || p.phone || '—'}
              {p.contact_person && p.phone ? ` · ${p.phone}` : ''}
            </p>
          </div>
        </div>
      ),
    },
    {
      key: 'opening',
      header: 'Opening',
      align: 'right',
      render: (p) => <span className="tabular-nums text-slate-600">{fmtQty(p.opening_balance)}</span>,
    },
    {
      key: 'received',
      header: 'Received',
      align: 'right',
      render: (p) => <span className="tabular-nums font-medium text-emerald-600">{fmtQty(p.total_received)}</span>,
    },
    {
      key: 'paid',
      header: 'Replacement Paid',
      align: 'right',
      render: (p) => <span className="tabular-nums font-medium text-pink-600">{fmtQty(p.total_replacement_paid)}</span>,
    },
    {
      key: 'closing',
      header: 'Closing Balance',
      align: 'right',
      render: (p) => (
        <span
          className={cn(
            'inline-flex min-w-[64px] justify-end rounded-lg px-2 py-1 tabular-nums text-sm font-bold',
            Number(p.closing_balance) > 0
              ? 'bg-sky-50 text-navy-900'
              : Number(p.closing_balance) < 0
                ? 'bg-rose-50 text-rose-700'
                : 'bg-slate-100 text-slate-500',
          )}
        >
          {fmtQty(p.closing_balance)}
        </span>
      ),
    },
    {
      key: 'products',
      header: 'Products',
      align: 'center',
      render: (p) => <span className="tabular-nums text-slate-600">{p.products_count}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (p) => <StatusChip active={p.is_active} archived={p.is_archived} />,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (p) => (
        <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          <Link to={`/parties/${p.id}`} title="View ledger" className="rounded-lg p-2 text-slate-500 transition hover:bg-sky-50 hover:text-sky-600">
            <BookOpen className="h-4 w-4" />
          </Link>
          <button onClick={() => exportLedger(p)} title="Export statement PDF" className="rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 hover:text-navy-900">
            <Download className="h-4 w-4" />
          </button>
          <button onClick={() => openEdit(p)} title="Edit party" className="rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 hover:text-navy-900">
            <Pencil className="h-4 w-4" />
          </button>
          {!p.is_archived && (
            <>
              <button
                onClick={() => setConfirm({ kind: 'toggle', party: p })}
                title={p.is_active ? 'Deactivate' : 'Activate'}
                className="rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 hover:text-amber-600"
              >
                <Power className="h-4 w-4" />
              </button>
              <button
                onClick={() => setConfirm({ kind: 'archive', party: p })}
                title="Archive party"
                className="rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 hover:text-amber-600"
              >
                <Archive className="h-4 w-4" />
              </button>
            </>
          )}
          {p.is_archived ? (
            <button
              onClick={() => setConfirm({ kind: 'restore', party: p })}
              title="Restore party"
              className="rounded-lg p-2 text-slate-500 transition hover:bg-emerald-50 hover:text-emerald-600"
            >
              <ArchiveRestore className="h-4 w-4" />
            </button>
          ) : (
            <button
              onClick={() => handleDeleteClick(p)}
              title="Delete party"
              className="rounded-lg p-2 text-slate-500 transition hover:bg-rose-50 hover:text-rose-600"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Parties"
        subtitle="Manage every replacement party. Each party keeps its own independent ledger."
        actions={
          <>
            <button onClick={exportPartyListExcel} className="btn-secondary btn-sm">
              <Download className="h-4 w-4" /> Excel
            </button>
            <button onClick={exportPartyListPdf} className="btn-secondary btn-sm">
              <Download className="h-4 w-4" /> PDF
            </button>
            <button onClick={openAdd} className="btn-accent btn-sm">
              <Plus className="h-4 w-4" /> Add Party
            </button>
          </>
        }
      />

      <div className="card mb-4 flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by party name, contact person, phone or address…"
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
        emptyTitle="No parties found"
        emptyDescription={search ? 'Try a different search term.' : 'Add your first party to begin the replacement ledger.'}
        emptyIcon={<Users className="h-7 w-7" />}
        emptyAction={
          !search && (
            <button onClick={openAdd} className="btn-accent btn-sm">
              <Plus className="h-4 w-4" /> Add Party
            </button>
          )
        }
      />

      {/* Add / Edit modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Party' : 'Add New Party'}
        size="lg"
        footer={
          <>
            <button type="button" onClick={() => setModalOpen(false)} className="btn-secondary btn-sm" disabled={saving}>
              Cancel
            </button>
            <button type="submit" form="party-form" className="btn-primary btn-sm" disabled={saving}>
              {saving && <Spinner className="h-4 w-4" />}
              {editing ? 'Save changes' : 'Add party'}
            </button>
          </>
        }
      >
        <form id="party-form" onSubmit={handleSave} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="label">Party name *</label>
            <input
              className="input"
              value={form.party_name}
              onChange={(e) => setForm({ ...form, party_name: e.target.value })}
              placeholder="e.g. Fariya International"
              autoFocus
            />
          </div>
          <div>
            <label className="label">Contact person</label>
            <input
              className="input"
              value={form.contact_person}
              onChange={(e) => setForm({ ...form, contact_person: e.target.value })}
              placeholder="Name"
            />
          </div>
          <div>
            <label className="label">Phone</label>
            <input
              className="input"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              placeholder="Mobile / WhatsApp"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="label">Address</label>
            <input
              className="input"
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              placeholder="Shop / factory address"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="label">Notes</label>
            <textarea
              className="input min-h-[84px] resize-y"
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="Any internal notes about this party…"
            />
          </div>
          <label className="flex items-center gap-2.5 sm:col-span-2">
            <input
              type="checkbox"
              checked={form.is_active}
              onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
              className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500"
            />
            <span className="text-sm text-slate-700">Party is active</span>
          </label>
          {formError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700 sm:col-span-2">
              {formError}
            </div>
          )}
        </form>
      </Modal>

      <ConfirmDialog
        open={!!confirm}
        onCancel={() => !confirmBusy && setConfirm(null)}
        onConfirm={runConfirmAction}
        busy={confirmBusy}
        tone={confirm?.kind === 'delete' || confirm?.kind === 'archive' ? 'danger' : 'primary'}
        title={
          confirm?.kind === 'delete'
            ? 'Delete party?'
            : confirm?.kind === 'archive'
              ? 'Archive party?'
              : confirm?.kind === 'restore'
                ? 'Restore party?'
                : confirm?.party.is_active
                  ? 'Deactivate party?'
                  : 'Activate party?'
        }
        confirmLabel={
          confirm?.kind === 'delete'
            ? 'Delete party'
            : confirm?.kind === 'archive'
              ? 'Archive party'
              : confirm?.kind === 'restore'
                ? 'Restore party'
                : confirm?.party.is_active
                  ? 'Deactivate'
                  : 'Activate'
        }
        description={
          confirm && (
            <>
              {confirm.kind === 'delete' && (
                <>
                  <p>
                    This will permanently delete <strong>{confirm.party.party_name}</strong>. This is only
                    possible because the party has no transaction history.
                  </p>
                </>
              )}
              {confirm.kind === 'archive' && (
                <>
                  <p>
                    <strong>{confirm.party.party_name}</strong> has transaction history and cannot be
                    permanently deleted.
                  </p>
                  <p className="mt-2">
                    Archiving hides the party from new entries while preserving its full ledger, product
                    summary and balances. You can restore it at any time.
                  </p>
                </>
              )}
              {confirm.kind === 'restore' && (
                <p>
                  Restore <strong>{confirm.party.party_name}</strong> to the active parties list?
                </p>
              )}
              {confirm.kind === 'toggle' && (
                <p>
                  {confirm.party.is_active ? 'Deactivate' : 'Activate'}{' '}
                  <strong>{confirm.party.party_name}</strong>? Deactivated parties remain in the ledger but
                  are excluded from new entries.
                </p>
              )}
            </>
          )
        }
      />
    </div>
  );
}
