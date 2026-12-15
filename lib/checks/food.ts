import type { InvoicePdf, OrderRow, SessionData, Worksheet, WorksheetLine } from "../types";
import { normalizeStore, round2 } from "../util";
import type { CheckResult } from "./types";
import { daysBetween, diff, inPeriod, money, result, withinTolerance } from "./util";

const SRC = "SCC My Orders";
const SRC_PDF = "SCC My Orders + invoice PDF";
const T = "Food invoices" as const;

interface SccInvoice {
  invoice: string;
  date: string | null;
  pdf: InvoicePdf | null;
}

/** SCC invoices (Complete orders) for one store. Date is the PDF's invoice date if a PDF is loaded, else the order date. */
export function sccInvoices(store: string, data: SessionData) {
  const complete = new Map<string, SccInvoice>();
  const other = new Map<string, OrderRow>();
  for (const o of data.orders) {
    if (normalizeStore(o.store) !== store || !o.invoice) continue;
    if (o.orderStatus.trim().toLowerCase() === "complete") {
      if (complete.has(o.invoice)) continue;
      const pdf = data.invoices.find(
        (p) => p.invoiceNo === o.invoice && (p.store === null || normalizeStore(p.store) === store),
      ) ?? null;
      complete.set(o.invoice, { invoice: o.invoice, date: pdf?.invoiceDate ?? o.orderDate, pdf });
    } else if (!other.has(o.invoice)) other.set(o.invoice, o);
  }
  for (const k of complete.keys()) other.delete(k);
  return { complete, other };
}

export function checkFood(ws: Worksheet, data: SessionData): CheckResult[] {
  const out: CheckResult[] = [];
  const { complete, other } = sccInvoices(ws.store, data);

  const groups = new Map<string, WorksheetLine[]>();
  for (const l of ws.lines) {
    if (l.kind !== "food-delivery") continue;
    groups.set(l.invoice, [...(groups.get(l.invoice) ?? []), l]);
  }
  const lineSum = (ls: WorksheetLine[]) => round2(ls.reduce((s, l) => s + (l.amount ?? 0), 0));

  // SCC invoices in the period with no worksheet line.
  const unmatchedScc = [...complete.values()].filter((s) => inPeriod(ws, s.date) && !groups.has(s.invoice));

  for (const [invoice, lines] of groups) {
    const first = lines[0];
    const total = lineSum(lines);
    const scc = complete.get(invoice);
    const src = scc?.pdf ? SRC_PDF : SRC;

    if (!scc) {
      const o = other.get(invoice);
      if (o) {
        out.push(result(ws, T, SRC, {
          status: "Needs review", code: "ORDER_NOT_COMPLETE", invoice, date: first.date, worksheetAmount: total,
          reason: `SCC lists this order with status "${o.orderStatus}", not Complete. Confirm it was delivered.`,
        }));
        continue;
      }
      const near = unmatchedScc
        .filter((s) => first.date && s.date && daysBetween(first.date, s.date) <= 3)
        .map((s) => ({
          s,
          days: daysBetween(first.date as string, s.date as string),
          amt: s.pdf ? Math.abs(s.pdf.foodSubtotal - total) : Number.POSITIVE_INFINITY,
        }))
        .sort((a, b) => a.days - b.days || a.amt - b.amt || a.s.invoice.localeCompare(b.s.invoice))[0];
      out.push(result(ws, T, SRC, {
        status: "Flag", code: "NOT_IN_SCC", invoice, date: first.date, worksheetAmount: total,
        reason: `Invoice ${invoice} is on the worksheet but not in SCC for store ${ws.store}.` +
          (near ? ` Possible match: ${near.s.invoice}.` : ""),
        suggestion: near?.s.invoice,
      }));
      continue;
    }

    let flagged = false;
    const dateBad = lines.find((l) => l.date !== scc.date);
    if (dateBad && scc.date) {
      flagged = true;
      const days = dateBad.date ? daysBetween(dateBad.date, scc.date) : null;
      out.push(result(ws, T, src, {
        status: "Flag", code: "DATE_DIFFERS", invoice, date: dateBad.date, worksheetAmount: total,
        sourceAmount: scc.pdf?.foodSubtotal ?? null,
        reason: `Worksheet date ${dateBad.date ?? "(none)"} differs from SCC date ${scc.date}` +
          (days === null ? "." : ` (${days} day${days === 1 ? "" : "s"} apart).`),
        details: [`Worksheet date: ${dateBad.date ?? "(none)"}`, `SCC date: ${scc.date}`],
      }));
    }

    if (lines.length > 1) {
      flagged = true;
      const sub = scc.pdf?.foodSubtotal ?? null;
      const single = sub === null ? undefined : lines.find((l) => l.amount !== null && withinTolerance(l.amount, sub));
      out.push(result(ws, T, src, {
        status: "Flag", code: "DUPLICATE_INVOICE", invoice, date: first.date, worksheetAmount: total, sourceAmount: sub,
        reason: `Invoice ${invoice} appears on ${lines.length} worksheet lines (combined ${money(total)}` +
          (sub === null ? "; no PDF loaded to compare)." : `, PDF Food SUBTOTAL ${money(sub)}).`) +
          (single ? ` One line alone (${money(single.amount)}) equals the subtotal, so the extra line is the likely error.` : ""),
        details: lines.map((l, i) => `Line ${i + 1} (row ${l.row}): ${l.date ?? "no date"}, ${money(l.amount)}`),
      }));
    } else if (!scc.pdf) {
      flagged = true;
      out.push(result(ws, T, SRC, {
        status: "Needs review", code: "NEEDS_PDF", invoice, date: first.date, worksheetAmount: total,
        reason: "Needs PDF to verify amount.",
      }));
    } else if (!withinTolerance(total, scc.pdf.foodSubtotal)) {
      flagged = true;
      out.push(result(ws, T, SRC_PDF, {
        status: "Flag", code: "AMOUNT_DIFFERS", invoice, date: first.date, worksheetAmount: total,
        sourceAmount: scc.pdf.foodSubtotal,
        reason: `Worksheet ${money(total)} differs from PDF Food SUBTOTAL ${money(scc.pdf.foodSubtotal)} by ${money(diff(total, scc.pdf.foodSubtotal))}.`,
      }));
    }

    if (!flagged) {
      out.push(result(ws, T, src, {
        status: "Matched", code: "MATCHED", invoice, date: first.date, worksheetAmount: total,
        sourceAmount: scc.pdf?.foodSubtotal ?? null, reason: "Matches SCC.",
      }));
    }
  }

  for (const s of unmatchedScc) {
    out.push(result(ws, T, s.pdf ? SRC_PDF : SRC, {
      status: "Flag", code: "MISSING_FROM_WORKSHEET", invoice: s.invoice, date: s.date, sourceAmount: s.pdf?.foodSubtotal ?? null,
      reason: `SCC invoice ${s.invoice} is in the period but has no Food Delivery line on the worksheet.`,
    }));
  }
  for (const o of other.values()) {
    if (groups.has(o.invoice) || !inPeriod(ws, o.orderDate)) continue;
    out.push(result(ws, T, SRC, {
      status: "Needs review", code: "ORDER_NOT_COMPLETE", invoice: o.invoice, date: o.orderDate,
      reason: `SCC lists this order with status "${o.orderStatus}", not Complete, so it is not counted as an invoice.`,
    }));
  }
  return out;
}
