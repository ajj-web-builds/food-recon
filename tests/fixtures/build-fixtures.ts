// Generates SYNTHETIC test fixtures only (stores 1001-1003, invoices MN00001xx). Run: npm run fixtures
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ExcelJS from "exceljs";
import { PDFDocument, StandardFonts } from "pdf-lib";

export const BANNER = "SYNTHETIC TEST DATA";

export interface WsLine {
  description: string;
  date: string; // YYYY-MM-DD
  invoice: string | number;
  amount: number;
}
export interface WsOptions {
  store: string;
  begin?: string;
  end?: string;
  food: WsLine[];
  cola?: WsLine[];
  rowOffset?: number;
  colOffset?: number;
  summary?: Record<string, number>;
}

const d = (iso: string) => new Date(`${iso}T00:00:00Z`);
const usDate = (iso: string) => `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`;
const FOOD_COLS = [1, 4, 6, 8]; // description, date, invoice, amount (start col); widths 3,2,2,2
const COLA_COLS = [12, 15, 17, 19];
const WIDTHS = [3, 2, 2, 2];

async function toBuffer(wb: ExcelJS.Workbook): Promise<Uint8Array> {
  wb.title = BANNER;
  return new Uint8Array((await wb.xlsx.writeBuffer()) as ArrayBuffer);
}

export async function buildWorksheet(o: WsOptions): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Food Worksheet");
  const ro = o.rowOffset ?? 0;
  const co = o.colOffset ?? 0;
  const put = (r: number, c: number, v: ExcelJS.CellValue, w = 1, h = 1, fmt?: string) => {
    const row = r + ro;
    const col = c + co;
    if (w > 1 || h > 1) ws.mergeCells(row, col, row + h - 1, col + w - 1);
    const cell = ws.getCell(row, col);
    cell.value = v;
    if (fmt) cell.numFmt = fmt;
  };
  put(1, 1, "Food Worksheet Report", 8);
  put(1, 12, BANNER, 4);
  put(2, 1, `Store: ${o.store}`, 3);
  put(2, 5, `Begin Date: ${usDate(o.begin ?? "2026-01-05")}`, 3);
  put(2, 9, `End Date: ${usDate(o.end ?? "2026-01-18")}`, 3);
  const s = { inv: 1000, bought: 2000, sold: 0, end: 900, used: 2100, usedAll: 2500, ...o.summary };
  const foodSummary: [string, number][] = [
    ["Beginning Food Inventory", s.inv],
    ["Total Food Bought", s.bought],
    ["Total Food Sold", s.sold],
    ["Ending Food Inventory", s.end],
    ["Total Food Used", s.used],
    ["Total Food & Cola Used", s.usedAll],
  ];
  foodSummary.forEach(([l, v], i) => {
    put(4 + i, 1, l, 3);
    put(4 + i, 4, v, 2, 1, "#,##0.00");
  });
  const colaSummary: [string, number][] = [
    ["Beginning Cola Inventory", 100],
    ["Total Cola Bought", 400],
    ["Total Cola Sold", 0],
    ["Ending Cola Inventory", 100],
    ["Total Cola Used", 400],
  ];
  colaSummary.forEach(([l, v], i) => {
    put(4 + i, 12, l, 3);
    put(4 + i, 15, v, 2, 1, "#,##0.00");
  });
  put(11, 1, "Food Costs", 3);
  put(11, 12, "Cola Costs", 3);
  const heads = ["Description", "Date", "Invoice", "Amount"];
  heads.forEach((h, i) => {
    put(12, FOOD_COLS[i], h, WIDTHS[i]);
    put(12, COLA_COLS[i], h, WIDTHS[i]);
  });
  let last = 12;
  const entries = (lines: WsLine[], cols: number[], startRow: number) => {
    lines.forEach((ln, i) => {
      const r = startRow + i * 3;
      put(r, cols[0], ln.description, WIDTHS[0], 2);
      put(r, cols[1], d(ln.date), WIDTHS[1], 2, "m/d/yyyy");
      put(r, cols[2], ln.invoice, WIDTHS[2], 2);
      put(r, cols[3], ln.amount, WIDTHS[3], 2, "+$#,##0.00;-$#,##0.00");
      last = Math.max(last, r + 1);
    });
  };
  entries(o.food, FOOD_COLS, 14);
  entries(o.cola ?? [], COLA_COLS, 15); // cola rows deliberately do not line up with food rows
  put(last + 2, 1, "NOTES: synthetic", 8);
  put(last + 3, 1, "Printed On: 01/19/2026", 8);
  // Rows after NOTES must be ignored by the parser.
  put(last + 5, 1, "Food Delivery", 3);
  put(last + 5, 6, "MN0009999", 2);
  put(last + 5, 8, 1, 2);
  return toBuffer(wb);
}

