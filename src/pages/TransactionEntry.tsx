import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Calendar,
  Check,
  ChevronDown,
  FileText,
  History,
  Plus,
  Printer,
  Save,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { supabase, getErrorMessage } from '../lib/supabase';
import type { AuditLogRow, Party, Product, TransactionRow } from '../lib/types';
import { cn, fmtDate, fmtDateTime, fmtQty, todayISO } from '../lib/format';
import { useToast } from '../context/ToastContext';
import { EmptyState, Modal, PageHeader, Spinner } from '../components/ui';
import { COMPANY_NAME, exportTablePdf } from '../lib/export';
import { useAuth } from '../context/AuthContext';

interface LineDraft {
  key: string;
  product_id: string;
  received_quantity: string;
  replacement_paid_quantity: string;
  reference_number: string;
  notes: string;
}

function newLine(): LineDraft {
  return {
    key: Math.random().toString(36).slice(2),
    product_id: '',
    received_quantity: '',
    replacement_paid_quantity: '',
    reference_number: '',
    notes: '',
  };
}

/* ------------------------- Searchable party select ------------------------ */
function PartySelect({
  parties,
  value,
  onChange,
  disabled,
}: {
  parties: Party[];
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const selected = parties.find((p) => p.id === value);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return parties;
    return parties.filter(
      (p) =>
        p.party_name.toLowerCase().includes(q) ||
        (p.phone ?? '').toLowerCase().includes(q) ||
        (p.contact_person ?? '').toLowerCase().includes(q),
    );
  }, [parties, query]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          setOpen((o) => !o);
          setQuery('');
        }}
        className={cn(
          'input flex items-center justify-between !py-2.5 text-left',
          !selected && 'text-slate-400',
          disabled && 'cursor-not-allowed opacity-60',
        )}
      >
        <span className="flex items-center gap-2 truncate">
          <Users className="h-4 w-4 shrink-0 text-slate-400" />
          {selected ? <span className="font-semibold text-navy-900">{selected.party_name}</span> : 'Search and select a party…'}
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
      </button>
      {open && !disabled && (
        <div className="absolute z-30 mt-1.5 w-full overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl animate-fade-in">
          <div className="border-b border-slate-100 p-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Type party name, phone or contact…"
                className="input-sm !pl-9"
              />
            </div>
          </div>
          <div className="max-h-60 overflow-y-auto p-1">
            {filtered.length === 0 ? (
              <p className="px-3 py-4 text-center text-xs text-slate-400">No matching parties.</p>
            ) : (
              filtered.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    onChange(p.id);
                    setOpen(false);
                  }}
                  className={cn(
                    'flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm transition hover:bg-sky-50',
                    p.id === value && 'bg-sky-50',
                  )}
                >
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-navy-900">{p.party_name}</span>
                    {(p.contact_person || p.phone) && (
                      <span className="block truncate text-xs text-slate-400">
                        {[p.contact_person, p.phone].filter(Boolean).join(' · ')}
                      </span>
                    )}
                  </span>
                  {p.id === value && <Check className="h-4 w-4 shrink-0 text-sky-600" />}
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ----------------------- Searchable product combobox ---------------------- */
function ProductCombobox({
  products,
  value,
  onChange,
  invalid,
}: {
  products: Product[];
  value: string;
  onChange: (id: string) => void;
  invalid?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const selected = products.find((p) => p.id === value);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return products;
    return products.filter((p) => p.product_name.toLowerCase().includes(q) || (p.category ?? '').toLowerCase().includes(q));
  }, [products, query]);

  return (
    <div ref={ref} className="relative min-w-[200px]">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          ref={inputRef}
          value={open ? query : selected?.product_name ?? ''}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!open) setOpen(true);
            if (selected) onChange('');
          }}
          onFocus={() => {
            setOpen(true);
            setQuery('');
          }}
          placeholder="Search product…"
          className={cn('input-sm !pl-9 pr-8', invalid && '!border-rose-400 !ring-4 !ring-rose-500/10')}
        />
        {value ? (
          <button
            type="button"
            onClick={() => {
              onChange('');
              inputRef.current?.focus();
            }}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            title="Clear"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : (
          <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        )}
      </div>
      {open && (
        <div className="absolute z-30 mt-1 w-full min-w-[240px] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl animate-fade-in">
          <div className="max-h-56 overflow-y-auto p-1">
            {filtered.length === 0 ? (
              <p className="px-3 py-3 text-center text-xs text-slate-400">No products match “{query}”.</p>
            ) : (
              filtered.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onChange(p.id);
                    setOpen(false);
                    setQuery('');
                  }}
                  className={cn(
                    'flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm transition hover:bg-sky-50',
                    p.id === value && 'bg-sky-50',
                  )}
                >
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-navy-900">{p.product_name}</span>
                    {p.category && <span className="block truncate text-[11px] text-slate-400">{p.category}</span>}
                  </span>
                  {p.id === value && <Check className="h-4 w-4 shrink-0 text-sky-600" />}
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function TransactionEntry() {
  const { id: editId } = useParams<{ id: string }>();
  const isEdit = !!editId;
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuth();
  const [searchParams] = useSearchParams();

  const [parties, setParties] = useState<Party[]>([]);
  const partiesRef = useRef<Party[]>([]);
  useEffect(() => {
    partiesRef.current = parties;
  }, [parties]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loadingRefs, setLoadingRefs] = useState(true);
  const [loadingTxn, setLoadingTxn] = useState(isEdit);

  const [partyId, setPartyId] = useState(searchParams.get('party') ?? '');
  const [txnDate, setTxnDate] = useState(todayISO());
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<LineDraft[]>([newLine()]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const [auditOpen, setAuditOpen] = useState(false);
  const [auditRows, setAuditRows] = useState<AuditLogRow[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [savedTxn, setSavedTxn] = useState<TransactionRow | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [pRes, prRes] = await Promise.all([
        supabase.from('parties').select('*').eq('is_archived', false).order('party_name'),
        supabase.from('products').select('*').eq('is_archived', false).order('product_name'),
      ]);
      if (cancelled) return;
      setParties((pRes.data ?? []) as Party[]);
      setProducts((prRes.data ?? []) as Product[]);
      setLoadingRefs(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /* Load existing transaction for edit */
  useEffect(() => {
    if (!isEdit || !editId) return;
    let cancelled = false;
    (async () => {
      setLoadingTxn(true);
      const { data, error } = await supabase
        .from('transactions')
        .select('*, transaction_items(*)')
        .eq('id', editId)
        .maybeSingle();
      if (cancelled) return;
      if (error || !data) {
        toast.error('Could not load transaction', error ? getErrorMessage(error) : 'Transaction not found.');
        setLoadingTxn(false);
        return;
      }
      const row = data as unknown as {
        id: string;
        party_id: string;
        transaction_date: string;
        reference_number: string | null;
        notes: string | null;
        transaction_items: {
          id: string;
          product_id: string;
          received_quantity: number;
          replacement_paid_quantity: number;
          reference_number: string | null;
          notes: string | null;
        }[];
      };
      setPartyId(row.party_id);
      // If the party of this historical transaction is archived, still show it in the selector
      setParties((prev) => {
        if (prev.some((p) => p.id === row.party_id)) return prev;
        return prev;
      });
      if (!partiesRef.current.some((p) => p.id === row.party_id)) {
        const { data: pData } = await supabase.from('parties').select('*').eq('id', row.party_id).maybeSingle();
        if (pData) setParties((prev) => (prev.some((p) => p.id === pData.id) ? prev : [...prev, pData as Party]));
      }
      setTxnDate(row.transaction_date);
      setReference(row.reference_number ?? '');
      setNotes(row.notes ?? '');
      const mapped: LineDraft[] = (row.transaction_items ?? []).map((it) => ({
        key: it.id,
        product_id: it.product_id,
        received_quantity: Number(it.received_quantity) ? String(Number(it.received_quantity)) : '',
        replacement_paid_quantity: Number(it.replacement_paid_quantity) ? String(Number(it.replacement_paid_quantity)) : '',
        reference_number: it.reference_number ?? '',
        notes: it.notes ?? '',
      }));
      setLines(mapped.length ? mapped : [newLine()]);
      setLoadingTxn(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [isEdit, editId, toast]);

  /* ------------------------------ line ops -------------------------------- */
  const updateLine = (key: string, patch: Partial<LineDraft>) => {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
    setErrors((prev) => {
      const next = { ...prev };
      Object.keys(next).forEach((k) => {
        if (k.startsWith(key)) delete next[k];
      });
      return next;
    });
  };

  const addLine = () => setLines((prev) => [...prev, newLine()]);
  const removeLine = (key: string) => {
    setLines((prev) => (prev.length <= 1 ? prev : prev.filter((l) => l.key !== key)));
  };

  const totals = useMemo(() => {
    let recv = 0;
    let paid = 0;
    lines.forEach((l) => {
      recv += Number(l.received_quantity) || 0;
      paid += Number(l.replacement_paid_quantity) || 0;
    });
    return { recv, paid };
  }, [lines]);

  /* ------------------------------ validation ------------------------------ */
  const validate = (): boolean => {
    const errs: Record<string, string> = {};
    if (!partyId) errs.party = 'Party is required. A transaction can never be saved without a party.';
    if (!txnDate) errs.date = 'Transaction date is required.';

    const seenProducts = new Map<string, number>();
    lines.forEach((l, idx) => {
      const recvRaw = l.received_quantity.trim();
      const paidRaw = l.replacement_paid_quantity.trim();
      const recv = recvRaw === '' ? 0 : Number(recvRaw);
      const paid = paidRaw === '' ? 0 : Number(paidRaw);

      if (!l.product_id) errs[`${l.key}.product`] = 'Select a product.';
      else {
        const prevIdx = seenProducts.get(l.product_id);
        if (prevIdx !== undefined) {
          errs[`${l.key}.product`] = `Duplicate product — already on line ${prevIdx + 1}. Combine the quantities instead.`;
        } else {
          seenProducts.set(l.product_id, idx);
        }
      }
      if (recvRaw !== '' && (Number.isNaN(recv) || recv < 0)) errs[`${l.key}.recv`] = 'Must be zero or positive.';
      if (paidRaw !== '' && (Number.isNaN(paid) || paid < 0)) errs[`${l.key}.paid`] = 'Must be zero or positive.';
      if (!errs[`${l.key}.recv`] && !errs[`${l.key}.paid`] && recv === 0 && paid === 0) {
        errs[`${l.key}.qty`] = 'Enter a battery received or replacement paid quantity (not both zero).';
      }
    });

    if (lines.length === 0) errs.lines = 'At least one product line is required.';
    setErrors(errs);
    if (Object.keys(errs).length > 0) {
      const first = Object.values(errs)[0];
      toast.error('Please fix the highlighted fields', first);
      return false;
    }
    return true;
  };

  /* -------------------------------- save ---------------------------------- */
  const handleSave = async () => {
    if (!validate()) return;
    setSaving(true);
    try {
      const payloadItems = lines.map((l) => ({
        product_id: l.product_id,
        received_quantity: l.received_quantity.trim() === '' ? 0 : Number(l.received_quantity),
        replacement_paid_quantity: l.replacement_paid_quantity.trim() === '' ? 0 : Number(l.replacement_paid_quantity),
        reference_number: l.reference_number.trim() || null,
        notes: l.notes.trim() || null,
      }));

      const { data, error } = await supabase.rpc('save_transaction', {
        p_transaction_id: isEdit ? editId : null,
        p_party_id: partyId,
        p_transaction_date: txnDate,
        p_reference_number: reference.trim() || null,
        p_notes: notes.trim() || null,
        p_items: payloadItems,
        p_import_key: null,
      });
      if (error) {
        toast.error(isEdit ? 'Could not update transaction' : 'Could not save transaction', getErrorMessage(error));
        return;
      }
      const txnId = data as string;
      toast.success(
        isEdit ? 'Transaction updated' : 'Replacement entry saved',
        'Header and all product lines were saved atomically. Running balances recalculated automatically.',
      );

      if (searchParams.get('print')) {
        // Print receipt after save in edit mode
        await loadReceipt(txnId);
      } else if (searchParams.get('then') === 'new') {
        setLines([newLine()]);
        setReference('');
        setNotes('');
        setErrors({});
        setTxnDate(todayISO());
      } else if (searchParams.get('stay') !== '1') {
        navigate(`/parties/${partyId}`);
      } else {
        await loadReceipt(txnId);
      }
    } finally {
      setSaving(false);
    }
  };

  const loadReceipt = async (txnId: string) => {
    const { data, error } = await supabase
      .from('transactions')
      .select('*, transaction_items(*, products(product_name))')
      .eq('id', txnId)
      .maybeSingle();
    if (error || !data) return;
    const row = data as unknown as {
      id: string;
      party_id: string;
      transaction_date: string;
      reference_number: string | null;
      notes: string | null;
      source: string;
      created_at: string;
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
    const receipt: TransactionRow = {
      id: row.id,
      party_id: row.party_id,
      party_name: parties.find((p) => p.id === row.party_id)?.party_name ?? '',
      transaction_date: row.transaction_date,
      reference_number: row.reference_number,
      notes: row.notes,
      source: row.source as 'manual' | 'excel_import',
      created_by: null,
      created_at: row.created_at,
      updated_at: row.created_at,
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
    };
    setSavedTxn(receipt);
  };

  const printReceipt = () => {
    if (!savedTxn) {
      toast.info('Save the transaction first', 'The receipt is generated from the saved transaction.');
      return;
    }
    exportTablePdf({
      meta: {
        title: `Replacement Receipt — ${savedTxn.party_name}`,
        subtitle: `Transaction Date: ${fmtDate(savedTxn.transaction_date)}${savedTxn.reference_number ? `  •  Reference: ${savedTxn.reference_number}` : ''}`,
        fileName: `receipt-${savedTxn.party_name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${savedTxn.transaction_date}.pdf`,
        orientation: 'portrait',
        meta: [
          { label: 'Party', value: savedTxn.party_name },
          { label: 'Date', value: fmtDate(savedTxn.transaction_date) },
          { label: 'Reference', value: savedTxn.reference_number || '—' },
        ],
      },
      columns: [
        { header: 'SL', render: (r) => String(savedTxn.items.indexOf(r as never) + 1) },
        { header: 'Product', dataKey: 'product' },
        { header: 'Battery Received', dataKey: 'recv' },
        { header: 'Replacement Paid', dataKey: 'paid' },
        { header: 'Reference / CN', dataKey: 'ref' },
        { header: 'Notes', dataKey: 'notes' },
      ],
      rows: savedTxn.items.map((it) => ({
        product: it.product_name,
        recv: fmtQty(it.received_quantity),
        paid: fmtQty(it.replacement_paid_quantity),
        ref: it.reference_number || '—',
        notes: it.notes || '—',
      })),
      summary: [
        { label: 'Total Battery Received', value: fmtQty(savedTxn.items.reduce((a, i) => a + i.received_quantity, 0)) },
        { label: 'Total Replacement Paid', value: fmtQty(savedTxn.items.reduce((a, i) => a + i.replacement_paid_quantity, 0)) },
      ],
      footNote: 'Battery Received increases the party balance; Replacement Paid decreases it — calculated independently per product.',
    });
  };

  const openAudit = async () => {
    if (!editId) return;
    setAuditOpen(true);
    setAuditLoading(true);
    const { data, error } = await supabase.rpc('get_transaction_audit', { p_transaction_id: editId, p_limit: 100 });
    if (!error && data) setAuditRows(data as AuditLogRow[]);
    setAuditLoading(false);
  };

  const selectedParty = parties.find((p) => p.id === partyId);

  if (loadingTxn || loadingRefs) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <Spinner className="h-7 w-7 text-navy-700" />
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title={isEdit ? 'Edit Replacement Entry' : 'New Replacement Entry'}
        subtitle="Battery Received (Dabit) increases the party balance. Replacement Paid decreases it — independently for each product."
        actions={
          <>
            <button onClick={() => navigate(-1)} className="btn-secondary btn-sm">
              <ArrowLeft className="h-4 w-4" /> Back
            </button>
            {isEdit && (
              <button onClick={openAudit} className="btn-secondary btn-sm">
                <History className="h-4 w-4" /> Audit trail
              </button>
            )}
            {savedTxn && (
              <button onClick={printReceipt} className="btn-secondary btn-sm">
                <Printer className="h-4 w-4" /> Print receipt
              </button>
            )}
            <button onClick={handleSave} disabled={saving} className="btn-accent btn-sm">
              {saving ? <Spinner className="h-4 w-4" /> : <Save className="h-4 w-4" />}
              {isEdit ? 'Save changes' : 'Save transaction'}
            </button>
          </>
        }
      />

      {/* Header fields */}
      <div className="card-pad mb-4">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
          <div className="md:col-span-2">
            <label className="label">Party Name *</label>
            <PartySelect parties={parties} value={partyId} onChange={(id) => { setPartyId(id); setErrors((e) => { const n = { ...e }; delete n.party; return n; }); }} />
            {errors.party && <p className="mt-1.5 text-xs font-medium text-rose-600">{errors.party}</p>}
            {selectedParty && (
              <p className="mt-1.5 text-xs text-slate-500">
                {[selectedParty.contact_person, selectedParty.phone].filter(Boolean).join(' · ') || 'No contact details'}
              </p>
            )}
          </div>
          <div>
            <label className="label">Transaction Date *</label>
            <div className="relative">
              <Calendar className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input type="date" value={txnDate} onChange={(e) => setTxnDate(e.target.value)} className="input !pl-10" />
            </div>
            {errors.date && <p className="mt-1.5 text-xs font-medium text-rose-600">{errors.date}</p>}
          </div>
          <div>
            <label className="label">Transaction Reference</label>
            <input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="e.g. CN / Memo no." className="input" />
          </div>
          <div className="md:col-span-4">
            <label className="label">Notes</label>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional notes for this whole transaction…" className="input" />
          </div>
        </div>
      </div>

      {/* Product lines */}
      <div className="card-pad">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-navy-900">Product Lines</h2>
            <p className="text-xs text-slate-500">Add one row per product. Each product balance is tracked separately.</p>
          </div>
          <button onClick={addLine} className="btn-secondary btn-sm">
            <Plus className="h-4 w-4" /> Add product row
          </button>
        </div>

        <div className="space-y-3">
          {lines.map((line, idx) => {
            const selProduct = products.find((p) => p.id === line.product_id);
            const lineErr = errors[`${line.key}.product`] || errors[`${line.key}.recv`] || errors[`${line.key}.paid`] || errors[`${line.key}.qty`];
            const rowTotal = (Number(line.received_quantity) || 0) - (Number(line.replacement_paid_quantity) || 0);
            return (
              <div
                key={line.key}
                className={cn(
                  'rounded-2xl border bg-slate-50/60 p-3.5 transition sm:p-4',
                  lineErr ? 'border-rose-300 bg-rose-50/40' : 'border-slate-200',
                )}
              >
                <div className="mb-3 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-navy-900 text-[11px] font-bold text-white">
                      {idx + 1}
                    </span>
                    <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Product line</span>
                    {selProduct && (
                      <span
                        className={cn(
                          'chip',
                          rowTotal > 0
                            ? 'bg-emerald-50 text-emerald-700'
                            : rowTotal < 0
                              ? 'bg-pink-50 text-pink-700'
                              : 'bg-slate-100 text-slate-500',
                        )}
                      >
                        {rowTotal > 0 ? '+' : ''}
                        {fmtQty(rowTotal)} net
                      </span>
                    )}
                  </div>
                  {lines.length > 1 && (
                    <button onClick={() => removeLine(line.key)} className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600" title="Remove row">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12">
                  <div className="lg:col-span-4">
                    <label className="label">Product *</label>
                    <ProductCombobox products={products} value={line.product_id} onChange={(id) => updateLine(line.key, { product_id: id })} invalid={!!errors[`${line.key}.product`]} />
                  </div>
                  <div className="lg:col-span-2">
                    <label className="label text-emerald-700">Battery Received</label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      inputMode="decimal"
                      value={line.received_quantity}
                      onChange={(e) => updateLine(line.key, { received_quantity: e.target.value })}
                      placeholder="0"
                      className={cn('input-sm text-right tabular-nums', errors[`${line.key}.recv`] && '!border-rose-400')}
                    />
                  </div>
                  <div className="lg:col-span-2">
                    <label className="label text-pink-700">Replacement Paid</label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      inputMode="decimal"
                      value={line.replacement_paid_quantity}
                      onChange={(e) => updateLine(line.key, { replacement_paid_quantity: e.target.value })}
                      placeholder="0"
                      className={cn('input-sm text-right tabular-nums', errors[`${line.key}.paid`] && '!border-rose-400')}
                    />
                  </div>
                  <div className="lg:col-span-2">
                    <label className="label">Reference / CN</label>
                    <input value={line.reference_number} onChange={(e) => updateLine(line.key, { reference_number: e.target.value })} placeholder="CN no." className="input-sm" />
                  </div>
                  <div className="lg:col-span-2">
                    <label className="label">Notes</label>
                    <input value={line.notes} onChange={(e) => updateLine(line.key, { notes: e.target.value })} placeholder="Optional" className="input-sm" />
                  </div>
                </div>
                {lineErr && <p className="mt-2 text-xs font-medium text-rose-600">{lineErr}</p>}
              </div>
            );
          })}
        </div>

        <div className="mt-4 flex flex-col items-stretch justify-between gap-3 rounded-2xl bg-navy-900 px-4 py-3.5 text-white sm:flex-row sm:items-center">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wider text-sky-300/80">Total Battery Received</p>
              <p className="text-lg font-bold tabular-nums text-emerald-300">+{fmtQty(totals.recv)}</p>
            </div>
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wider text-sky-300/80">Total Replacement Paid</p>
              <p className="text-lg font-bold tabular-nums text-pink-300">−{fmtQty(totals.paid)}</p>
            </div>
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wider text-sky-300/80">Net Effect on Party Balance</p>
              <p className="text-lg font-bold tabular-nums">{fmtQty(totals.recv - totals.paid)}</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={handleSave}
              disabled={saving}
              className="btn !bg-sky-500 !text-white hover:!bg-sky-400"
            >
              {saving ? <Spinner className="h-4 w-4" /> : <Save className="h-4 w-4" />}
              {isEdit ? 'Save changes' : 'Save transaction'}
            </button>
          </div>
        </div>

        {lines.length === 0 && (
          <EmptyState title="No product lines" description="At least one product line is required." action={<button onClick={addLine} className="btn-secondary btn-sm"><Plus className="h-4 w-4" /> Add row</button>} />
        )}
      </div>

      {/* Audit modal */}
      <Modal open={auditOpen} onClose={() => setAuditOpen(false)} title="Transaction Audit Trail" size="lg">
        {auditLoading ? (
          <div className="flex justify-center py-10">
            <Spinner />
          </div>
        ) : auditRows.length === 0 ? (
          <EmptyState icon={<History className="h-7 w-7" />} title="No audit entries" description="Changes to this transaction will appear here." />
        ) : (
          <div className="space-y-2">
            {auditRows.map((a) => (
              <div key={a.id} className="rounded-xl border border-slate-200 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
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
                  <span className="text-xs tabular-nums text-slate-500">{fmtDateTime(a.created_at)}</span>
                </div>
                {a.action === 'update' && a.old_data && a.new_data && (
                  <div className="mt-2 grid gap-2 text-[11px] sm:grid-cols-2">
                    <div className="rounded-lg bg-slate-50 p-2">
                      <p className="font-bold uppercase text-slate-400">Before</p>
                      <pre className="mt-1 overflow-x-auto whitespace-pre-wrap break-all text-slate-600">
                        {JSON.stringify(
                          a.entity_type === 'transactions'
                            ? {
                                date: a.old_data.transaction_date,
                                reference: a.old_data.reference_number,
                                notes: a.old_data.notes,
                              }
                            : {
                                received: a.old_data.received_quantity,
                                paid: a.old_data.replacement_paid_quantity,
                                reference: a.old_data.reference_number,
                                notes: a.old_data.notes,
                              },
                          null,
                          1,
                        )}
                      </pre>
                    </div>
                    <div className="rounded-lg bg-sky-50 p-2">
                      <p className="font-bold uppercase text-sky-500">After</p>
                      <pre className="mt-1 overflow-x-auto whitespace-pre-wrap break-all text-slate-700">
                        {JSON.stringify(
                          a.entity_type === 'transactions'
                            ? {
                                date: a.new_data.transaction_date,
                                reference: a.new_data.reference_number,
                                notes: a.new_data.notes,
                              }
                            : {
                                received: a.new_data.received_quantity,
                                paid: a.new_data.replacement_paid_quantity,
                                reference: a.new_data.reference_number,
                                notes: a.new_data.notes,
                              },
                          null,
                          1,
                        )}
                      </pre>
                    </div>
                  </div>
                )}
                {a.action === 'create' && a.new_data && a.entity_type === 'transactions' && (
                  <p className="mt-2 text-xs text-slate-500">
                    Created for date {fmtDate(String(a.new_data.transaction_date ?? ''))} · Reference {String(a.new_data.reference_number ?? '—')}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </Modal>

      {/* Receipt preview */}
      {savedTxn && (
        <div className="mt-4 card-pad">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-sm font-bold text-navy-900">
              <FileText className="h-4 w-4 text-sky-600" /> Receipt Preview
            </h3>
            <div className="flex gap-2">
              <button onClick={printReceipt} className="btn-secondary btn-sm">
                <Printer className="h-4 w-4" /> Download PDF
              </button>
              <button onClick={() => setSavedTxn(null)} className="btn-ghost btn-sm">
                <X className="h-4 w-4" /> Close
              </button>
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="border-b border-slate-200 pb-3">
              <p className="text-sm font-extrabold uppercase tracking-wider text-navy-900">{COMPANY_NAME}</p>
              <p className="text-xs text-slate-500">Replacement Receipt</p>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
              <div>
                <p className="text-[11px] uppercase text-slate-400">Party</p>
                <p className="font-semibold text-navy-900">{savedTxn.party_name}</p>
              </div>
              <div>
                <p className="text-[11px] uppercase text-slate-400">Date</p>
                <p className="font-semibold text-navy-900">{fmtDate(savedTxn.transaction_date)}</p>
              </div>
              <div>
                <p className="text-[11px] uppercase text-slate-400">Reference</p>
                <p className="font-semibold text-navy-900">{savedTxn.reference_number || '—'}</p>
              </div>
              <div>
                <p className="text-[11px] uppercase text-slate-400">Source</p>
                <p className="font-semibold text-navy-900">{savedTxn.source === 'excel_import' ? 'Excel Import' : 'Manual'}</p>
              </div>
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-slate-200 text-left text-[11px] uppercase text-slate-500">
                  <tr>
                    <th className="py-2 pr-3">Product</th>
                    <th className="py-2 pr-3 text-right">Received</th>
                    <th className="py-2 pr-3 text-right">Replacement Paid</th>
                    <th className="py-2 pr-3">Reference / CN</th>
                    <th className="py-2">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {savedTxn.items.map((it) => (
                    <tr key={it.id}>
                      <td className="py-2 pr-3 font-semibold text-navy-900">{it.product_name}</td>
                      <td className="py-2 pr-3 text-right tabular-nums text-emerald-600">{fmtQty(it.received_quantity)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums text-pink-600">{fmtQty(it.replacement_paid_quantity)}</td>
                      <td className="py-2 pr-3 text-slate-600">{it.reference_number || '—'}</td>
                      <td className="py-2 text-slate-600">{it.notes || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-3 flex justify-end gap-6 border-t border-slate-200 pt-3 text-sm">
              <span>
                Total Received: <strong className="text-emerald-700">{fmtQty(savedTxn.items.reduce((a, i) => a + i.received_quantity, 0))}</strong>
              </span>
              <span>
                Total Paid: <strong className="text-pink-700">{fmtQty(savedTxn.items.reduce((a, i) => a + i.replacement_paid_quantity, 0))}</strong>
              </span>
            </div>
            {savedTxn.notes && <p className="mt-3 text-xs text-slate-500">Notes: {savedTxn.notes}</p>}
            <p className="mt-4 text-[10px] text-slate-400">
              Entered by {user?.email ?? 'operator'} · {fmtDateTime(savedTxn.created_at)}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
