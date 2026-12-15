import type ExcelJS from "exceljs";
import type { FoodLineKind, ParseResult, Worksheet, WorksheetLine, WorksheetSummary } from "../types";
import { normalizeStore, parseUsDate, toIsoDate, toNumber } from "../util";
import { loadWorkbook, readCells, wrongType, type SheetCell } from "./excel";

const SUMMARY_LABELS: Record<string, keyof WorksheetSummary> = {
  "beginning food inventory": "beginningFoodInventory",
  "total food bought": "totalFoodBought",
  "total food sold": "totalFoodSold",
  "ending food inventory": "endingFoodInventory",
  "total food used": "totalFoodUsed",
  "total food & cola used": "totalFoodAndColaUsed",
  "beginning cola inventory": "beginningColaInventory",
  "total cola bought": "totalColaBought",
  "total cola sold": "totalColaSold",
  "ending cola inventory": "endingColaInventory",
  "total cola used": "totalColaUsed",
};

const FOOD_KINDS: Record<string, FoodLineKind> = {
  "food delivery": "food-delivery",
  "credit memo": "credit-memo",
  "intra store transfer (sell)": "transfer-sell",
  "intra store transfer (buy)": "transfer-buy",
  "food bought (cash)": "food-cash",
};
const COLA_KINDS: Record<string, FoodLineKind> = { "beverage delivery": "beverage-delivery" };

const COLUMNS = ["description", "date", "invoice", "amount"] as const;
type Column = (typeof COLUMNS)[number];

const label = (c: SheetCell) => (typeof c.value === "string" ? c.value.trim() : "");
const norm = (s: string) => s.toLowerCase().replace(/:$/, "").replace(/\s+/g, " ").trim();

export async function parseWorksheet(bytes: ArrayBuffer | Uint8Array): Promise<ParseResult<Worksheet>> {
  try {
    return parseWorksheetFromWorkbook(await loadWorkbook(bytes));
  } catch {
    return { ok: false, error: { code: "UNREADABLE", message: "This file could not be read as an Excel workbook." } };
  }
}

export function parseWorksheetFromWorkbook(wb: ExcelJS.Workbook): ParseResult<Worksheet> {
  for (const ws of wb.worksheets) {
    const cells = readCells(ws);
    if (cells.some((c) => /food worksheet report/i.test(label(c)))) return parseSheet(cells);
  }
  return wrongType("Food Worksheet Report");
}

function parseSheet(cells: SheetCell[]): ParseResult<Worksheet> {
  const warnings: string[] = [];
  const fail = (code: string, message: string): ParseResult<Worksheet> => ({ ok: false, error: { code, message } });

  let store = "";
  let begin: string | null = null;
  let end: string | null = null;
  for (const c of cells) {
    const t = label(c);
    let m: RegExpExecArray | null;
    if (!store && (m = /^Store:\s*(\d+)/i.exec(t))) store = normalizeStore(m[1]);
    else if (!begin && (m = /^Begin Date:\s*(\S+)/i.exec(t))) begin = parseUsDate(m[1]);
    else if (!end && (m = /^End Date:\s*(\S+)/i.exec(t))) end = parseUsDate(m[1]);
  }
  if (!store) return fail("NO_STORE", "The worksheet has no “Store: NNNN” cell.");
  if (!begin || !end) return fail("NO_PERIOD", "The worksheet has no readable Begin Date / End Date.");

  // Summary block: label cell, value = next cell to the right in the same row (unless that is another label).
  const summary = Object.fromEntries(Object.values(SUMMARY_LABELS).map((k) => [k, null])) as unknown as WorksheetSummary;
  for (const c of cells) {
    const key = SUMMARY_LABELS[norm(label(c))];
    if (!key) continue;
    const right = cells.filter((o) => o.row === c.row && o.col > c.col).sort((a, b) => a.col - b.col)[0];
    if (right && !SUMMARY_LABELS[norm(label(right))]) summary[key] = toNumber(right.value);
  }

  const notesRow = Math.min(...cells.filter((c) => /^NOTES:/i.test(label(c))).map((c) => c.row), Infinity);
  const foodTitle = cells.find((c) => norm(label(c)) === "food costs");
  const colaTitle = cells.find((c) => norm(label(c)) === "cola costs");
  if (!foodTitle) return fail("NO_FOOD_TABLE", "The worksheet has no “Food Costs” section.");
  const colaBoundary = colaTitle ? colaTitle.col : Infinity;

  const headerRow = Math.min(
    ...cells.filter((c) => c.row >= foodTitle.row && norm(label(c)) === "description").map((c) => c.row),
    Infinity,
  );
  if (!Number.isFinite(headerRow)) return fail("NO_HEADERS", "The worksheet has no Description / Date / Invoice / Amount header row.");

  const headers = cells.filter((c) => c.row === headerRow && (COLUMNS as readonly string[]).includes(norm(label(c))));
  const side = (isCola: boolean) =>
    headers.filter((h) => (h.col >= colaBoundary) === isCola).map((h) => ({ col: h.col, name: norm(label(h)) as Column }));
  const foodHeaders = side(false);
  const colaHeaders = side(true);

  const lines: WorksheetLine[] = [];
  const build = (isCola: boolean, hdrs: { col: number; name: Column }[]) => {
    if (hdrs.length === 0) return;
    const byRow = new Map<number, Partial<Record<Column, SheetCell>>>();
    for (const c of cells) {
      if (c.row <= headerRow || c.row >= notesRow) continue;
      if ((c.col >= colaBoundary) !== isCola) continue;
      const nearest = hdrs.reduce((a, b) => (Math.abs(b.col - c.col) < Math.abs(a.col - c.col) ? b : a));
      const rowMap = byRow.get(c.row) ?? {};
      if (!rowMap[nearest.name]) rowMap[nearest.name] = c;
      byRow.set(c.row, rowMap);
    }
    for (const [row, r] of [...byRow].sort((a, b) => a[0] - b[0])) {
      if (!r.description) continue;
      const description = String(r.description.value).trim();
      const kinds = isCola ? COLA_KINDS : FOOD_KINDS;
      const issues: string[] = [];
      const kind = kinds[description.toLowerCase()] ?? "unknown";
      if (kind === "unknown") issues.push("Needs review: unknown line type");
      const date = r.date ? toIsoDate(r.date.value) : null;
      if (!date) issues.push("Date missing or not readable");
      const invoiceRaw = r.invoice?.value;
      const invoice = invoiceRaw === undefined || invoiceRaw === null ? "" : String(invoiceRaw).trim();
      const amount = r.amount ? toNumber(r.amount.value) : null;
      if (amount === null) issues.push("Amount missing or not a number");
      lines.push({ table: isCola ? "cola" : "food", kind, description, date, invoice, amount, row, issues });
    }
  };
  build(false, foodHeaders);
  build(true, colaHeaders);
  if (!colaTitle) warnings.push("No “Cola Costs” section found.");

  return { ok: true, data: { store, beginDate: begin, endDate: end, summary, lines }, warnings };
}
