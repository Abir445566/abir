import * as XLSX from 'xlsx';
import { fmtDate } from './format';

/* ============================================================================
 * Excel workbook parser for AL MADANI ENTERPRISE replacement ledgers.
 *
 * The workbook contains one sheet per party ledger (e.g. "Fariya International
 * Ledger 1", "Fariya International Ledger 2" — preserved as separate parties)
 * plus Summary / Dashboard sheets that are used for reconciliation only.
 *
 * The parser is deliberately conservative: ambiguous rows are flagged for
 * manual review instead of inventing dates/quantities.
 * ========================================================================== */

export interface ParsedLine {
  rowNumber: number; // 1-based Excel row
  date: string; // YYYY-MM-DD
  product: string;
  received: number;
  paid: number;
  reference: string;
  notes: string;
}

export interface ParsedOpening {
  product: string;
  quantity: number;
  date: string | null; // YYYY-MM-DD or null
  notes: string;
}

export interface ParsedSheet {
  sheetName: string;
  kind: 'ledger' | 'skipped';
  skipReason?: string;
  partyName: string;
  headerRow: number | null;
  detectedColumns: Record<string, string>;
  lines: ParsedLine[];
  openings: ParsedOpening[];
  issues: { rowNumber: number; message: string; raw?: string }[];
  totals: {
    received: number;
    paid: number;
    opening: number;
    computedClosing: number;
    excelClosingTotal: number | null;
    excelClosingSource?: string;
  };
  reconcile:
    | { ok: true; message: string }
    | { ok: false; message: string }
    | { ok: 'unknown'; message: string };
}

export interface ParsedWorkbook {
  fileName: string;
  fileHash: string;
  sheetNames: string[];
  sheets: ParsedSheet[];
  skippedSheets: { sheetName: string; reason: string }[];
}

/* ------------------------------ utilities -------------------------------- */

const norm = (v: unknown): string =>
  String(v ?? '')
    .toLowerCase()
    .replace(/[\s_\-./()]+/g, ' ')
    .trim();

function toNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const s = String(v).replace(/,/g, '').replace(/\s/g, '').trim();
  if (s === '' || s === '-' || s === '—' || s === 'N/A') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function toISODateString(y: number, m: number, d: number): string | null {
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null;
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Parse a cell into YYYY-MM-DD. Supports Date, Excel serial, DD-MM-YYYY, DD/MM/YYYY, YYYY-MM-DD, D-MMM-YY */
export function parseExcelDate(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    return toISODateString(v.getFullYear(), v.getMonth() + 1, v.getDate());
  }
  if (typeof v === 'number' && Number.isFinite(v)) {
    // Excel serial date (1900 date system)
    if (v > 20000 && v < 80000) {
      const parsed = XLSX.SSF.parse_date_code(v);
      if (parsed && parsed.y) return toISODateString(parsed.y, parsed.m, parsed.d);
    }
    return null;
  }
  const s = String(v).trim();
  if (!s) return null;

  // YYYY-MM-DD or YYYY/MM/DD
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return toISODateString(+m[1], +m[2], +m[3]);

  // DD-MM-YYYY or DD/MM/YYYY or DD.MM.YYYY
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (m) {
    let y = +m[3];
    if (y < 100) y = y >= 70 ? 1900 + y : 2000 + y;
    const a = +m[1];
    const b = +m[2];
    // Prefer DD-MM when a > 12, else if b > 12 then it's MM-DD; otherwise assume DD-MM (Bangladesh/UK convention)
    if (a > 12 && b <= 12) return toISODateString(y, b, a);
    if (b > 12 && a <= 12) return toISODateString(y, a, b);
    return toISODateString(y, b, a);
  }

  // DD-MMM-YY(YY) e.g. 01-Jan-2026
  m = s.match(/^(\d{1,2})[-\s]([A-Za-z]{3,9})[-\s](\d{2,4})/);
  if (m) {
    const monthIdx = new Date(`${m[2]} 1, 2000`).getMonth();
    if (!Number.isNaN(monthIdx)) {
      let y = +m[3];
      if (y < 100) y = y >= 70 ? 1900 + y : 2000 + y;
      return toISODateString(y, monthIdx + 1, +m[1]);
    }
  }

  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return toISODateString(parsed.getFullYear(), parsed.getMonth() + 1, parsed.getDate());
  }
  return null;
}

async function hashText(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .slice(0, 16);
  }
  // Fallback (non-crypto environments)
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (Math.imul(31, h) + text.charCodeAt(i)) | 0;
  return Math.abs(h).toString(16);
}

