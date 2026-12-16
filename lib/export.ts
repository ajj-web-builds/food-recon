// Pure export/import helpers: CSV of flags and JSON session files. No DOM, no storage.
import type { CheckResult } from "./checks";
import { cleanCorrections } from "./corrections";
import { NOTE_MAX } from "./review";
import type {
  CreditItemRow,
  CreditRequestRow,
  FoodLineKind,
  InvoicePdf,
  OrderRow,
  ReviewProgress,
  Session,
  SessionData,
  Worksheet,
  WorksheetLine,
  WorksheetSummary,
} from "./types";
import { SESSION_VERSION } from "./types";
import { round2 } from "./util";

export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

const HEADERS = [
  "Status",
  "Reason code",
  "Reason",
  "Check type",
  "Source",
  "Store",
  "Period start",
  "Period end",
  "Date",
  "Invoice",
  "Worksheet amount",
  "Source amount",
  "Difference",
  "Reviewed",
  "Resolved",
  "Note",
];

/** Text cells starting with = + - @ (or tab/CR) get a leading apostrophe so spreadsheets never run them as formulas. */
function cell(v: string): string {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
const amount = (n: number | null) => (n === null ? "" : round2(n).toFixed(2));

/**
 * CSV (CRLF) of every result with status "Flag" or "Needs review", including review state and notes.
 * Pass `groupId` ("store|periodStart") to export one store and period only; omit it for all stores.
 */
export function flagsToCsv(results: CheckResult[], progress: ReviewProgress, groupId?: string): string {
  const rows = results
    .filter((r) => r.status !== "Matched" && (groupId === undefined || `${r.store}|${r.periodStart}` === groupId))
    .map((r) => {
      const rv = progress.reviews[r.key];
      return [
        cell(r.status),
        cell(r.code),
        cell(r.reason),
        cell(r.checkType),
        cell(r.source),
        cell(r.store),
        cell(r.periodStart),
        cell(r.periodEnd),
        cell(r.date ?? ""),
        cell(r.invoice),
        amount(r.worksheetAmount),
        amount(r.sourceAmount),
        amount(r.difference),
        rv?.reviewed ? "Yes" : "No",
        rv?.resolved ? "Yes" : "No",
        cell(rv?.note ?? ""),
      ].join(",");
    });
  return [HEADERS.join(","), ...rows].join("\r\n") + "\r\n";
}

export function sessionToJson(s: Session): string {
  return JSON.stringify(s, null, 2);
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

// Strict validators: each returns a clean copy of the field or throws Bad naming the section.
class Bad extends Error {}
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const STR_MAX = 2000;
const str = (v: unknown, where: string): string => {
  if (typeof v !== "string") throw new Bad(where);
  return v.slice(0, STR_MAX);
};
const num = (v: unknown, where: string): number => {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new Bad(where);
  return v;
};
const numN = (v: unknown, where: string): number | null => (v === null || v === undefined ? null : num(v, where));
const iso = (v: unknown, where: string): string => {
  if (typeof v !== "string" || !ISO.test(v) || Number.isNaN(Date.parse(v))) throw new Bad(where);
  return v;
};
const isoN = (v: unknown, where: string): string | null => (v === null || v === undefined ? null : iso(v, where));
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], where: string): T => {
  if (typeof v !== "string" || !allowed.includes(v as T)) throw new Bad(where);
  return v as T;
};
const rec = (v: unknown, where: string): Record<string, unknown> => {
  if (!isObj(v)) throw new Bad(where);
  return v;
};
const list = (v: unknown, where: string): unknown[] => {
  if (!Array.isArray(v)) throw new Bad(where);
  return v;
};

const LINE_KINDS: readonly FoodLineKind[] = [
  "food-delivery", "credit-memo", "transfer-sell", "transfer-buy", "food-cash", "beverage-delivery", "unknown",
];
const SUMMARY_KEYS: (keyof WorksheetSummary)[] = [
  "beginningFoodInventory", "totalFoodBought", "totalFoodSold", "endingFoodInventory", "totalFoodUsed", "totalFoodAndColaUsed",
  "beginningColaInventory", "totalColaBought", "totalColaSold", "endingColaInventory", "totalColaUsed",
];

function cleanWorksheet(v: unknown): Worksheet {
  const w = rec(v, "worksheet");
  const s = rec(w.summary, "worksheet summary");
  const summary = Object.fromEntries(SUMMARY_KEYS.map((k) => [k, numN(s[k], "worksheet summary")])) as unknown as WorksheetSummary;
  return {
    store: str(w.store, "worksheet store"),
    beginDate: iso(w.beginDate, "worksheet begin date"),
    endDate: iso(w.endDate, "worksheet end date"),
    summary,
    lines: list(w.lines, "worksheet lines").map((x): WorksheetLine => {
      const l = rec(x, "worksheet line");
      return {
        table: oneOf(l.table, ["food", "cola"] as const, "line table"),
        kind: oneOf(l.kind, LINE_KINDS, "line kind"),
        description: str(l.description, "line description"),
        date: isoN(l.date, "line date"),
        invoice: str(l.invoice, "line invoice"),
        amount: numN(l.amount, "line amount"),
        row: num(l.row, "line row"),
        issues: list(l.issues ?? [], "line issues").map((i) => str(i, "line issues")),
      };
    }),
  };
}

