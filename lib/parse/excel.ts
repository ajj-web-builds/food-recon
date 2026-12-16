import type ExcelJS from "exceljs";
import type { ParseResult } from "../types";

export async function loadWorkbook(bytes: ArrayBuffer | Uint8Array): Promise<ExcelJS.Workbook> {
  // Dynamic import: exceljs is heavy and only needed once files are dropped.
  // The browser bundle: the default Node build pulls in unzipper and AWS modules that Turbopack cannot resolve.
  const mod = await import("exceljs/dist/exceljs.bare.min.js");
  const WorkbookCtor = (mod.default ?? mod).Workbook;
  const wb = new WorkbookCtor();
  await wb.xlsx.load((bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)) as unknown as ArrayBuffer);
  return wb;
}

export type Plain = string | number | boolean | Date | null;

/** Reduce any exceljs cell value (rich text, formula, hyperlink) to a plain value. */
export function plain(v: unknown): Plain {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v;
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (Array.isArray(o.richText)) return (o.richText as { text?: string }[]).map((r) => r.text ?? "").join("");
    if ("result" in o) return plain(o.result);
    if ("text" in o) return String(o.text);
    return null;
  }
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return v;
  return null;
}

export function text(v: unknown): string {
  const p = plain(v);
  if (p === null) return "";
  if (p instanceof Date) return p.toISOString();
  return String(p).trim();
}

export interface SheetCell {
  row: number;
  col: number;
  value: Plain;
}

/** All non-empty cells, with merged-cell followers removed (only the top-left cell of a merge is kept). */
export function readCells(ws: ExcelJS.Worksheet): SheetCell[] {
  const out: SheetCell[] = [];
  ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
      if (cell.isMerged && cell.master && cell.master.address !== cell.address) return;
      const value = plain(cell.value);
      if (value === null || (typeof value === "string" && value.trim() === "")) return;
      out.push({ row: rowNumber, col: colNumber, value });
    });
  });
  return out;
}

export interface HeaderTable {
  ws: ExcelJS.Worksheet;
  headerRow: number;
  /** lowercase header text -> column number */
  cols: Map<string, number>;
}

/** Find the first sheet (preferring "SAPUI5 Export") with a header row containing all required headers. */
export function findTable(wb: ExcelJS.Workbook, required: string[]): HeaderTable | null {
  const sheets = [...wb.worksheets].sort(
    (a, b) => Number(b.name === "SAPUI5 Export") - Number(a.name === "SAPUI5 Export"),
  );
  const want = required.map((r) => r.toLowerCase());
  for (const ws of sheets) {
    const last = Math.min(ws.rowCount, 15);
    for (let r = 1; r <= last; r++) {
      const cols = new Map<string, number>();
      ws.getRow(r).eachCell({ includeEmpty: false }, (cell, c) => {
        const t = text(cell.value).toLowerCase();
        if (t && !cols.has(t)) cols.set(t, c);
      });
      if (want.every((w) => cols.has(w))) return { ws, headerRow: r, cols };
    }
  }
  return null;
}

export function wrongType(what: string): ParseResult<never> {
  return { ok: false, error: { code: "WRONG_TYPE", message: `This does not look like a ${what}.` } };
}