/* --------------------------- header detection ---------------------------- */

const COL_PATTERNS: { key: string; label: string; patterns: RegExp[] }[] = [
  { key: 'date', label: 'Date', patterns: [/^date$/, /\bdate\b/, /tarikh/, /তারিখ/] },
  { key: 'product', label: 'Product', patterns: [/product/, /item/, /model/, /battery type/, /type/, /particular/] },
  { key: 'received', label: 'Battery Received', patterns: [/received/, /receive/, /dabit/, /debit/, /inward/, /\bin\b/, /dine/, /পেয়েছি/, /গ্রহণ/] },
  { key: 'paid', label: 'Replacement Paid', patterns: [/replacement/, /paid/, /dida?/, /credit/, /outward/, /return/, /replace/, /দেওয়া/, /প্রদান/] },
  { key: 'reference', label: 'Reference / CN', patterns: [/reference/, /\bref\b/, /^cn\b/, /\bcn\b/, /memo/, /challan/, /invoice/, /voucher/] },
  { key: 'notes', label: 'Notes', patterns: [/notes?/, /remarks?/, /comments?/, /description/] },
  { key: 'opening', label: 'Opening / Previous Balance', patterns: [/opening/, /previous/, /\bprev\b/, /carried/, /balance\s*b\/?f/i] },
  { key: 'closing', label: 'Closing Balance', patterns: [/closing/, /\bbalance\b/, /current balance/] },
];

function detectHeaderRow(rows: unknown[][]): { headerRow: number; columns: Record<string, number> } | null {
  const scanLimit = Math.min(rows.length, 20);
  let best: { headerRow: number; columns: Record<string, number>; score: number } | null = null;

  for (let r = 0; r < scanLimit; r++) {
    const row = rows[r] ?? [];
    const columns: Record<string, number> = {};
    for (let c = 0; c < row.length; c++) {
      const cell = norm(row[c]);
      if (!cell) continue;
      for (const def of COL_PATTERNS) {
        if (columns[def.key] !== undefined) continue;
        if (def.patterns.some((p) => p.test(cell))) {
          columns[def.key] = c;
          break;
        }
      }
    }
    const hasDate = columns.date !== undefined;
    const hasQty = columns.received !== undefined || columns.paid !== undefined;
    const score = Object.keys(columns).length + (hasDate ? 2 : 0) + (hasQty ? 2 : 0);
    if (hasDate && hasQty && (!best || score > best.score)) {
      best = { headerRow: r, columns, score };
    }
  }
  if (best) return { headerRow: best.headerRow, columns: best.columns };
  return null;
}

/* ------------------------------ sheet parse ------------------------------ */

function classifySheet(sheetName: string): 'ledger' | 'skipped' {
  const n = norm(sheetName);
  if (!n) return 'skipped';
  if (/(summary|dashboard|home|index|cover|readme|instruction|master|report)/.test(n)) return 'skipped';
  return 'ledger';
}

function cleanPartyName(sheetName: string): string {
  return sheetName.replace(/\s+/g, ' ').trim();
}

