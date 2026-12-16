// Shared result model for all checks. Pure types; no framework or provider imports.
export type CheckStatus = "Matched" | "Flag" | "Needs review";
export type CheckType = "Food invoices" | "Credits" | "Transfers" | "Beverage" | "Cash" | "Worksheet lines";

export interface CheckResult {
  /** Stable within one run; used as the key for review progress. */
  key: string;
  status: CheckStatus;
  /** Stable machine-readable reason code, e.g. AMOUNT_DIFFERS. */
  code: string;
  /** Plain-English reason. */
  reason: string;
  checkType: CheckType;
  /** Where the comparison data came from, e.g. "SCC invoice PDF". */
  source: string;
  store: string;
  periodStart: string;
  periodEnd: string;
  date: string | null;
  invoice: string;
  worksheetAmount: number | null;
  sourceAmount: number | null;
  /** worksheetAmount - sourceAmount (cents-rounded); null when either side is missing. */
  difference: number | null;
  /** Extra lines for the expanded row (each worksheet line, both dates, etc.). */
  details: string[];
  /** Suggested counterpart, e.g. "MN0000105" for NOT_IN_SCC. */
  suggestion?: string;
}

export interface CheckOptions {
  /** Manual links: index of an items file (in data.creditItems) -> CR No. in the credit list. */
  creditLinks?: Record<number, string>;
}