function cleanData(d: Record<string, unknown>): SessionData {
  return {
    worksheets: list(d.worksheets, "worksheets").map(cleanWorksheet),
    orders: list(d.orders, "orders").map((x): OrderRow => {
      const o = rec(x, "order");
      return {
        orderDate: isoN(o.orderDate, "order date"),
        store: str(o.store, "order store"),
        orderStatus: str(o.orderStatus, "order status"),
        invoice: str(o.invoice, "order invoice"),
        salesOrder: str(o.salesOrder, "order sales order"),
        stockShortage: str(o.stockShortage, "order stock shortage"),
        scc: str(o.scc, "order scc"),
      };
    }),
    invoices: list(d.invoices, "invoices").map((x): InvoicePdf => {
      const i = rec(x, "invoice");
      return {
        invoiceNo: str(i.invoiceNo, "invoice number"),
        invoiceDate: iso(i.invoiceDate, "invoice date"),
        store: i.store === null || i.store === undefined ? null : str(i.store, "invoice store"),
        foodSubtotal: num(i.foodSubtotal, "invoice subtotal"),
        nonFoodSubtotal: numN(i.nonFoodSubtotal, "invoice subtotal"),
        totalTaxes: numN(i.totalTaxes, "invoice taxes"),
        totalDue: numN(i.totalDue, "invoice total"),
      };
    }),
    creditList: list(d.creditList, "credit list").map((x): CreditRequestRow => {
      const c = rec(x, "credit request");
      return {
        store: str(c.store, "credit store"),
        submittedDate: isoN(c.submittedDate, "credit date"),
        crNo: str(c.crNo, "credit number"),
        status: str(c.status, "credit status"),
        invoice: str(c.invoice, "credit invoice"),
        salesOrderNo: str(c.salesOrderNo, "credit sales order"),
        invoiceDate: isoN(c.invoiceDate, "credit invoice date"),
        totalEstCrAmt: numN(c.totalEstCrAmt, "credit amount"),
        totalItemsRequested: numN(c.totalItemsRequested, "credit item count"),
      };
    }),
    creditItems: list(d.creditItems, "credit items").map((file) =>
      list(file, "credit items").map((x): CreditItemRow => {
        const r = rec(x, "credit item");
        return {
          status: str(r.status, "credit item status"),
          approvedQty: numN(r.approvedQty, "credit item qty"),
          crQty: numN(r.crQty, "credit item qty"),
          approvedAmt: numN(r.approvedAmt, "credit item amount"),
          creditInvoiceNo: str(r.creditInvoiceNo, "credit item invoice"),
          itemDescription: str(r.itemDescription, "credit item description"),
          item: str(r.item, "credit item"),
          uom: str(r.uom, "credit item unit"),
          creditType: str(r.creditType ?? "", "credit item type"),
          estCrAmt: numN(r.estCrAmt, "credit item amount"),
          totalQty: numN(r.totalQty, "credit item qty"),
          estTax: numN(r.estTax, "credit item tax"),
          unitPrice: numN(r.unitPrice, "credit item price"),
          openQty: numN(r.openQty, "credit item qty"),
        };
      }),
    ),
  };
}

function cleanLinks(raw: unknown): Record<string, string> {
  if (!isObj(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw)
      .filter((e): e is [string, string] => typeof e[1] === "string" && e[1] !== "")
      .map(([k, v]): [string, string] => [k.slice(0, 500), v.slice(0, 100)]),
  );
}

export type ImportResult = { ok: true; session: Session } | { ok: false; message: string };

function cleanProgress(raw: unknown): ReviewProgress {
  const out: ReviewProgress = { reviews: {}, storeDone: {} };
  if (!isObj(raw)) return out;
  if (isObj(raw.reviews)) {
    out.reviews = Object.fromEntries(
      Object.entries(raw.reviews)
        .filter(([, v]) => isObj(v))
        .map(([k, v]): [string, ReviewProgress["reviews"][string]] => {
          const o = v as Record<string, unknown>;
          const note = typeof o.note === "string" ? o.note.slice(0, NOTE_MAX) : "";
          return [k, { reviewed: o.reviewed === true, resolved: o.resolved === true, ...(note ? { note } : {}) }];
        }),
    );
  }
  if (isObj(raw.storeDone)) {
    out.storeDone = Object.fromEntries(
      Object.entries(raw.storeDone)
        .filter(([, v]) => v === true)
        .map(([k]): [string, boolean] => [k, true]),
    );
  }
  return out;
}

/** Validate an imported session file. Never throws; unknown fields are dropped. */
export function parseSessionJson(text: string): ImportResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, message: "This file is not valid JSON." };
  }
  if (!isObj(raw)) return { ok: false, message: "This file is not a Food Recon session." };
  if (raw.version !== SESSION_VERSION) return { ok: false, message: "This session file is from a different version and cannot be opened." };
  const d = raw.data;
  if (!isObj(d)) return { ok: false, message: "The session file has no data." };
  let data: SessionData;
  try {
    data = cleanData(d);
  } catch (e) {
    return { ok: false, message: `The session file is damaged (${e instanceof Bad ? e.message : "data"}).` };
  }
  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 100) : "Imported session";
  return {
    ok: true,
    session: {
      version: SESSION_VERSION,
      id: typeof raw.id === "string" ? raw.id.slice(0, 80) : "",
      name,
      savedAt: typeof raw.savedAt === "string" ? raw.savedAt : new Date().toISOString(),
      data,
      progress: cleanProgress(raw.progress),
      creditLinks: cleanLinks(raw.creditLinks),
      corrections: cleanCorrections(raw.corrections),
    },
  };
}