function parseLedgerSheet(sheetName: string, rows: unknown[][]): ParsedSheet {
  const partyName = cleanPartyName(sheetName);
  const detected = detectHeaderRow(rows);
  const issues: ParsedSheet['issues'] = [];
  const lines: ParsedLine[] = [];
  const openings: ParsedOpening[] = [];
  const detectedColumns: Record<string, string> = {};
  let excelClosingTotal: number | null = null;
  let excelClosingSource: string | undefined;

  if (!detected) {
    return {
      sheetName,
      kind: 'ledger',
      partyName,
      headerRow: null,
      detectedColumns,
      lines: [],
      openings,
      issues: [{ rowNumber: 0, message: 'Could not detect a ledger header row (needs Date + Received/Paid columns). Sheet flagged for manual review.' }],
      totals: { received: 0, paid: 0, opening: 0, computedClosing: 0, excelClosingTotal: null },
      reconcile: { ok: 'unknown', message: 'No ledger header detected — skipped.' },
    };
  }

  const { headerRow, columns } = detected;
  Object.entries(columns).forEach(([key, colIdx]) => {
    const label = COL_PATTERNS.find((d) => d.key === key)?.label ?? key;
    detectedColumns[key] = `${label} (col ${colIdx + 1})`;
  });

  const get = (row: unknown[], key: string): unknown => (columns[key] !== undefined ? row[columns[key]] : undefined);

  // Scan all rows after the header
  for (let r = headerRow + 1; r < rows.length; r++) {
    const row = rows[r] ?? [];
    const rowNumber = r + 1;
    const rawText = row.map((c) => (c === null || c === undefined ? '' : String(c))).join(' | ').trim();
    if (row.every((c) => c === null || c === undefined || String(c).trim() === '')) continue;

    // Row label from the first cell / product cell
    const firstText = norm(row.find((c) => typeof c === 'string' && String(c).trim() !== '') ?? '');
    const rowLabel = norm(row.slice(0, 2).map((c) => String(c ?? '')).join(' '));

    // Total / grand-total rows → skip (used for reconciliation only if closing)
    if (/^(grand\s*)?total\b|^total\b/.test(rowLabel) || /\bgrand total\b/.test(rowLabel)) {
      const closeVal = toNumber(get(row, 'closing'));
      if (closeVal !== null && excelClosingTotal === null) {
        excelClosingTotal = closeVal;
        excelClosingSource = 'Total row closing-balance column';
      }
      continue;
    }

    // Opening balance row (labelled row)
    if (/opening|previous|carried/.test(rowLabel) && !/opening balance column/.test(rowLabel)) {
      const qty =
        toNumber(get(row, 'opening')) ??
        toNumber(get(row, 'received')) ??
        toNumber(get(row, 'closing')) ??
        toNumber(row.find((c) => typeof c === 'number' || (typeof c === 'string' && /^-?[\d,]+(\.\d+)?$/.test(c.trim()))));
      if (qty !== null && qty !== 0) {
        const prodCell = get(row, 'product');
        const prod = prodCell ? String(prodCell).trim() : '';
        openings.push({
          product: prod,
          quantity: qty,
          date: parseExcelDate(get(row, 'date')) ?? null,
          notes: `Opening balance from Excel — ${sheetName}`,
        });
        continue;
      }
      if (qty === 0 || firstText.includes('opening')) {
        // zero opening — nothing to store
        continue;
      }
    }

    const dateRaw = get(row, 'date');
    const date = parseExcelDate(dateRaw);
    const received = toNumber(get(row, 'received')) ?? 0;
    const paid = toNumber(get(row, 'paid')) ?? 0;
    const productRaw = get(row, 'product');
    const product = productRaw !== undefined && productRaw !== null ? String(productRaw).trim() : '';
    const reference = String(get(row, 'reference') ?? '').trim();
    const notes = String(get(row, 'notes') ?? '').trim();

    // Capture a sheet-level opening balance column value if present
    const openingColVal = toNumber(get(row, 'opening'));

    // Skip rows that carry no quantities
    if (received === 0 && paid === 0) {
      // A "balance-only" row with a date but no movement is not a transaction
      if (date && (reference || notes)) {
        issues.push({ rowNumber, message: 'Row has date/reference but zero received and paid — skipped.', raw: rawText.slice(0, 180) });
      }
      continue;
    }
    if (received < 0 || paid < 0) {
      issues.push({ rowNumber, message: 'Row has negative quantity — flagged for manual review.', raw: rawText.slice(0, 180) });
      continue;
    }

    if (!date) {
      issues.push({ rowNumber, message: 'Transaction has quantity but no valid date — flagged for manual review (not imported).', raw: rawText.slice(0, 180) });
      continue;
    }

    if (openingColVal !== null && openingColVal !== 0) {
      // Column-wise "previous balance" value — capture as an opening for that product only if no opening exists yet for the product
      if (product && !openings.some((o) => o.product.toLowerCase() === product.toLowerCase())) {
        openings.push({
          product,
          quantity: openingColVal,
          date: null,
          notes: `Opening balance from Excel previous-balance column — ${sheetName} (row ${rowNumber})`,
        });
      }
    }

    lines.push({ rowNumber, date, product, received, paid, reference, notes });
  }

  // If no explicit opening captured, and the closing column on the FIRST data row implies an opening, derive it
  // (only when the header has a 'previous/opening' or 'closing' column and the first data row's opening differs)
  if (openings.length === 0 && columns.opening !== undefined) {
    // handled above per row
  }

  // Product fallback: when the sheet has no product column at all, use a product named after the party ledger
  // (products simply identify batteries — never stock)
  let resolvedLines = lines;
  let resolvedOpenings = openings;
  if (columns.product === undefined) {
    const fallbackProduct = partyName;
    resolvedLines = lines.map((l) => ({ ...l, product: l.product || fallbackProduct }));
    resolvedOpenings = openings.map((o) => ({ ...o, product: o.product || fallbackProduct }));
    if (lines.length > 0) {
      issues.push({
        rowNumber: headerRow + 1,
        message: `No Product column detected — qualified lines under product "${fallbackProduct}" derived from the ledger name. Review the mapping if the workbook uses a different product naming.`,
      });
    }
  } else {
    const missingProductLines = resolvedLines.filter((l) => !l.product);
    if (missingProductLines.length) {
      const fallbackProduct = partyName;
      resolvedLines = resolvedLines.map((l) => ({ ...l, product: l.product || fallbackProduct }));
      issues.push({
        rowNumber: 0,
        message: `${missingProductLines.length} row(s) had an empty Product cell — qualified under "${fallbackProduct}" for review.`,
      });
    }
    resolvedOpenings = resolvedOpenings.map((o) => ({ ...o, product: o.product || partyName }));
  }

  // Totals & reconciliation
  const totalReceived = resolvedLines.reduce((a, l) => a + l.received, 0);
  const totalPaid = resolvedLines.reduce((a, l) => a + l.paid, 0);
  const totalOpening = resolvedOpenings.reduce((a, o) => a + o.quantity, 0);
  const computedClosing = totalOpening + totalReceived - totalPaid;

  // Excel closing total: prefer the first-row closing balance sum? Use "closing" column of the last data row
  if (excelClosingTotal === null && columns.closing !== undefined) {
    for (let r = rows.length - 1; r > headerRow; r--) {
      const row = rows[r] ?? [];
      if (row.every((c) => c === null || c === undefined || String(c).trim() === '')) continue;
      const closeVal = toNumber(get(row, 'closing'));
      if (closeVal !== null) {
        excelClosingTotal = closeVal;
        excelClosingSource = `Last data row closing balance (row ${r + 1})`;
        break;
      }
    }
  }

  let reconcile: ParsedSheet['reconcile'];
  if (excelClosingTotal === null) {
    reconcile = { ok: 'unknown', message: 'No closing-balance total found in the sheet for reconciliation.' };
  } else if (Math.abs(excelClosingTotal - computedClosing) < 0.01) {
    reconcile = { ok: true, message: `Computed closing (${computedClosing}) matches Excel closing (${excelClosingTotal}).` };
  } else {
    reconcile = {
      ok: false,
      message: `Computed closing ${computedClosing} ≠ Excel closing ${excelClosingTotal} (difference ${(computedClosing - excelClosingTotal).toFixed(2)}). Review openings, skipped rows or flagged lines before importing.`,
    };
  }

  return {
    sheetName,
    kind: 'ledger',
    partyName,
    headerRow: headerRow + 1,
    detectedColumns,
    lines: resolvedLines,
    openings: resolvedOpenings,
    issues,
    totals: {
      received: totalReceived,
      paid: totalPaid,
      opening: totalOpening,
      computedClosing,
      excelClosingTotal,
      excelClosingSource,
    },
    reconcile,
  };
}

