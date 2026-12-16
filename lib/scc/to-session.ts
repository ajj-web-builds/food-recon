// Hand a validated SccBundle to the existing checks. Pure, framework-free.
import type { CreditItemRow, SessionData, Worksheet } from "../types";
import type { SccBundle } from "./bundle";

/**
 * The bundle stores credit items as one flat list; the checks expect one list per Credit Request Items file.
 * One file holds one credit invoice, so group by credit invoice number (order of first appearance).
 */
export function groupCreditItems(items: CreditItemRow[]): CreditItemRow[][] {
  const groups = new Map<string, CreditItemRow[]>();
  for (const r of items) {
    const g = groups.get(r.creditInvoiceNo);
    if (g) g.push(r);
    else groups.set(r.creditInvoiceNo, [r]);
  }
  return [...groups.values()];
}

/** The SCC part of SessionData, the same shape manual upload produces. */
export function sccDataFromBundle(b: SccBundle): Pick<SessionData, "orders" | "invoices" | "creditList" | "creditItems"> {
  return {
    orders: b.orders.map((r) => ({ ...r })),
    invoices: b.invoices.map((r) => ({ ...r })),
    creditList: b.creditList.map((r) => ({ ...r })),
    creditItems: groupCreditItems(b.creditItems).map((g) => g.map((r) => ({ ...r }))),
  };
}

/** Bundle + worksheets (always from manual upload) = the SessionData that runChecks takes. */
export function sessionDataFromBundle(b: SccBundle, worksheets: Worksheet[]): SessionData {
  return { worksheets, ...sccDataFromBundle(b) };
}
