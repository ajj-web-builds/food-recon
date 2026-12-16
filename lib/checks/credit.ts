import type { CreditItemRow, CreditRequestRow, SessionData, Worksheet } from "../types";
import { AMBIGUOUS_FLAG, invoiceKey, invoicePrefix, prefixFlag } from "../invoice-key";
import { normalizeStore, round2 } from "../util";
import type { CheckOptions, CheckResult } from "./types";
import { diff, inPeriod, money, result, withinTolerance } from "./util";

const T = "Credits" as const;
const SRC = "SCC credit request items";
const isIssued = (s: string) => s.trim().toLowerCase() === "issued";
const isFee = (r: CreditItemRow) => r.item.trim().toUpperCase() === "DC";

/**
 * Link each items file (by index) to a credit-list row. Manual links win; otherwise a row is linked only when
 * exactly one list row matches both the sum of Est. Cr. Amt and the line count. Returns null when unlinked.
 */
export function linkCreditItems(
  list: CreditRequestRow[],
  files: CreditItemRow[][],
  manual: Record<number, string> = {},
): (CreditRequestRow | null)[] {
  return files.map((rows, i) => {
    if (manual[i] !== undefined) return list.find((c) => c.crNo === manual[i]) ?? null;
    const sum = round2(rows.reduce((s, r) => s + (r.estCrAmt ?? 0), 0));
    const hits = list.filter(
      (c) => c.totalEstCrAmt !== null && withinTolerance(c.totalEstCrAmt, sum) && c.totalItemsRequested === rows.length,
    );
    return hits.length === 1 ? hits[0] : null;
  });
}