async function sheetFile(headers: string[], rows: (ExcelJS.CellValue)[][]): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("SAPUI5 Export");
  ws.addRow(headers);
  rows.forEach((r) => ws.addRow(r));
  return toBuffer(wb);
}

export interface OrderIn {
  date: string;
  store: string;
  invoice: string;
  status?: string;
}
export function buildOrders(rows: OrderIn[]): Promise<Uint8Array> {
  return sheetFile(
    ["Order Date", "Store", "Order Status", "Invoice", "Sales Order", "Order Stock Shortage", "SCC"],
    rows.map((r) => [usDate(r.date), r.store, r.status ?? "Complete", r.invoice, `5${r.invoice.slice(2)}`, "No Shortage", "MN"]),
  );
}

export interface CreditListIn {
  store: string; // may be zero padded
  submitted: string;
  crNo: string;
  status: string;
  invoice: string;
  invoiceDate: string;
  total: number;
  items: number;
}
export function buildCreditList(rows: CreditListIn[]): Promise<Uint8Array> {
  return sheetFile(
    ["Store ID", "CR Submitted Date", "CR No.", "Status", "Invoice", "Sales Order No.", "Invoice Date", "Total Est. CR Amt.", "Total Items Requested"],
    rows.map((r) => [r.store, new Date(`${r.submitted}T13:45:00Z`), r.crNo, r.status, r.invoice, "6000001", new Date(`${r.invoiceDate}T00:00:00Z`), r.total, r.items]),
  );
}

export interface CreditItemIn {
  creditInvoiceNo: string;
  amount: number;
  item?: string;
  description?: string;
  status?: string;
  creditType?: string;
}
export function buildCreditItems(rows: CreditItemIn[]): Promise<Uint8Array> {
  return sheetFile(
    ["View Details", "Comments", "Status", "Approved Qty", "CR Qty", "Approved Amt", "Credit Invoice No.", "Item Description", "Item", "UOM", "Credit Type", "Est. Cr. Amt", "Total Qty", "Est. Tax", "Unit Price", "Open Qty"],
    rows.map((r) => ["", "", r.status ?? "Issued", 1, 1, r.amount, r.creditInvoiceNo, r.description ?? "Synthetic item", r.item ?? "100001", "EA", r.creditType ?? "", r.amount, 1, 0, r.amount, 0]),
  );
}

