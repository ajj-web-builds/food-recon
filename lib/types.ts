// Shared, framework-free types. Dates are ISO strings (YYYY-MM-DD); money is a number in dollars.

export type ParseError = { code: string; message: string };
export type ParseResult<T> =
  | { ok: true; data: T; warnings: string[] }
  | { ok: false; error: ParseError };

export type FileKind = "worksheet" | "orders" | "invoice-pdf" | "credit-list" | "credit-items";

export type FoodLineKind =
  | "food-delivery"
  | "credit-memo"
  | "transfer-sell"
  | "transfer-buy"
  | "food-cash"
  | "beverage-delivery"
  | "unknown";

export interface WorksheetLine {
  table: "food" | "cola";
  kind: FoodLineKind;
  description: string;
  date: string | null;
  /** Always a trimmed string (numbers converted). */
  invoice: string;
  /** Raw value as stored (3-4 decimals preserved). Round to cents only for comparison. */
  amount: number | null;
  /** 1-based sheet row of the top of the entry (for display). */
  row: number;
  /** Parse problems on this line, in plain English. */
  issues: string[];
}

export interface WorksheetSummary {
  beginningFoodInventory: number | null;
  totalFoodBought: number | null;
  totalFoodSold: number | null;
  endingFoodInventory: number | null;
  totalFoodUsed: number | null;
  totalFoodAndColaUsed: number | null;
  beginningColaInventory: number | null;
  totalColaBought: number | null;
  totalColaSold: number | null;
  endingColaInventory: number | null;
  totalColaUsed: number | null;
}

export interface Worksheet {
  store: string;
  beginDate: string;
  endDate: string;
  summary: WorksheetSummary;
  lines: WorksheetLine[];
}

export interface OrderRow {
  orderDate: string | null;
  store: string;
  orderStatus: string;
  invoice: string;
  salesOrder: string;
  stockShortage: string;
  scc: string;
  /** Total $ from my_orders_totals.json (SCC bundle only; the My Orders export has no total). Absent or null when unknown. */
  totalDollars?: number | null;
}

export interface InvoicePdf {
  invoiceNo: string;
  invoiceDate: string;
  store: string | null;
  foodSubtotal: number;
  nonFoodSubtotal: number | null;
  totalTaxes: number | null;
  totalDue: number | null;
}

export interface CreditRequestRow {
  store: string;
  submittedDate: string | null;
  crNo: string;
  status: string;
  invoice: string;
  salesOrderNo: string;
  invoiceDate: string | null;
  totalEstCrAmt: number | null;
  totalItemsRequested: number | null;
}

export interface CreditItemRow {
  status: string;
  approvedQty: number | null;
  crQty: number | null;
  approvedAmt: number | null;
  creditInvoiceNo: string;
  itemDescription: string;
  item: string;
  uom: string;
  /** "" when empty, otherwise e.g. "Shortage". */
  creditType: string;
  estCrAmt: number | null;
  totalQty: number | null;
  estTax: number | null;
  unitPrice: number | null;
  openQty: number | null;
}

export type ParsedFile =
  | { kind: "worksheet"; data: Worksheet; warnings: string[] }
  | { kind: "orders"; data: OrderRow[]; warnings: string[] }
  | { kind: "invoice-pdf"; data: InvoicePdf; warnings: string[] }
  | { kind: "credit-list"; data: CreditRequestRow[]; warnings: string[] }
  | { kind: "credit-items"; data: CreditItemRow[]; warnings: string[] }
  | { kind: "unknown"; message: string }
  | { kind: "error"; message: string };

/** Parsed, normalized data a session holds (never raw files). */
export interface SessionData {
  worksheets: Worksheet[];
  orders: OrderRow[];
  invoices: InvoicePdf[];
  creditList: CreditRequestRow[];
  creditItems: CreditItemRow[][];
}

export interface ReviewProgress {
  /** key = stable result key; value = reviewed flag + optional note */
  reviews: Record<string, { reviewed: boolean; resolved?: boolean; note?: string }>;
  storeDone: Record<string, boolean>;
}

/** What a DM can correct on a line (issue #8, AC-11). "store" is a transfer's counterpart store; "adjustment" marks a known adjustment. */
export type CorrectionField = "amount" | "date" | "invoice" | "store" | "adjustment";

export type CorrectionTarget =
  /** A worksheet line, by store, period and position in that worksheet's lines. */
  | { type: "worksheet-line"; store: string; periodStart: string; index: number }
  /** An SCC invoice, by invoice number (its PDF and My Orders rows). */
  | { type: "scc-invoice"; invoice: string };

export type CorrectionValue = string | number | null;

/** An override saved in the session. The source data is never changed; corrections are applied on top of it. */
export interface Correction {
  id: string;
  target: CorrectionTarget;
  field: CorrectionField;
  /** The value before this correction (null for a known adjustment). */
  original: CorrectionValue;
  /** The corrected value (null for a known adjustment). */
  value: CorrectionValue;
  reason: string;
  /** ISO timestamp. */
  at: string;
  /** Other stores whose results changed because of this correction. */
  affectedStores: string[];
  /** Engine result keys a known adjustment marked as resolved, so undo can clear them again. */
  resultKeys: string[];
  /** The store view the correction was made from; it owns the log entry even when no results changed. */
  store?: string;
}

// Version stays 1: `corrections` is an optional field, so older sessions without it load unchanged.
export const SESSION_VERSION = 1;

export interface Session {
  version: number;
  id: string;
  name: string;
  savedAt: string;
  data: SessionData;
  progress: ReviewProgress;
  /** Manual credit links: credit items file key (its credit invoice numbers) -> CR No. */
  creditLinks?: Record<string, string>;
  /** Corrections log (AC-11, AC-13). Absent in sessions saved before corrections existed. */
  corrections?: Correction[];
}