export function checkCredits(ws: Worksheet, data: SessionData, opts: CheckOptions = {}): CheckResult[] {
  const out: CheckResult[] = [];
  const memos = new Map<string, typeof ws.lines>();
  // Keyed by the invoice key, so a credit entered without its letters still pairs (AC-I1).
  for (const l of ws.lines) {
    if (l.kind !== "credit-memo") continue;
    const k = invoiceKey(l.invoice);
    memos.set(k, [...(memos.get(k) ?? []), l]);
  }
  const allRows = data.creditItems.flat();

  for (const [key, lines] of memos) {
    const invoice = lines[0].invoice;
    const total = round2(lines.reduce((s, l) => s + (l.amount ?? 0), 0));
    const date = lines[0].date;
    if (data.creditItems.length === 0) {
      out.push(result(ws, T, SRC, {
        status: "Needs review", code: "CREDIT_NOT_FOUND", invoice, date, worksheetAmount: total,
        reason: "Upload the credit items file to verify this credit memo.",
      }));
      continue;
    }
    const rows = allRows.filter((r) => invoiceKey(r.creditInvoiceNo) === key);
    if (rows.length === 0) {
      out.push(result(ws, T, SRC, {
        status: "Flag", code: "CREDIT_NOT_FOUND", invoice, date, worksheetAmount: total,
        reason: `Credit invoice ${invoice} is on the worksheet but is not in any loaded credit items file.`,
      }));
      continue;
    }
    // Distinct full credit ids sharing one key are ambiguous: do not sum them or pair with either (AC-I4).
    const ids = [...new Set(rows.map((r) => r.creditInvoiceNo.trim().toUpperCase()))].sort();
    if (ids.length > 1) {
      out.push(result(ws, T, SRC, {
        status: "Flag", code: "AMBIGUOUS_INVOICE", invoice, date, worksheetAmount: total,
        reason: `${AMBIGUOUS_FLAG}: ${invoice} matches ${ids.join(" and ")} in SCC credits, so it was not paired automatically.`,
        details: ids.map((id) => `Candidate: ${id}`),
      }));
      continue;
    }
    const sccId = rows[0].creditInvoiceNo;
    const sccPrefix = invoicePrefix(sccId);
    const badPrefix = lines.map((l) => invoicePrefix(l.invoice)).find((p) => p !== null && sccPrefix !== null && p !== sccPrefix) ?? null;
    const prefixResult = (sourceAmount: number | null) =>
      out.push(result(ws, T, SRC, {
        status: "Flag", code: "PREFIX_DIFFERS", invoice, date, worksheetAmount: total, sourceAmount, difference: 0,
        reason: `${prefixFlag(badPrefix ?? "", sccPrefix ?? "")}. Worksheet ${invoice} was paired with SCC ${sccId} on its number.`,
      }));
    const issued = rows.filter((r) => isIssued(r.status));
    if (issued.length === 0) {
      out.push(result(ws, T, SRC, {
        status: "Needs review", code: "CREDIT_NOT_ISSUED", invoice, date, worksheetAmount: total,
        reason: "No items on this credit are in Issued status, so there is no approved amount to compare.",
      }));
      // The prefix is compared whatever the issue status is.
      if (badPrefix) prefixResult(null);
      continue;
    }
    const all = round2(issued.reduce((s, r) => s + (r.approvedAmt ?? 0), 0));
    const noFee = round2(issued.filter((r) => !isFee(r)).reduce((s, r) => s + (r.approvedAmt ?? 0), 0));
    const abs = Math.abs(total);
    if (withinTolerance(abs, all) || withinTolerance(abs, noFee)) {
      const viaAll = withinTolerance(abs, all);
      if (badPrefix) prefixResult(viaAll ? all : noFee);
      else {
        out.push(result(ws, T, SRC, {
          status: "Matched", code: "MATCHED", invoice, date, worksheetAmount: total, sourceAmount: viaAll ? all : noFee,
          difference: 0,
          reason: viaAll ? "Matches the approved total (all items)." : "Matches the approved total excluding fee lines.",
        }));
      }
    } else {
      if (badPrefix) prefixResult(all);
      out.push(result(ws, T, SRC, {
        status: "Flag", code: "CREDIT_AMOUNT_DIFFERS", invoice, date, worksheetAmount: total, sourceAmount: all,
        difference: diff(abs, all),
        reason: `Worksheet credit ${money(abs)} differs from approved total ${money(all)} (all items, off by ${money(diff(abs, all))}) ` +
          `and ${money(noFee)} (excluding fee lines, off by ${money(diff(abs, noFee))}).`,
        details: [`All items: ${money(all)}`, `Excluding fee lines: ${money(noFee)}`],
      }));
    }
  }

  // Issued credits for this store (from the list) that the worksheet does not record.
  const links = linkCreditItems(data.creditList, data.creditItems, opts.creditLinks);
  for (const cr of data.creditList) {
    if (normalizeStore(cr.store) !== ws.store || !isIssued(cr.status) || !inPeriod(ws, cr.submittedDate)) continue;
    const fileIdx = links.findIndex((l) => l === cr);
    if (fileIdx === -1) {
      out.push(result(ws, T, "SCC credit request list", {
        status: "Needs review", code: "CREDIT_ITEMS_NOT_LINKED", invoice: cr.crNo, date: cr.submittedDate,
        sourceAmount: cr.totalEstCrAmt,
        reason: `Credit request ${cr.crNo} is Issued. Upload its items file to verify it is on the worksheet.`,
      }));
      continue;
    }
    const invoices = [...new Set(data.creditItems[fileIdx].map((r) => r.creditInvoiceNo).filter(Boolean))];
    const missing = invoices.filter((i) => !memos.has(invoiceKey(i)));
    for (const inv of missing) {
      out.push(result(ws, T, SRC, {
        status: "Flag", code: "CREDIT_MISSING_FROM_WORKSHEET", invoice: inv, date: cr.submittedDate,
        sourceAmount: round2(data.creditItems[fileIdx].filter((r) => r.creditInvoiceNo === inv && isIssued(r.status))
          .reduce((s, r) => s + (r.approvedAmt ?? 0), 0)),
        reason: `Issued credit ${inv} (request ${cr.crNo}) has no Credit Memo line on the worksheet.`,
      }));
    }
  }
  return out;
}
