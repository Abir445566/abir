import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  FileUp,
  History,
  Info,
  RefreshCw,
  Upload,
  XCircle,
} from 'lucide-react';
import { supabase, getErrorMessage } from '../lib/supabase';
import type { ImportBatch, Party, Product } from '../lib/types';
import { cn, fmtDate, fmtDateTime, fmtQty } from '../lib/format';
import { useToast } from '../context/ToastContext';
import { ConfirmDialog, EmptyState, PageHeader, Spinner } from '../components/ui';
import { parseWorkbook, partyImportKey, lineSummaryText, type ParsedSheet, type ParsedWorkbook } from '../lib/excelImport';
import { exportExcel } from '../lib/export';
import { useAuth } from '../context/AuthContext';

interface SheetPlan {
  sheetName: string;
  selected: boolean;
  partyName: string;
  partyId: string | null; // existing party match
  createParty: boolean;
}

interface ImportResultRow {
  sheetName: string;
  partyName: string;
  status: 'imported' | 'skipped-existing' | 'error';
  transactions: number;
  alreadyImported: number;
  openingBalances: number;
  productsCreated: number;
  message: string;
}

export default function ExcelImport() {
  const toast = useToast();
  const { user } = useAuth();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [parties, setParties] = useState<Party[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [batches, setBatches] = useState<ImportBatch[]>([]);

  const [parsing, setParsing] = useState(false);
  const [parsed, setParsed] = useState<ParsedWorkbook | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [fileObject, setFileObject] = useState<File | null>(null);

  const [plans, setPlans] = useState<Record<string, SheetPlan>>({});
  const [expanded, setExpanded] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState('');
  const [results, setResults] = useState<ImportResultRow[] | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const loadRefs = useCallback(async () => {
    const [pRes, prRes, bRes] = await Promise.all([
      supabase.from('parties').select('*').order('party_name'),
      supabase.from('products').select('*').order('product_name'),
      supabase.from('import_batches').select('*').order('created_at', { ascending: false }).limit(10),
    ]);
    if (pRes.data) setParties(pRes.data as Party[]);
    if (prRes.data) setProducts(prRes.data as Product[]);
    if (bRes.data) setBatches(bRes.data as ImportBatch[]);
  }, []);

  useEffect(() => {
    loadRefs();
  }, [loadRefs]);

  const handleFile = async (file: File) => {
    setParseError(null);
    setResults(null);
    setParsed(null);
    setFileObject(null);
    if (!/\.(xlsx|xls|csv)$/i.test(file.name)) {
      setParseError('Unsupported file type. Upload an .xlsx, .xls or .csv workbook.');
      return;
    }
    setParsing(true);
    try {
      const wb = await parseWorkbook(file);
      const ledgerSheets = wb.sheets.filter((s) => s.kind === 'ledger');
      if (ledgerSheets.length === 0) {
        setParseError(
          'No party ledger sheets were detected in this workbook. Ledger sheets need a header row with Date and Received / Replacement Paid columns.',
        );
        setParsing(false);
        return;
      }
      setParsed(wb);
      setFileObject(file);

      // Build initial plans: auto-match existing parties by normalized name
      const planMap: Record<string, SheetPlan> = {};
      for (const s of ledgerSheets) {
        const normName = s.partyName.trim().toLowerCase();
        const existing = parties.find((p) => p.party_name.trim().toLowerCase() === normName);
        planMap[s.sheetName] = {
          sheetName: s.sheetName,
          selected: s.lines.length > 0 || s.openings.length > 0,
          partyName: existing ? existing.party_name : s.partyName,
          partyId: existing ? existing.id : null,
          createParty: !existing,
        };
      }
      setPlans(planMap);
    } catch (err) {
      setParseError(`Could not read the workbook: ${getErrorMessage(err)}`);
    } finally {
      setParsing(false);
    }
  };

  const onFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) handleFile(f);
    e.target.value = '';
  };

  const ledgers = useMemo(() => parsed?.sheets.filter((s) => s.kind === 'ledger') ?? [], [parsed]);

  const totalsPreview = useMemo(() => {
    let received = 0;
    let paid = 0;
    let opening = 0;
    let transactions = 0;
    let openings = 0;
    let flagged = 0;
    ledgers.forEach((s) => {
      if (!plans[s.sheetName]?.selected) return;
      received += s.totals.received;
      paid += s.totals.paid;
      opening += s.totals.opening;
      transactions += s.lines.length;
      openings += s.openings.length;
      flagged += s.issues.filter((i) => /flag|manual|negative|invalid/i.test(i.message)).length;
    });
    return { received, paid, opening, transactions, openings, flagged };
  }, [ledgers, plans]);

  const needsProductNames = useMemo(() => {
    const names = new Set<string>();
    ledgers.forEach((s) => {
      if (!plans[s.sheetName]?.selected) return;
      s.lines.forEach((l) => names.add(l.product));
      s.openings.forEach((o) => names.add(o.product));
    });
    return Array.from(names);
  }, [ledgers, plans]);

  const productsToCreate = useMemo(() => {
    const existing = new Set(products.filter((p) => !p.is_archived).map((p) => p.product_name.trim().toLowerCase()));
    return needsProductNames.filter((n) => !existing.has(n.trim().toLowerCase()));
  }, [needsProductNames, products]);

  const reconciliationSummary = useMemo(() => {
    let ok = 0;
    let warn = 0;
    let unknown = 0;
    ledgers.forEach((s) => {
      if (!plans[s.sheetName]?.selected) return;
      if (s.reconcile.ok === true) ok++;
      else if (s.reconcile.ok === false) warn++;
      else unknown++;
    });
    return { ok, warn, unknown };
  }, [ledgers, plans]);

  const selectedCount = ledgers.filter((s) => plans[s.sheetName]?.selected).length;

  /* ------------------------------ importer -------------------------------- */
  const runImport = async () => {
    if (!parsed || !fileObject) return;
    setConfirmOpen(false);
    setImporting(true);
    setResults(null);
    const out: ImportResultRow[] = [];

    try {
      // 1. Ensure all products exist (dedupe by lowercased name)
      setImportProgress('Preparing products…');
      const productIdByName = new Map<string, string>();
      products.filter((p) => !p.is_archived).forEach((p) => productIdByName.set(p.product_name.trim().toLowerCase(), p.id));

      const missing = needsProductNames.filter((n) => !productIdByName.has(n.trim().toLowerCase()));
      for (const name of missing) {
        const { data, error } = await supabase
          .from('products')
          .insert({ product_name: name.trim(), is_active: true, description: `Created from Excel import (${parsed.fileName})` })
          .select('id, product_name')
          .single();
        if (error) {
          // Could have been created concurrently — try to re-fetch
          const { data: again } = await supabase
            .from('products')
            .select('id, product_name')
            .ilike('product_name', name.trim())
            .maybeSingle();
          if (again) productIdByName.set(name.trim().toLowerCase(), again.id);
          else throw new Error(`Could not create product "${name}": ${getErrorMessage(error)}`);
        } else if (data) {
          productIdByName.set(data.product_name.trim().toLowerCase(), data.id);
        }
      }

      // 2. Import each selected sheet
      let sheetIdx = 0;
      for (const sheet of ledgers) {
        const plan = plans[sheet.sheetName];
        if (!plan?.selected) continue;
        sheetIdx++;
        setImportProgress(`Importing ${sheetIdx}/${selectedCount}: ${sheet.partyName}…`);

        try {
          // Resolve / create party
          let partyId = plan.partyId;
          const targetName = (plan.partyName || sheet.partyName).trim();

          if (partyId) {
            // verify still exists
            const { data: exists } = await supabase.from('parties').select('id').eq('id', partyId).maybeSingle();
            if (!exists) partyId = null;
          }
          if (!partyId) {
            const { data: byName } = await supabase
              .from('parties')
              .select('id')
              .ilike('party_name', targetName)
              .eq('is_archived', false)
              .maybeSingle();
            if (byName) {
              partyId = byName.id;
            } else {
              const { data: created, error: pErr } = await supabase
                .from('parties')
                .insert({
                  party_name: targetName,
                  notes: `Imported from Excel workbook "${parsed.fileName}" — sheet "${sheet.sheetName}".`,
                  is_active: true,
                })
                .select('id')
                .single();
              if (pErr || !created) throw new Error(`Could not create party "${targetName}": ${getErrorMessage(pErr)}`);
              partyId = created.id;
            }
          }

          // Opening balances (upsert; only when not already present)
          let openingsCreated = 0;
          // Group openings by product (sum if multiple rows reference same product)
          const openByProduct = new Map<string, { qty: number; date: string | null; notes: string }>();
          for (const o of sheet.openings) {
            const key = o.product.trim().toLowerCase();
            const prev = openByProduct.get(key);
            if (prev) {
              prev.qty += o.quantity;
              if (!prev.date && o.date) prev.date = o.date;
            } else {
              openByProduct.set(key, { qty: o.quantity, date: o.date, notes: o.notes });
            }
          }
          for (const [key, o] of openByProduct) {
            const productId = productIdByName.get(key);
            if (!productId) continue;

            const { data: existingOb } = await supabase
              .from('opening_balances')
              .select('id')
              .eq('party_id', partyId)
              .eq('product_id', productId)
              .maybeSingle();

            if (existingOb) {
              // Never duplicate opening balances — leave existing untouched
              continue;
            }
            const { error: obErr } = await supabase.rpc('upsert_opening_balance', {
              p_party_id: partyId,
              p_product_id: productId,
              p_opening_date: o.date ?? sheet.lines[0]?.date ?? new Date().toISOString().slice(0, 10),
              p_opening_quantity: o.qty,
              p_notes: o.notes,
            });
            if (obErr) throw new Error(`Opening balance failed: ${getErrorMessage(obErr)}`);
            openingsCreated++;
          }

          // Transactions — one transaction per Excel line, idempotent by import_key.
          // Snapshot existing keys first so the report shows newly imported vs already-present accurately.
          const keys = sheet.lines.map((l) => partyImportKey(parsed.fileHash, sheet.sheetName, l.rowNumber));
          const preExisting = new Set<string>();
          for (let i = 0; i < keys.length; i += 200) {
            const chunk = keys.slice(i, i + 200);
            const { data: existingTx } = await supabase
              .from('transactions')
              .select('import_key')
              .in('import_key', chunk);
            (existingTx ?? []).forEach((t) => {
              if (t.import_key) preExisting.add(t.import_key);
            });
          }

          let imported = 0;
          let already = 0;
          for (const line of sheet.lines) {
            const productId = productIdByName.get(line.product.trim().toLowerCase());
            if (!productId) throw new Error(`Unknown product "${line.product}" on row ${line.rowNumber}`);
            const key = partyImportKey(parsed.fileHash, sheet.sheetName, line.rowNumber);
            if (preExisting.has(key)) {
              already++;
              continue;
            }

            const { error: txErr } = await supabase.rpc('save_transaction', {
              p_transaction_id: null,
              p_party_id: partyId,
              p_transaction_date: line.date,
              p_reference_number: line.reference || null,
              p_notes: line.notes || null,
              p_items: [
                {
                  product_id: productId,
                  received_quantity: line.received,
                  replacement_paid_quantity: line.paid,
                  reference_number: line.reference || null,
                  notes: line.notes || null,
                },
              ],
              p_import_key: key,
            });
            if (txErr) throw new Error(`Row ${line.rowNumber} failed: ${getErrorMessage(txErr)}`);
            imported++;
          }

          out.push({
            sheetName: sheet.sheetName,
            partyName: targetName,
            status: imported === 0 && already > 0 ? 'skipped-existing' : 'imported',
            transactions: imported,
            alreadyImported: already,
            openingBalances: openingsCreated,
            productsCreated: 0,
            message:
              imported === 0 && already > 0
                ? `All ${already} row(s) were already imported earlier — nothing duplicated.`
                : `${imported} transaction row(s) imported${already ? `, ${already} already existed` : ''}; ${openingsCreated} opening balance(s) recorded.`,
          });
        } catch (sheetErr) {
          out.push({
            sheetName: sheet.sheetName,
            partyName: plan.partyName || sheet.partyName,
            status: 'error',
            transactions: 0,
            alreadyImported: 0,
            openingBalances: 0,
            productsCreated: 0,
            message: getErrorMessage(sheetErr),
          });
        }
      }

      // 3. Record import batch + archive the file in Storage (best-effort)
      setImportProgress('Recording import batch…');
      let archivedPath: string | null = null;
      try {
        const path = `imports/${new Date().toISOString().slice(0, 10)}/${parsed.fileHash}-${fileObject.name}`;
        const { error: upErr } = await supabase.storage.from('import-archives').upload(path, fileObject, { upsert: true });
        if (!upErr) archivedPath = path;
      } catch {
        // storage is optional for the import to succeed
      }

      await supabase.from('import_batches').insert({
        file_name: parsed.fileName,
        file_path: archivedPath,
        sheet_name: ledgers.filter((s) => plans[s.sheetName]?.selected).map((s) => s.sheetName).join(', '),
        summary: {
          file_hash: parsed.fileHash,
          sheets_imported: out.length,
          transactions: out.reduce((a, r) => a + r.transactions, 0),
          already_imported: out.reduce((a, r) => a + r.alreadyImported, 0),
          opening_balances: out.reduce((a, r) => a + r.openingBalances, 0),
          errors: out.filter((r) => r.status === 'error').length,
          results: out,
        },
      });

      setResults(out);
      const errors = out.filter((r) => r.status === 'error').length;
      if (errors > 0) {
        toast.error('Import completed with errors', `${errors} sheet(s) failed — review the import report.`);
      } else {
        toast.success(
          'Excel import complete',
          `${out.reduce((a, r) => a + r.transactions, 0)} transaction row(s) imported safely. Re-importing the same file never duplicates data.`,
        );
      }
      await loadRefs();
    } catch (err) {
      toast.error('Import failed', getErrorMessage(err));
    } finally {
      setImporting(false);
      setImportProgress('');
    }
  };

  const downloadErrorReport = () => {
    if (!parsed) return;
    const rows: (string | number)[][] = [
      ['AL MADANI ENTERPRISE — Excel Import Report'],
      [`File: ${parsed.fileName}`],
      [`Generated: ${new Date().toLocaleString('en-GB')}`],
      [],
      ['SHEET RESULTS'],
      ['Sheet', 'Party', 'Status', 'Imported', 'Already Existed', 'Opening Balances', 'Message'],
      ...(results ?? []).map((r) => [r.sheetName, r.partyName, r.status, r.transactions, r.alreadyImported, r.openingBalances, r.message]),
      [],
      ['SHEET RECONCILIATION'],
      ['Sheet', 'Rows', 'Opening', 'Received', 'Paid', 'Computed Closing', 'Excel Closing', 'Reconciliation', 'Issue Count'],
      ...ledgers.map((s) => [
        s.sheetName,
        s.lines.length,
        s.totals.opening,
        s.totals.received,
        s.totals.paid,
        s.totals.computedClosing,
        s.totals.excelClosingTotal ?? 'N/A',
        s.reconcile.message,
        s.issues.length,
      ]),
      [],
      ['FLAGGED ITEMS (for manual review)'],
      ['Sheet', 'Excel Row', 'Issue', 'Raw Row'],
      ...ledgers.flatMap((s) =>
        s.issues.map((i) => [s.sheetName, i.rowNumber || '', i.message, i.raw ?? '']),
      ),
    ];
    exportExcel(`import-report-${parsed.fileHash}.xlsx`, [{ name: 'Import Report', rows }]);
  };

  const reset = () => {
    setParsed(null);
    setFileObject(null);
    setPlans({});
    setResults(null);
    setParseError(null);
    setExpanded(null);
  };

  return (
    <div>
      <PageHeader
        title="Excel Import"
        subtitle="Migrate historical party ledgers from the AL MADANI replacement workbook. A migration preview is always shown before anything is written, and re-importing the same file never duplicates records."
        actions={
          parsed && (
            <button onClick={reset} className="btn-secondary btn-sm">
              <RefreshCw className="h-4 w-4" /> Start over
            </button>
          )
        }
      />

      {/* Step 1 — upload */}
      {!parsed && (
        <div className="card mb-4 p-5 sm:p-6">
          <div className="mb-4 flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-navy-900 text-xs font-bold text-white">1</span>
            <h2 className="text-sm font-bold text-navy-900">Upload the Excel workbook</h2>
          </div>
          <input ref={fileInputRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={onFileInput} />
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const f = e.dataTransfer.files?.[0];
              if (f) handleFile(f);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={cn(
              'flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-12 text-center transition',
              dragOver ? 'border-sky-500 bg-sky-50' : 'border-slate-300 bg-slate-50/60 hover:border-sky-400 hover:bg-sky-50/40',
            )}
          >
            {parsing ? (
              <>
                <Spinner className="h-8 w-8 text-sky-600" />
                <p className="mt-3 text-sm font-semibold text-navy-900">Reading workbook and building preview…</p>
              </>
            ) : (
              <>
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white text-sky-600 shadow-card">
                  <FileUp className="h-7 w-7" />
                </div>
                <p className="mt-4 text-sm font-bold text-navy-900">Drop your Excel workbook here, or click to browse</p>
                <p className="mt-1 text-xs text-slate-500">
                  Supports .xlsx, .xls and .csv — e.g. <span className="font-medium">AL MADANI ENTERPRISE COMPANY REPLACE (3).xlsx</span>
                </p>
              </>
            )}
          </div>
          {parseError && (
            <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
              <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{parseError}</span>
            </div>
          )}
          <div className="mt-5 grid grid-cols-1 gap-2 text-xs text-slate-500 sm:grid-cols-2">
            <p className="flex items-start gap-1.5"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-500" /> Each party ledger sheet becomes its own independent party — identical-looking ledgers (e.g. Fariya International Ledger 1 and Ledger 2) are kept separate.</p>
            <p className="flex items-start gap-1.5"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-500" /> Summary and Dashboard sheets are never imported as parties; they are used only for reconciliation.</p>
            <p className="flex items-start gap-1.5"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-500" /> Ambiguous rows (missing date, negative quantity) are flagged for manual review — missing values are never invented.</p>
            <p className="flex items-start gap-1.5"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-500" /> Re-importing the same workbook is safe: a content hash + row key prevents any duplicate transactions or opening balances.</p>
          </div>
        </div>
      )}

      {/* Preview */}
      {parsed && (
        <>
          {/* File banner */}
          <div className="card mb-4 flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
                <FileSpreadsheet className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-navy-900">{parsed.fileName}</p>
                <p className="truncate text-xs text-slate-500">
                  {parsed.sheetNames.length} sheet(s) · {ledgers.length} ledger sheet(s) · file key {parsed.fileHash}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="chip bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200">
                <CheckCircle2 className="h-3.5 w-3.5" /> {reconciliationSummary.ok} reconciled
              </span>
              {reconciliationSummary.warn > 0 && (
                <span className="chip bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-200">
                  <AlertTriangle className="h-3.5 w-3.5" /> {reconciliationSummary.warn} need review
                </span>
              )}
              {reconciliationSummary.unknown > 0 && (
                <span className="chip bg-slate-100 text-slate-600 ring-1 ring-inset ring-slate-200">
                  {reconciliationSummary.unknown} no Excel total
                </span>
              )}
            </div>
          </div>

          {/* Skipped sheets */}
          {parsed.skippedSheets.length > 0 && (
            <div className="card mb-4 p-4">
              <p className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">Skipped sheets (not imported)</p>
              <div className="flex flex-wrap gap-2">
                {parsed.skippedSheets.map((s) => (
                  <span key={s.sheetName} className="chip bg-slate-100 text-slate-600" title={s.reason}>
                    {s.sheetName}
                  </span>
                ))}
              </div>
              <p className="mt-2 text-[11px] text-slate-400">
                Summary / Dashboard / reference sheets are used for reconciliation only and never become parties.
              </p>
            </div>
          )}

          {/* Step 2 — preview table */}
          <div className="card mb-4 overflow-hidden">
            <div className="flex flex-col gap-1 border-b border-slate-200 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
              <div className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-navy-900 text-xs font-bold text-white">2</span>
                <h2 className="text-sm font-bold text-navy-900">Migration preview — review before importing</h2>
              </div>
              <span className="text-xs text-slate-500">{selectedCount} of {ledgers.length} sheet(s) selected</span>
            </div>

            <div className="divide-y divide-slate-100">
              {ledgers.map((sheet) => {
                const plan = plans[sheet.sheetName];
                const isOpen = expanded === sheet.sheetName;
                if (!plan) return null;
                const flaggedCount = sheet.issues.filter((i) => /flag|manual|negative|invalid/i.test(i.message)).length;
                return (
                  <div key={sheet.sheetName} className={cn('transition', !plan.selected && 'opacity-55')}>
                    <div className="flex flex-col gap-3 px-4 py-3.5 sm:px-5 xl:flex-row xl:items-center xl:justify-between">
                      <div className="flex min-w-0 items-start gap-3">
                        <input
                          type="checkbox"
                          checked={plan.selected}
                          onChange={(e) =>
                            setPlans({
                              ...plans,
                              [sheet.sheetName]: { ...plan, selected: e.target.checked },
                            })
                          }
                          className="mt-1 h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="truncate text-sm font-bold text-navy-900">{sheet.sheetName}</p>
                            {sheet.reconcile.ok === true && (
                              <span className="chip bg-emerald-50 text-emerald-700"><CheckCircle2 className="h-3 w-3" /> Balanced</span>
                            )}
                            {sheet.reconcile.ok === false && (
                              <span className="chip bg-amber-50 text-amber-700"><AlertTriangle className="h-3 w-3" /> Mismatch</span>
                            )}
                            {sheet.reconcile.ok === 'unknown' && (
                              <span className="chip bg-slate-100 text-slate-500">No Excel total</span>
                            )}
                            {flaggedCount > 0 && (
                              <span className="chip bg-rose-50 text-rose-600"><AlertTriangle className="h-3 w-3" /> {flaggedCount} flagged</span>
                            )}
                          </div>
                          <p className="mt-0.5 text-xs text-slate-500">
                            {sheet.lines.length} transaction row(s) · {sheet.openings.length} opening balance(s) · {lineSummaryText(sheet)}
                            {sheet.issues.length > 0 ? ` · ${sheet.issues.length} note(s)` : ''}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 xl:justify-end">
                        <div className="flex items-center gap-2">
                          <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Party</label>
                          <input
                            className="input-sm w-56"
                            value={plan.partyName}
                            onChange={(e) => {
                              const existing = parties.find((p) => p.party_name === e.target.value);
                              setPlans({
                                ...plans,
                                [sheet.sheetName]: {
                                  ...plan,
                                  partyName: e.target.value,
                                  partyId: existing ? existing.id : null,
                                  createParty: !existing,
                                },
                              });
                            }}
                            list={`party-list-${sheet.sheetName}`}
                          />
                          <datalist id={`party-list-${sheet.sheetName}`}>
                            {parties.filter((p) => !p.is_archived).map((p) => (
                              <option key={p.id} value={p.party_name} />
                            ))}
                          </datalist>
                          {plan.partyId ? (
                            <span className="chip bg-sky-50 text-sky-700" title="Matched to an existing party">Existing</span>
                          ) : (
                            <span className="chip bg-violet-50 text-violet-700" title="A new party will be created">New party</span>
                          )}
                        </div>
                        <button onClick={() => setExpanded(isOpen ? null : sheet.sheetName)} className="btn-ghost btn-sm">
                          {isOpen ? 'Hide details' : 'Details'}
                        </button>
                      </div>
                    </div>

                    {/* Sheet totals strip */}
                    <div className="grid grid-cols-2 gap-2 px-4 pb-3 sm:grid-cols-5 sm:px-5">
                      {[
                        ['Opening', sheet.totals.opening, 'text-slate-700'],
                        ['Received', sheet.totals.received, 'text-emerald-600'],
                        ['Paid', sheet.totals.paid, 'text-pink-600'],
                        ['Computed Closing', sheet.totals.computedClosing, 'text-navy-900'],
                        ['Excel Closing', sheet.totals.excelClosingTotal, 'text-slate-600'],
                      ].map(([label, val, tone]) => (
                        <div key={label as string} className="rounded-xl bg-slate-50 px-3 py-2">
                          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{label as string}</p>
                          <p className={cn('text-sm font-bold tabular-nums', tone as string)}>
                            {val === null || val === undefined ? '—' : fmtQty(val as number)}
                          </p>
                        </div>
                      ))}
                    </div>

                    {/* Reconciliation message */}
                    <div
                      className={cn(
                        'mx-4 mb-3 flex items-start gap-2 rounded-xl px-3.5 py-2.5 text-xs sm:mx-5',
                        sheet.reconcile.ok === true && 'bg-emerald-50 text-emerald-700',
                        sheet.reconcile.ok === false && 'bg-amber-50 text-amber-800',
                        sheet.reconcile.ok === 'unknown' && 'bg-slate-50 text-slate-600',
                      )}
                    >
                      {sheet.reconcile.ok === true ? (
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                      ) : (
                        <Info className="mt-0.5 h-4 w-4 shrink-0" />
                      )}
                      <span>{sheet.reconcile.message}</span>
                    </div>

                    {/* Expanded details */}
                    {isOpen && (
                      <div className="border-t border-slate-100 bg-slate-50/60 px-4 py-4 sm:px-5">
                        <div className="mb-3 flex flex-wrap gap-1.5">
                          {Object.entries(sheet.detectedColumns).map(([k, v]) => (
                            <span key={k} className="chip bg-white text-slate-600 ring-1 ring-inset ring-slate-200">{v}</span>
                          ))}
                          {sheet.headerRow && (
                            <span className="chip bg-white text-slate-500 ring-1 ring-inset ring-slate-200">Header row {sheet.headerRow}</span>
                          )}
                        </div>

                        {sheet.issues.length > 0 && (
                          <div className="mb-4">
                            <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-amber-700">Review notes</p>
                            <div className="space-y-1.5">
                              {sheet.issues.map((iss, i) => (
                                <div key={i} className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-900">
                                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                  <div className="min-w-0">
                                    <p>{iss.rowNumber ? `Row ${iss.rowNumber}: ` : ''}{iss.message}</p>
                                    {iss.raw && <p className="mt-0.5 truncate font-mono text-[10px] text-amber-700/70">{iss.raw}</p>}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {sheet.openings.length > 0 && (
                          <div className="mb-4">
                            <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">Opening balances to record</p>
                            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                              <table className="w-full text-xs">
                                <thead className="bg-slate-50 text-left text-[10px] uppercase text-slate-500">
                                  <tr>
                                    <th className="px-3 py-2 font-bold">Product</th>
                                    <th className="px-3 py-2 text-right font-bold">Opening Quantity</th>
                                    <th className="px-3 py-2 font-bold">Date</th>
                                    <th className="px-3 py-2 font-bold">Notes</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                  {sheet.openings.map((o, i) => (
                                    <tr key={i}>
                                      <td className="px-3 py-1.5 font-semibold text-navy-900">{o.product}</td>
                                      <td className="px-3 py-1.5 text-right tabular-nums">{fmtQty(o.quantity)}</td>
                                      <td className="px-3 py-1.5 text-slate-500">{o.date ? fmtDate(o.date) : 'First transaction date'}</td>
                                      <td className="px-3 py-1.5 text-slate-500">{o.notes}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        )}

                        <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                          Parsed transaction rows ({sheet.lines.length})
                        </p>
                        {sheet.lines.length === 0 ? (
                          <p className="text-xs text-slate-400">No valid transaction rows were parsed from this sheet.</p>
                        ) : (
                          <div className="max-h-72 overflow-auto rounded-xl border border-slate-200 bg-white">
                            <table className="w-full min-w-max text-xs">
                              <thead className="sticky top-0 bg-slate-50 text-left text-[10px] uppercase text-slate-500">
                                <tr>
                                  <th className="px-3 py-2 font-bold">Excel Row</th>
                                  <th className="px-3 py-2 font-bold">Date</th>
                                  <th className="px-3 py-2 font-bold">Product</th>
                                  <th className="px-3 py-2 text-right font-bold">Received</th>
                                  <th className="px-3 py-2 text-right font-bold">Paid</th>
                                  <th className="px-3 py-2 font-bold">Reference / CN</th>
                                  <th className="px-3 py-2 font-bold">Notes</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {sheet.lines.slice(0, 200).map((l) => (
                                  <tr key={l.rowNumber}>
                                    <td className="px-3 py-1.5 tabular-nums text-slate-400">{l.rowNumber}</td>
                                    <td className="px-3 py-1.5 whitespace-nowrap tabular-nums">{fmtDate(l.date)}</td>
                                    <td className="px-3 py-1.5 font-medium text-navy-900">{l.product}</td>
                                    <td className="px-3 py-1.5 text-right tabular-nums text-emerald-600">{l.received ? fmtQty(l.received) : '—'}</td>
                                    <td className="px-3 py-1.5 text-right tabular-nums text-pink-600">{l.paid ? fmtQty(l.paid) : '—'}</td>
                                    <td className="px-3 py-1.5 text-slate-600">{l.reference || '—'}</td>
                                    <td className="px-3 py-1.5 text-slate-500">{l.notes || '—'}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                            {sheet.lines.length > 200 && (
                              <p className="border-t border-slate-100 px-3 py-2 text-[11px] text-slate-400">
                                Showing first 200 of {sheet.lines.length} rows. All rows will be imported.
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Step 3 — import summary & action */}
          <div className="card mb-4 p-4 sm:p-5">
            <div className="mb-4 flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-navy-900 text-xs font-bold text-white">3</span>
              <h2 className="text-sm font-bold text-navy-900">Import summary</h2>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
              {[
                ['Parties selected', selectedCount, 'text-navy-900'],
                ['Transaction rows', totalsPreview.transactions, 'text-sky-700'],
                ['Battery Received', fmtQty(totalsPreview.received), 'text-emerald-600'],
                ['Replacement Paid', fmtQty(totalsPreview.paid), 'text-pink-600'],
                ['Opening balances', totalsPreview.openings, 'text-amber-700'],
                ['Flagged for review', totalsPreview.flagged, totalsPreview.flagged > 0 ? 'text-rose-600' : 'text-slate-500'],
              ].map(([label, val, tone]) => (
                <div key={label as string} className="rounded-xl bg-slate-50 p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{label as string}</p>
                  <p className={cn('mt-0.5 text-lg font-bold tabular-nums', tone as string)}>{val as string | number}</p>
                </div>
              ))}
            </div>

            {productsToCreate.length > 0 && (
              <div className="mt-4 rounded-xl border border-violet-200 bg-violet-50/60 px-4 py-3">
                <p className="text-xs font-bold uppercase tracking-wide text-violet-700">
                  {productsToCreate.length} new product(s) will be created
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {productsToCreate.map((p) => (
                    <span key={p} className="chip bg-white text-violet-700 ring-1 ring-inset ring-violet-200">{p}</span>
                  ))}
                </div>
                <p className="mt-2 text-[11px] text-violet-600">
                  Products only identify battery types in replacement lines — they never create stock or change any balance.
                </p>
              </div>
            )}

            {reconciliationSummary.warn > 0 && (
              <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  {reconciliationSummary.warn} sheet(s) do not reconcile against the Excel closing total. You can still import the
                  ledger lines — the warning stays in the import report. Use the Details view to inspect flagged rows first.
                </span>
              </div>
            )}

            <div className="mt-5 flex flex-wrap items-center gap-2">
              <button
                onClick={() => setConfirmOpen(true)}
                disabled={importing || selectedCount === 0}
                className="btn-accent"
              >
                {importing ? <Spinner className="h-4 w-4" /> : <Upload className="h-4 w-4" />}
                {importing ? importProgress || 'Importing…' : `Import ${selectedCount} ledger(s) into Supabase`}
              </button>
              <button onClick={reset} disabled={importing} className="btn-secondary">
                Cancel
              </button>
              <button onClick={downloadErrorReport} className="btn-ghost btn-sm ml-auto">
                <Download className="h-4 w-4" /> Download error / reconciliation report
              </button>
            </div>
          </div>
        </>
      )}

      {/* Results */}
      {results && (
        <div className="card mb-4 overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 sm:px-5">
            <div className="flex items-center gap-2">
              <Database className="h-4 w-4 text-sky-600" />
              <h2 className="text-sm font-bold text-navy-900">Import results</h2>
            </div>
            <button onClick={downloadErrorReport} className="btn-secondary btn-sm">
              <Download className="h-4 w-4" /> Download report
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-max text-sm">
              <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-2.5 font-bold">Sheet</th>
                  <th className="px-4 py-2.5 font-bold">Party</th>
                  <th className="px-4 py-2.5 font-bold">Status</th>
                  <th className="px-4 py-2.5 text-right font-bold">Imported</th>
                  <th className="px-4 py-2.5 text-right font-bold">Already Existed</th>
                  <th className="px-4 py-2.5 text-right font-bold">Openings</th>
                  <th className="px-4 py-2.5 font-bold">Message</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {results.map((r) => (
                  <tr key={r.sheetName}>
                    <td className="px-4 py-2.5 font-semibold text-navy-900">{r.sheetName}</td>
                    <td className="px-4 py-2.5 text-slate-700">{r.partyName}</td>
                    <td className="px-4 py-2.5">
                      {r.status === 'imported' && <span className="chip bg-emerald-50 text-emerald-700">Imported</span>}
                      {r.status === 'skipped-existing' && <span className="chip bg-sky-50 text-sky-700">Already imported</span>}
                      {r.status === 'error' && <span className="chip bg-rose-50 text-rose-700">Error</span>}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{r.transactions}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-slate-500">{r.alreadyImported}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{r.openingBalances}</td>
                    <td className="max-w-[360px] px-4 py-2.5 text-xs text-slate-600">{r.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50/70 px-4 py-3 text-xs text-slate-500">
            <span>Imported ledgers are immediately visible in Parties, Party Ledgers and the Dashboard.</span>
            <div className="flex gap-2">
              <Link to="/parties" className="btn-secondary btn-sm">View Parties</Link>
              <Link to="/" className="btn-primary btn-sm">Open Dashboard</Link>
            </div>
          </div>
        </div>
      )}

      {/* Import history */}
      <div className="card overflow-hidden">
        <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-3 sm:px-5">
          <History className="h-4 w-4 text-slate-500" />
          <h2 className="text-sm font-bold text-navy-900">Import history</h2>
        </div>
        {batches.length === 0 ? (
          <EmptyState title="No imports yet" description="Every Excel import is logged here with its reconciliation summary." className="!py-8" />
        ) : (
          <div className="divide-y divide-slate-100">
            {batches.map((b) => {
              const sum = b.summary as {
                transactions?: number;
                already_imported?: number;
                opening_balances?: number;
                errors?: number;
                file_hash?: string;
              };
              return (
                <div key={b.id} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-navy-900">{b.file_name || 'Workbook'}</p>
                    <p className="truncate text-xs text-slate-500">{b.sheet_name || '—'}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="chip bg-emerald-50 text-emerald-700">{sum.transactions ?? 0} imported</span>
                    {(sum.already_imported ?? 0) > 0 && <span className="chip bg-sky-50 text-sky-700">{sum.already_imported} already existed</span>}
                    <span className="chip bg-amber-50 text-amber-700">{sum.opening_balances ?? 0} openings</span>
                    {(sum.errors ?? 0) > 0 && <span className="chip bg-rose-50 text-rose-700">{sum.errors} errors</span>}
                    <span className="tabular-nums text-slate-400">{fmtDateTime(b.created_at)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmOpen}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={runImport}
        tone="primary"
        busy={importing}
        title="Start importing?"
        confirmLabel="Import now"
        description={
          <div className="space-y-2">
            <p>
              <strong>{selectedCount}</strong> ledger sheet(s) will be imported: about{' '}
              <strong>{totalsPreview.transactions}</strong> transaction row(s) and{' '}
              <strong>{totalsPreview.openings}</strong> opening balance(s).
            </p>
            <p className="rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-800">
              Import is idempotent — running it again on the same workbook will never duplicate transactions or opening
              balances. Flagged rows are not imported; they stay in the error report for manual review.
            </p>
          </div>
        }
      />
    </div>
  );
}
