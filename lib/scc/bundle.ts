// SCC bundle: the contract between the pipeline that pulls the SCC Delivery Hub and this app.
// Framework-free (no React, no DOM, no Node imports) so the browser app and the Node CLI share it.
import type { CreditItemRow, CreditRequestRow, InvoicePdf, OrderRow, ParseResult } from "../types";
import { isoFromParts, normalizeStore } from "../util";

export const SCC_BUNDLE_VERSION = 1;

export interface SccBundle {
  version: 1;
  /** ISO 8601 timestamp (UTC, ends in Z) when the pipeline pulled the hub. */
  pulledAt: string;
  /** YYYY-MM-DD, period-to-date window start. */
  periodStart: string;
  /** YYYY-MM-DD, window end (usually the pull date). */
  periodEnd: string;
  /** Stores covered: normalized, sorted, unique. */
  stores: string[];
  orders: OrderRow[];
  invoices: InvoicePdf[];
  creditList: CreditRequestRow[];
  creditItems: CreditItemRow[];
  /** Parser warnings, plain English. */
  warnings: string[];
}

type Kind = "text" | "textOrNull" | "date" | "dateOrNull" | "number" | "numberOrNull";
/** One entry per field of T (the compiler enforces completeness). Key order is the canonical JSON order. */
type Spec<T> = { [K in keyof T]-?: Kind };

const ORDER_SPEC: Spec<OrderRow> = {
  orderDate: "dateOrNull",
  store: "text",
  orderStatus: "text",
  invoice: "text",
  salesOrder: "text",
  stockShortage: "text",
  scc: "text",
  totalDollars: "numberOrNull",
};
/** Additive fields: older bundles without them stay valid (the field is simply absent). */
const OPTIONAL_KEYS = new Set(["totalDollars"]);
const INVOICE_SPEC: Spec<InvoicePdf> = {
  invoiceNo: "text",
  invoiceDate: "date",
  store: "textOrNull",
  foodSubtotal: "number",
  nonFoodSubtotal: "numberOrNull",
  totalTaxes: "numberOrNull",
  totalDue: "numberOrNull",
};
const CREDIT_LIST_SPEC: Spec<CreditRequestRow> = {
  store: "text",
  submittedDate: "dateOrNull",
  crNo: "text",
  status: "text",
  invoice: "text",
  salesOrderNo: "text",
  invoiceDate: "dateOrNull",
  totalEstCrAmt: "numberOrNull",
  totalItemsRequested: "numberOrNull",
};
const CREDIT_ITEM_SPEC: Spec<CreditItemRow> = {
  status: "text",
  approvedQty: "numberOrNull",
  crQty: "numberOrNull",
  approvedAmt: "numberOrNull",
  creditInvoiceNo: "text",
  itemDescription: "text",
  item: "text",
  uom: "text",
  creditType: "text",
  estCrAmt: "numberOrNull",
  totalQty: "numberOrNull",
  estTax: "numberOrNull",
  unitPrice: "numberOrNull",
  openQty: "numberOrNull",
};

const TOP_LEVEL_KEYS = [
  "version",
  "pulledAt",
  "periodStart",
  "periodEnd",
  "stores",
  "orders",
  "invoices",
  "creditList",
  "creditItems",
  "warnings",
];
const MAX_ABS = 1e9;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export const isIsoDate = (v: unknown): v is string => {
  const m = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(v) : null;
  return m !== null && isoFromParts(Number(m[1]), Number(m[2]), Number(m[3])) === v;
};

export const isIsoTimestamp = (v: unknown): v is string => {
  const m = typeof v === "string" ? /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.exec(v) : null;
  return m !== null && isIsoDate(m[1]) && !Number.isNaN(Date.parse(v as string));
};

const isMoney = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= MAX_ABS;

type Fail = { ok: false; message: string };
const fail = (message: string): Fail => ({ ok: false, message });

function checkField(v: unknown, kind: Kind, path: string): string | null {
  if (v === undefined) return `${path} is missing`;
  const nullable = kind.endsWith("OrNull");
  if (v === null) return nullable ? null : `${path} must not be empty`;
  switch (kind) {
    case "text":
    case "textOrNull":
      return typeof v === "string" ? null : `${path} must be text`;
    case "date":
    case "dateOrNull":
      return isIsoDate(v) ? null : `${path} must be a date written YYYY-MM-DD`;
    default:
      return isMoney(v) ? null : `${path} must be a plain number`;
  }
}

