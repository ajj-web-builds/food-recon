import type ExcelJS from "exceljs";
import type { OrderRow, ParseResult } from "../types";
import { normalizeStore, toIsoDate } from "../util";
import { findTable, loadWorkbook, text, wrongType } from "./excel";

const REQUIRED = ["Order Date", "Store", "Order Status", "Invoice", "Sales Order"];

export async function parseOrders(bytes: ArrayBuffer | Uint8Array): Promise<ParseResult<OrderRow[]>> {
  try {
    return parseOrdersFromWorkbook(await loadWorkbook(bytes));
  } catch {
    return { ok: false, error: { code: "UNREADABLE", message: "This file could not be read as an Excel workbook." } };
  }
}

export function parseOrdersFromWorkbook(wb: ExcelJS.Workbook): ParseResult<OrderRow[]> {
  const t = findTable(wb, REQUIRED);
  if (!t) return wrongType("SCC My Orders export");
  const col = (n: string) => t.cols.get(n.toLowerCase());
  const get = (row: ExcelJS.Row, n: string) => {
    const c = col(n);
    return c ? row.getCell(c).value : null;
  };
  const rows: OrderRow[] = [];
  const seen = new Set<string>();
  const warnings: string[] = [];
  for (let r = t.headerRow + 1; r <= t.ws.rowCount; r++) {
    const row = t.ws.getRow(r);
    const invoice = text(get(row, "Invoice"));
    if (!invoice && !text(get(row, "Store"))) continue;
    const rawDate = get(row, "Order Date");
    const orderDate = toIsoDate(rawDate instanceof Date ? rawDate : text(rawDate));
    if (!orderDate) warnings.push(`Row ${r}: Order Date not readable`);
    const item: OrderRow = {
      orderDate,
      store: normalizeStore(text(get(row, "Store"))),
      orderStatus: text(get(row, "Order Status")),
      invoice,
      salesOrder: text(get(row, "Sales Order")),
      stockShortage: text(get(row, "Order Stock Shortage")),
      scc: text(get(row, "SCC")),
    };
    const key = JSON.stringify(item);
    if (seen.has(key)) continue; // exact duplicate rows are ignored
    seen.add(key);
    rows.push(item);
  }
  return { ok: true, data: rows, warnings };
}
