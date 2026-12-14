import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { fmtDate, fmtQty, toCsv } from './format';

export const COMPANY_NAME = 'AL MADANI ENTERPRISE';
export const COMPANY_SUBTITLE = 'Battery Factory Replacement Management System';

const NAVY: [number, number, number] = [16, 35, 63];
const SKY: [number, number, number] = [56, 111, 179];

interface PdfMeta {
  title: string;
  subtitle?: string;
  fileName: string;
  orientation?: 'portrait' | 'landscape';
  /** Extra key/value lines printed under the header (e.g. Party, Period) */
  meta?: { label: string; value: string }[];
}

function pdfHeader(doc: jsPDF, meta: PdfMeta) {
  const pageW = doc.internal.pageSize.getWidth();
  doc.setFillColor(...NAVY);
  doc.rect(0, 0, pageW, 22, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(COMPANY_NAME, 12, 10);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(COMPANY_SUBTITLE, 12, 16.5);

  doc.setTextColor(...NAVY);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.text(meta.title, 12, 31);

  let y = 36;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(90, 103, 122);
  if (meta.subtitle) {
    doc.text(meta.subtitle, 12, y);
    y += 4.5;
  }
  if (meta.meta && meta.meta.length) {
    const cols = Math.min(3, meta.meta.length);
    const colW = (pageW - 24) / cols;
    meta.meta.forEach((m, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = 12 + col * colW;
      const yy = y + row * 4.5;
      doc.setTextColor(110, 122, 140);
      doc.text(`${m.label}:`, x, yy);
      doc.setTextColor(...NAVY);
      doc.setFont('helvetica', 'bold');
      doc.text(m.value, x + doc.getTextWidth(`${m.label}: `), yy);
      doc.setFont('helvetica', 'normal');
    });
  }
}

export interface PdfColumn {
  header: string;
  dataKey?: string;
  /** Custom cell renderer */
  render?: (row: Record<string, unknown>) => string;
}

export interface PdfTableOptions {
  meta: PdfMeta;
  columns: PdfColumn[];
  rows: Record<string, unknown>[];
  /** Optional summary lines printed after the table */
  summary?: { label: string; value: string }[];
  footNote?: string;
}

export function exportTablePdf({ meta, columns, rows, summary, footNote }: PdfTableOptions) {
  const doc = new jsPDF({ orientation: meta.orientation ?? 'landscape', unit: 'mm', format: 'a4' });
  pdfHeader(doc, meta);

  autoTable(doc, {
    startY: 52,
    head: [columns.map((c) => c.header)],
    body: rows.map((row) => columns.map((c) => (c.render ? c.render(row) : String(row[c.dataKey ?? ''] ?? '')))),
    theme: 'grid',
    styles: { fontSize: 7.6, cellPadding: 2, textColor: [40, 52, 72], lineColor: [226, 232, 240], lineWidth: 0.15 },
    headStyles: { fillColor: SKY, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 7.8 },
    alternateRowStyles: { fillColor: [246, 249, 253] },
    margin: { left: 12, right: 12, bottom: 16 },
    didDrawPage: () => {
      const pageCount = doc.getNumberOfPages();
      const pageH = doc.internal.pageSize.getHeight();
      const pageW = doc.internal.pageSize.getWidth();
      doc.setFontSize(7.5);
      doc.setTextColor(130, 140, 156);
      doc.text(
        `Generated ${new Date().toLocaleString('en-GB')}  •  Page ${doc.getCurrentPageInfo().pageNumber} of ${pageCount}`,
        12,
        pageH - 7,
      );
      doc.text(COMPANY_NAME, pageW - 12, pageH - 7, { align: 'right' });
    },
  });

  const lastY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 60;
  let y = lastY + 8;
  const pageH = doc.internal.pageSize.getHeight();

  if (summary && summary.length) {
    if (y > pageH - 30) {
      doc.addPage();
      y = 20;
    }
    const boxW = 84;
    const x = doc.internal.pageSize.getWidth() - boxW - 12;
    summary.forEach((s, i) => {
      if (i === 0) {
        doc.setFillColor(240, 245, 251);
        doc.roundedRect(x, y - 5, boxW, summary.length * 6 + 6, 2, 2, 'F');
      }
      doc.setFontSize(8.5);
      doc.setTextColor(90, 103, 122);
      doc.setFont('helvetica', 'normal');
      doc.text(s.label, x + 4, y + i * 6);
      doc.setTextColor(...NAVY);
      doc.setFont('helvetica', 'bold');
      doc.text(s.value, x + boxW - 4, y + i * 6, { align: 'right' });
    });
    doc.setFont('helvetica', 'normal');
  }

  if (footNote) {
    if (y > pageH - 20) {
      doc.addPage();
      y = 20;
    }
    doc.setFontSize(7.5);
    doc.setTextColor(130, 140, 156);
    doc.text(footNote, 12, (summary && summary.length ? y + summary.length * 6 + 4 : y + 6));
  }

  doc.save(meta.fileName);
}

/** Export mixed sheets to Excel (.xlsx) */
export function exportExcel(fileName: string, sheets: { name: string; rows: (string | number | null | undefined)[][] }[]) {
  const wb = XLSX.utils.book_new();
  sheets.forEach((s) => {
    const ws = XLSX.utils.aoa_to_sheet(s.rows);
    // Auto column width
    const colWidths: { wch: number }[] = [];
    s.rows.forEach((r) => {
      r.forEach((cell, i) => {
        const len = String(cell ?? '').length + 2;
        if (!colWidths[i] || colWidths[i].wch < len) colWidths[i] = { wch: Math.min(45, len) };
      });
    });
    ws['!cols'] = colWidths;
    XLSX.utils.book_append_sheet(wb, ws, s.name.slice(0, 31));
  });
  XLSX.writeFile(wb, fileName.endsWith('.xlsx') ? fileName : `${fileName}.xlsx`);
}

export function downloadCsv(fileName: string, rows: (string | number | null | undefined)[][]) {
  const blob = new Blob(['\ufeff' + toCsv(rows)], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName.endsWith('.csv') ? fileName : `${fileName}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

/* --------------------------- Shared ledger PDF --------------------------- */
export interface LedgerPdfRow {
  entry_date: string;
  row_type: 'transaction' | 'opening';
  product_name: string;
  opening_quantity: number;
  previous_balance: number;
  received_quantity: number;
  replacement_paid_quantity: number;
  closing_balance: number;
  reference_number: string | null;
  notes: string | null;
}

export function exportLedgerPdf(params: {
  partyName: string;
  rows: LedgerPdfRow[];
  productSummaries?: { product_name: string; opening_balance: number; total_received: number; total_replacement_paid: number; current_balance: number }[];
  dateFrom?: string | null;
  dateTo?: string | null;
  productFilterName?: string | null;
  fileName: string;
  title?: string;
}) {
  const { partyName, rows, productSummaries, dateFrom, dateTo, productFilterName, fileName, title } = params;

  // Sequential SL No per product row ordering as displayed
  let sl = 0;
  const tableRows = rows.map((r) => {
    const isOpening = r.row_type === 'opening';
    const slNo = isOpening ? '—' : String(++sl).padStart(2, '0');
    return {
      sl: slNo,
      date: fmtDate(r.entry_date),
      product: r.product_name,
      type: isOpening ? 'Opening Balance' : 'Transaction',
      prev: fmtQty(r.previous_balance),
      recv: isOpening ? '—' : fmtQty(r.received_quantity),
      paid: isOpening ? '—' : fmtQty(r.replacement_paid_quantity),
      close: fmtQty(r.closing_balance),
      ref: r.reference_number || '',
      notes: r.notes || '',
    };
  });

  const grand = rows.reduce((acc, r) => acc + (r.row_type === 'transaction' ? r.closing_balance - r.previous_balance : 0), 0);
  const finalBalances = new Map<string, number>();
  rows.forEach((r) => finalBalances.set(r.product_name, r.closing_balance));

  const summaryLines = productSummaries
    ? productSummaries.slice(0, 40).map((p) => ({ label: p.product_name, value: fmtQty(p.current_balance) }))
    : [];

  const periodText =
    dateFrom || dateTo
      ? `${dateFrom ? fmtDate(dateFrom) : 'Beginning'} to ${dateTo ? fmtDate(dateTo) : 'Date'}`
      : 'All time';

  exportTablePdf({
    meta: {
      title: title || `Party Ledger — ${partyName}`,
      fileName,
      orientation: 'landscape',
      meta: [
        { label: 'Party', value: partyName },
        { label: 'Period', value: periodText },
        ...(productFilterName ? [{ label: 'Product', value: productFilterName }] : []),
      ],
    },
    columns: [
      { header: 'SL No.', dataKey: 'sl' },
      { header: 'Date', dataKey: 'date' },
      { header: 'Product', dataKey: 'product' },
      { header: 'Type', dataKey: 'type' },
      { header: 'Previous Balance', dataKey: 'prev' },
      { header: 'Battery Received', dataKey: 'recv' },
      { header: 'Replacement Paid', dataKey: 'paid' },
      { header: 'Closing Balance', dataKey: 'close' },
      { header: 'Reference / CN No.', dataKey: 'ref' },
      { header: 'Notes', dataKey: 'notes' },
    ],
    rows: tableRows,
    summary: summaryLines.length
      ? [...summaryLines, { label: 'Party Grand Balance', value: fmtQty(grand) }]
      : [{ label: 'Party Grand Balance', value: fmtQty(grand) }],
    footNote: 'Balances are maintained independently for each product. Previous balance = that product\'s own running balance.',
  });
}

export function exportSummaryCsv(fileName: string, rows: (string | number | null | undefined)[][]) {
  downloadCsv(fileName, rows);
}

export { fmtQty, fmtDate };