function readRows<T>(v: unknown, spec: Spec<T>, name: string): { ok: true; value: T[] } | Fail {
  if (!Array.isArray(v)) return fail(`${name} must be a list`);
  const out: T[] = [];
  for (let i = 0; i < v.length; i++) {
    const row = v[i];
    const path = `${name}[${i}]`;
    if (!isObj(row)) return fail(`${path} must be an object`);
    const clean: Record<string, unknown> = {};
    for (const key of Object.keys(spec) as (keyof T & string)[]) {
      if (row[key] === undefined && OPTIONAL_KEYS.has(key)) continue;
      const err = checkField(row[key], spec[key], `${path}.${key}`);
      if (err) return fail(err);
      clean[key] = row[key];
    }
    out.push(clean as T);
  }
  return { ok: true, value: out };
}

function readStores(v: unknown): { ok: true; value: string[] } | Fail {
  if (!Array.isArray(v)) return fail("stores must be a list");
  for (let i = 0; i < v.length; i++) {
    const s = v[i];
    if (typeof s !== "string") return fail(`stores[${i}] must be text`);
    if (s === "" || normalizeStore(s) !== s) return fail(`stores[${i}] must be a store number without leading zeros`);
    if (i > 0 && compareStore(v[i - 1] as string, s) >= 0) return fail("stores must be sorted and have no duplicates");
  }
  return { ok: true, value: v.slice() as string[] };
}

const bad = (message: string): ParseResult<SccBundle> => ({ ok: false, error: { code: "INVALID_BUNDLE", message: `This SCC bundle is not valid: ${message}.` } });

/** Strictly validate an unknown value as an SccBundle. Never throws; nothing is returned unless every field passes. */
export function validateSccBundle(input: unknown): ParseResult<SccBundle> {
  try {
    if (!isObj(input)) return bad("it must be a JSON object");
    if (input.version !== SCC_BUNDLE_VERSION) {
      const got = input.version === undefined ? "no version" : `version ${typeof input.version === "string" || typeof input.version === "number" ? String(input.version).slice(0, 20) : "of the wrong type"}`;
      return {
        ok: false,
        error: { code: "BAD_VERSION", message: `This SCC bundle has ${got}, but this app reads version ${SCC_BUNDLE_VERSION}. Update the app or rebuild the bundle.` },
      };
    }
    for (const k of Object.keys(input)) {
      if (!TOP_LEVEL_KEYS.includes(k)) return bad(`unknown field “${k.slice(0, 40)}”`);
    }
    for (const k of ["pulledAt", "periodStart", "periodEnd", "stores", "orders", "invoices", "creditList", "creditItems"]) {
      if (input[k] === undefined) return bad(`${k} is missing`);
    }
    if (!isIsoTimestamp(input.pulledAt)) return bad("pulledAt must be a UTC time like 2026-01-19T12:02:00Z");
    if (!isIsoDate(input.periodStart)) return bad("periodStart must be a date written YYYY-MM-DD");
    if (!isIsoDate(input.periodEnd)) return bad("periodEnd must be a date written YYYY-MM-DD");
    if (input.periodStart > input.periodEnd) return bad("periodStart must not be after periodEnd");

    const stores = readStores(input.stores);
    if (!stores.ok) return bad(stores.message);
    const orders = readRows<OrderRow>(input.orders, ORDER_SPEC, "orders");
    if (!orders.ok) return bad(orders.message);
    const invoices = readRows<InvoicePdf>(input.invoices, INVOICE_SPEC, "invoices");
    if (!invoices.ok) return bad(invoices.message);
    const creditList = readRows<CreditRequestRow>(input.creditList, CREDIT_LIST_SPEC, "creditList");
    if (!creditList.ok) return bad(creditList.message);
    const creditItems = readRows<CreditItemRow>(input.creditItems, CREDIT_ITEM_SPEC, "creditItems");
    if (!creditItems.ok) return bad(creditItems.message);

    const w = input.warnings ?? [];
    if (!Array.isArray(w)) return bad("warnings must be a list");
    for (let i = 0; i < w.length; i++) if (typeof w[i] !== "string") return bad(`warnings[${i}] must be text`);

    return {
      ok: true,
      warnings: [],
      data: {
        version: SCC_BUNDLE_VERSION,
        pulledAt: input.pulledAt,
        periodStart: input.periodStart,
        periodEnd: input.periodEnd,
        stores: stores.value,
        orders: orders.value,
        invoices: invoices.value,
        creditList: creditList.value,
        creditItems: creditItems.value,
        warnings: w as string[],
      },
    };
  } catch {
    return bad("it could not be read");
  }
}

// ---- Building --------------------------------------------------------------------------------------------------

/** Plain-code-unit comparison: the same order on every machine and locale. */
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** Digit-only store numbers sort numerically ("999" before "1001"); anything else sorts as text after them. */
export function compareStore(a: string, b: string): number {
  return a.length - b.length || cmp(a, b);
}

export interface SccManifest {
  pulledAt: string;
  periodStart: string;
  periodEnd: string;
  /** Optional: derived from the data when absent. */
  stores?: string[];
}