/* ------------------------------ public API ------------------------------- */

export async function parseWorkbook(file: File): Promise<ParsedWorkbook> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array', cellDates: false, raw: true });
  const sheetNames = wb.SheetNames;

  // Content hash for idempotent re-import (file name + all sheet cell values)
  const contentParts: string[] = [file.name];
  const parsedSheets: ParsedSheet[] = [];
  const skippedSheets: { sheetName: string; reason: string }[] = [];

  for (const name of sheetNames) {
    const ws = wb.Sheets[name];
    if (!ws) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: null, blankrows: false });
    contentParts.push(name, JSON.stringify(rows));

    if (classifySheet(name) === 'skipped') {
      skippedSheets.push({
        sheetName: name,
        reason: 'Summary / dashboard / reference sheet — used for reconciliation only, not imported as a party ledger.',
      });
      continue;
    }
    if (rows.length === 0) {
      skippedSheets.push({ sheetName: name, reason: 'Empty sheet.' });
      continue;
    }
    parsedSheets.push(parseLedgerSheet(name, rows));
  }

  const fileHash = await hashText(contentParts.join('\n'));

  return { fileName: file.name, fileHash, sheetNames, sheets: parsedSheets, skippedSheets };
}

export function partyImportKey(fileHash: string, sheetName: string, rowNumber: number): string {
  return `excel:${fileHash}:${norm(sheetName).replace(/\s+/g, '-')}:r${rowNumber}`;
}

export function lineSummaryText(sheet: ParsedSheet): string {
  const dates = sheet.lines.map((l) => l.date).sort();
  if (dates.length === 0) return '—';
  return `${fmtDate(dates[0])} → ${fmtDate(dates[dates.length - 1])}`;
}