export interface PdfIn {
  invoiceNo: string;
  invoiceDate: string; // ISO; printed M/D/YYYY unpadded
  store: string; // printed zero padded to 5
  food: number;
  nonFood?: number;
  taxes?: number;
}
const fmt = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export async function buildInvoicePdf(o: PdfIn): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const p1 = pdf.addPage([612, 792]);
  const t = (p: typeof p1, s: string, x: number, y: number) => p.drawText(s, { x, y, size: 9, font });
  const padded = o.store.padStart(5, "0");
  const dt = new Date(`${o.invoiceDate}T00:00:00Z`);
  const us = `${dt.getUTCMonth() + 1}/${dt.getUTCDate()}/${dt.getUTCFullYear()}`;
  const nonFood = o.nonFood ?? 12.5;
  const taxes = o.taxes ?? 3.25;
  t(p1, "INVOICE", 270, 760);
  t(p1, "Domino's Pizza Distribution LLC", 50, 745);
  t(p1, BANNER, 400, 745);
  t(p1, "Invoice No:", 50, 720); t(p1, o.invoiceNo, 130, 720);
  t(p1, "Invoice Date:", 300, 720); t(p1, us, 380, 720);
  t(p1, "Customer Number:", 50, 705); t(p1, "9000001", 150, 705);
  t(p1, "Order No:", 300, 705); t(p1, "5000001", 380, 705);
  t(p1, "Payment Terms:", 50, 690); t(p1, "Net 7", 150, 690);
  t(p1, "Due Date:", 300, 690); t(p1, us, 380, 690);
  t(p1, `Domino's Store ${padded}`, 50, 670);
  ["Quantity", "Identifier", "Description", "UOM", "Unit Amt", "Net Amt"].forEach((h, i) => t(p1, h, 50 + i * 90, 640));
  for (let i = 0; i < 20; i++) {
    const y = 620 - i * 14;
    [String(i + 1), `10${i}00`, `Synthetic item ${i}`, "CS", "1.00", "1.00"].forEach((c, k) => t(p1, c, 50 + k * 90, y));
    if (i % 5 === 4) t(p1, "Sales/Use: 0.0000% State/County/City", 140, y - 7);
  }
  const p2 = pdf.addPage([612, 792]);
  t(p2, "Quantity  Identifier  Description  UOM  Unit Amt  Net Amt (continued)", 50, 760);
  t(p2, "1", 50, 740); t(p2, "200100", 140, 740); t(p2, "Synthetic item page two", 230, 740);
  t(p2, "Food SUBTOTAL:", 330, 700); t(p2, fmt(o.food), 480, 700);
  t(p2, "Non-Food", 330, 680);
  t(p2, fmt(nonFood), 480, 668);
  t(p2, "SUBTOTAL:", 330, 656);
  t(p2, "1", 50, 630); t(p2, "DC", 140, 630); t(p2, "Delivery Service Admin Fee", 230, 630); t(p2, "EA", 400, 630); t(p2, "5.00", 520, 630);
  t(p2, "TOTAL TAXES:", 330, 600); t(p2, fmt(taxes), 480, 600);
  t(p2, "TOTAL AMOUNT DUE:", 330, 585); t(p2, fmt(o.food + nonFood + 5 + taxes), 480, 585);
  t(p2, `Store:${padded} Route:0123 Weight:100.0`, 50, 40);
  return pdf.save();
}