export interface SccBuildInput {
  manifest: SccManifest;
  orders: OrderRow[];
  invoices: InvoicePdf[];
  creditList: CreditRequestRow[];
  /** Flat list: every credit item row from every Credit Request Items file. */
  creditItems: CreditItemRow[];
  warnings?: string[];
}

/** An ISO timestamp with Z or a UTC offset, normalized to UTC with a Z and no milliseconds; null when it is not one. */
export function normalizeTimestamp(v: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/.exec(v);
  if (!m || !isIsoDate(m[1])) return null;
  const ms = Date.parse(v);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** Validate the manifest the pipeline writes next to the raw files. Never throws. */
export function validateManifest(input: unknown): ParseResult<SccManifest> {
  const err = (message: string): ParseResult<SccManifest> => ({ ok: false, error: { code: "INVALID_MANIFEST", message: `manifest.json is not valid: ${message}.` } });
  if (!isObj(input)) return err("it must be a JSON object");
  // Unknown keys (periodLabel, orderDateRange, ...) are ignored on purpose: only the fields below are ever copied.
  const pulledAt = typeof input.pulledAt === "string" ? normalizeTimestamp(input.pulledAt) : null;
  if (!pulledAt) return err("pulledAt must be a time like 2026-01-19T12:02:00Z (a UTC offset such as -06:00 is also fine)");
  if (!isIsoDate(input.periodStart)) return err("periodStart must be a date written YYYY-MM-DD");
  if (!isIsoDate(input.periodEnd)) return err("periodEnd must be a date written YYYY-MM-DD");
  if (input.periodStart > input.periodEnd) return err("periodStart must not be after periodEnd");
  const m: SccManifest = { pulledAt, periodStart: input.periodStart, periodEnd: input.periodEnd };
  if (input.stores !== undefined) {
    if (!Array.isArray(input.stores)) return err("stores must be a list of store numbers");
    // Strings, or objects that carry a "store" field. Nothing else on the object (DM names, counts) is read.
    const nums: string[] = [];
    for (const s of input.stores) {
      const v = isObj(s) ? s.store : s;
      if ((typeof v !== "string" && typeof v !== "number") || String(v).trim() === "") return err("stores must be a list of store numbers");
      nums.push(String(v).trim());
    }
    if (nums.length > 0) m.stores = nums;
  }
  return { ok: true, data: m, warnings: [] };
}

function pick<T>(row: T, spec: Spec<T>): T {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(spec)) {
    const v = (row as Record<string, unknown>)[k];
    if (v === undefined && OPTIONAL_KEYS.has(k)) continue;
    out[k] = v;
  }
  return out as T;
}

/** Keep the first row per natural key, then sort by that key. Fields are copied in canonical order. */
function dedupeSort<T>(rows: T[], spec: Spec<T>, key: (r: T) => string[]): T[] {
  const seen = new Map<string, T>();
  for (const r of rows) {
    const k = JSON.stringify(key(r));
    if (!seen.has(k)) seen.set(k, pick(r, spec));
  }
  return [...seen.entries()]
    .sort(([a], [b]) => cmp(a, b))
    .map(([, r]) => r);
}

/** Pure: parsed files plus manifest in, a deterministic bundle out (same input, same bytes). */
export function buildSccBundle(input: SccBuildInput): SccBundle {
  const { manifest } = input;
  const orders = dedupeSort(input.orders, ORDER_SPEC, (r) => (r.invoice ? [r.invoice, r.store] : ["", r.store, r.salesOrder]));
  const invoices = dedupeSort(input.invoices, INVOICE_SPEC, (r) => [r.invoiceNo]);
  const creditList = dedupeSort(input.creditList, CREDIT_LIST_SPEC, (r) => [r.crNo]);
  const creditItems = dedupeSort(input.creditItems, CREDIT_ITEM_SPEC, (r) => [r.creditInvoiceNo, r.item]);

  const raw =
    manifest.stores ??
    [
      ...orders.map((r) => r.store),
      ...invoices.map((r) => r.store ?? ""),
      ...creditList.map((r) => r.store),
    ];
  const stores = [...new Set(raw.map(normalizeStore).filter((s) => s !== ""))].sort(compareStore);

  return {
    version: SCC_BUNDLE_VERSION,
    pulledAt: manifest.pulledAt,
    periodStart: manifest.periodStart,
    periodEnd: manifest.periodEnd,
    stores,
    orders,
    invoices,
    creditList,
    creditItems,
    warnings: capWarnings([...new Set(input.warnings ?? [])].sort(cmp)),
  };
}

export const MAX_WARNINGS = 100;

/** At most MAX_WARNINGS entries; when cut, the last one says how many more there were. */
function capWarnings(w: string[]): string[] {
  return w.length <= MAX_WARNINGS ? w : [...w.slice(0, MAX_WARNINGS - 1), `and ${w.length - (MAX_WARNINGS - 1)} more`];
}
