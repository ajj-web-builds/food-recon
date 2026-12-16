import type ExcelJS from "exceljs";
import type { CreditItemRow, CreditRequestRow, ParseResult } from "../types";
import { normalizeStore, toIsoDate, toNumber } from "../util";
import { findTable, loadWorkbook, plain, text, wrongType } from "./excel";

const LIST_REQUIRED = ["Store ID", "CR No.", "Status", "Invoice", "Total Est. CR Amt.", "Total Items Requested"];
const ITEMS_REQUIRED = ["Status", "Approved Amt", "Credit Invoice No.", "Item Description", "Item"];

const unreadable = { ok: false, error: { code: "UNREADABLE", message: "This file could not be read as an Excel workbook." } } as const;

export async function parseCreditList(bytes: ArrayBuffer | Uint8Array): Promise<ParseResult<CreditRequestRow[]>> {
  try {
    return parseCreditListFromWorkbook(await loadWorkbook(bytes));
  } catch {
    return unreadable;
  }
}

export async function parseCreditItems(bytes: ArrayBuffer | Uint8Array): Promise<ParseResult<CreditItemRow[]>> {
  try {
    return parseCreditItemsFromWorkbook(await loadWorkbook(bytes));
  } catch {
    return unreadable;
  }
}

function dateOf(v: unknown): string | null {
  const p = plain(v);
  return p instanceof Date ? toIsoDate(p) : toIsoDate(text(v));
}

export function parseCreditListFromWorkbook(wb: ExcelJS.Workbook): ParseResult<CreditRequestRow[]> {
  const t = findTable(wb, LIST_REQUIRED);
  if (!t) return wrongType("SCC Credit Request list");
  const warnings: string[] = [];
  const rows: CreditRequestRow[] = [];
  const get = (row: ExcelJS.Row, n: string) => {
    const c = t.cols.get(n.toLowerCase());
    return c ? row.getCell(c).value : null;
  };
  for (let r = t.headerRow + 1; r <= t.ws.rowCount; r++) {
    const row = t.ws.getRow(r);
    const crNo = text(get(row, "CR No."));
    if (!crNo && !text(get(row, "Store ID"))) continue;
    if (!crNo) {
      warnings.push(`Row ${r}: missing CR No.`);
      continue;
    }
    rows.push({
      store: normalizeStore(text(get(row, "Store ID"))),
      submittedDate: dateOf(get(row, "CR Submitted Date")),
      crNo,
      status: text(get(row, "Status")),
      invoice: text(get(row, "Invoice")),
      salesOrderNo: text(get(row, "Sales Order No.")),
      invoiceDate: dateOf(get(row, "Invoice Date")),
      totalEstCrAmt: toNumber(plain(get(row, "Total Est. CR Amt."))),
      totalItemsRequested: toNumber(plain(get(row, "Total Items Requested"))),
    });
  }
  return { ok: true, data: rows, warnings };
}

export function parseCreditItemsFromWorkbook(wb: ExcelJS.Workbook): ParseResult<CreditItemRow[]> {
  const t = findTable(wb, ITEMS_REQUIRED);
  if (!t) return wrongType("SCC Credit Request Items export");
  const rows: CreditItemRow[] = [];
  const get = (row: ExcelJS.Row, n: string) => {
    const c = t.cols.get(n.toLowerCase());
    return c ? row.getCell(c).value : null;
  };
  const num = (row: ExcelJS.Row, n: string) => toNumber(plain(get(row, n)));
  for (let r = t.headerRow + 1; r <= t.ws.rowCount; r++) {
    const row = t.ws.getRow(r);
    const creditInvoiceNo = text(get(row, "Credit Invoice No."));
    const item = text(get(row, "Item"));
    if (!creditInvoiceNo && !item && !text(get(row, "Item Description"))) continue;
    rows.push({
      status: text(get(row, "Status")),
      approvedQty: num(row, "Approved Qty"),
      crQty: num(row, "CR Qty"),
      approvedAmt: num(row, "Approved Amt"),
      creditInvoiceNo,
      itemDescription: text(get(row, "Item Description")),
      item,
      uom: text(get(row, "UOM")),
      creditType: text(get(row, "Credit Type")),
      estCrAmt: num(row, "Est. Cr. Amt"),
      totalQty: num(row, "Total Qty"),
      estTax: num(row, "Est. Tax"),
      unitPrice: num(row, "Unit Price"),
      openQty: num(row, "Open Qty"),
    });
  }
  return { ok: true, data: rows, warnings: [] };
}