async function main() {
  const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "generated");
  mkdirSync(out, { recursive: true });
  const w = (n: string, b: Uint8Array) => writeFileSync(path.join(out, n), b);
  const FD = "Food Delivery";
  w("worksheet-1001.xlsx", await buildWorksheet({
    store: "1001",
    food: [
      { description: FD, date: "2026-01-06", invoice: "MN0000101", amount: 1234.56 },
      { description: FD, date: "2026-01-08", invoice: "MN0000102", amount: 500 },
      { description: FD, date: "2026-01-13", invoice: "MN0000103", amount: 800 },
      { description: FD, date: "2026-01-13", invoice: "MN0000103", amount: 30 },
      { description: FD, date: "2026-01-15", invoice: "MN0000104", amount: 300.125 },
      { description: FD, date: "2026-01-17", invoice: "MN0000106", amount: 410 },
      { description: "Credit Memo", date: "2026-01-09", invoice: "MN0000201", amount: -100 },
      { description: "Credit Memo", date: "2026-01-10", invoice: "MN0000202", amount: -50 },
      { description: "Intra Store Transfer (Sell)", date: "2026-01-07", invoice: 1002, amount: -200 },
      { description: "Intra Store Transfer (Sell)", date: "2026-01-09", invoice: "1003", amount: -75 },
      { description: "Intra Store Transfer (Sell)", date: "2026-01-11", invoice: "1002.1", amount: -60 },
      { description: "Intra Store Transfer (Buy)", date: "2026-01-14", invoice: "1002", amount: -40 },
      { description: "Food Bought (Cash)", date: "2026-01-12", invoice: 7, amount: 25 },
    ],
    cola: [{ description: "Beverage Delivery", date: "2026-01-07", invoice: "100001", amount: 400 }],
  }));
  w("worksheet-1002.xlsx", await buildWorksheet({
    store: "1002",
    food: [
      { description: FD, date: "2026-01-07", invoice: "MN0000301", amount: 640.5 },
      { description: "Intra Store Transfer (Buy)", date: "2026-01-07", invoice: "1001", amount: 200 },
      { description: "Intra Store Transfer (Sell)", date: "2026-01-14", invoice: "1001", amount: -40 },
    ],
    cola: [
      { description: "Beverage Delivery", date: "2026-01-08", invoice: "100002", amount: 380 },
      { description: "Beverage Delivery", date: "2026-01-15", invoice: "100003", amount: 390 },
    ],
  }));
  w("orders.xlsx", await buildOrders([
    { date: "2026-01-06", store: "1001", invoice: "MN0000101" },
    { date: "2026-01-08", store: "1001", invoice: "MN0000102" },
    { date: "2026-01-13", store: "1001", invoice: "MN0000103" },
    { date: "2026-01-15", store: "1001", invoice: "MN0000105" },
    { date: "2026-01-16", store: "1001", invoice: "MN0000106" },
    { date: "2026-01-07", store: "1002", invoice: "MN0000301" },
  ]));
  w("credit-list.xlsx", await buildCreditList([
    { store: "01001", submitted: "2026-01-09", crNo: "700001", status: "Issued", invoice: "MN0000101", invoiceDate: "2026-01-06", total: 95, items: 2 },
    { store: "01001", submitted: "2026-01-10", crNo: "700002", status: "Issued", invoice: "MN0000102", invoiceDate: "2026-01-08", total: 50, items: 1 },
    { store: "01001", submitted: "2026-01-11", crNo: "700003", status: "Rejected", invoice: "MN0000103", invoiceDate: "2026-01-13", total: 20, items: 1 },
  ]));
  w("credit-items-MN0000201.xlsx", await buildCreditItems([
    { creditInvoiceNo: "MN0000201", amount: 80 },
    { creditInvoiceNo: "MN0000201", amount: 15, item: "DC", description: "Delivery Service Admin Fee", creditType: "Shortage" },
  ]));
  w("credit-items-MN0000202.xlsx", await buildCreditItems([{ creditInvoiceNo: "MN0000202", amount: 50 }]));
  const pdfs: PdfIn[] = [
    { invoiceNo: "MN0000101", invoiceDate: "2026-01-06", store: "1001", food: 1234.56 },
    { invoiceNo: "MN0000102", invoiceDate: "2026-01-08", store: "1001", food: 520 },
    { invoiceNo: "MN0000103", invoiceDate: "2026-01-13", store: "1001", food: 800 },
    { invoiceNo: "MN0000105", invoiceDate: "2026-01-15", store: "1001", food: 300.13 },
    { invoiceNo: "MN0000106", invoiceDate: "2026-01-16", store: "1001", food: 410 },
    { invoiceNo: "MN0000301", invoiceDate: "2026-01-07", store: "1002", food: 640.5 },
  ];
  for (const p of pdfs) w(`INV_MN_${p.invoiceNo}.pdf`, await buildInvoicePdf(p));
  console.log(`Fixtures written to ${out}`);
}

if (process.argv[1]?.endsWith("build-fixtures.ts")) void main();
