import type { Worksheet } from "../types";
import { round2 } from "../util";
import type { CheckResult } from "./types";
import { dayNumber, money, result } from "./util";

const T = "Beverage" as const;
const SRC = "Worksheet only (no source document)";
const iso = (n: number) => new Date(n * 86_400_000).toISOString().slice(0, 10);

/** Monday-to-Sunday weeks touching [begin, end]. Monday = day number where (n + 3) % 7 === 0 (1970-01-01 was a Thursday). */
export function weeksOf(begin: string, end: string): { start: string; end: string; full: boolean }[] {
  const b = dayNumber(begin);
  const e = dayNumber(end);
  const weeks = [];
  for (let m = b - ((b + 3) % 7); m <= e; m += 7) {
    weeks.push({ start: iso(m), end: iso(m + 6), full: m >= b && m + 6 <= e });
  }
  return weeks;
}

export function checkBeverage(ws: Worksheet): CheckResult[] {
  const out: CheckResult[] = [];
  const bev = ws.lines.filter((l) => l.kind === "beverage-delivery");
  for (const w of weeks(ws)) {
    const label = `${w.start} to ${w.end}`;
    const lines = bev.filter((l) => l.date !== null && l.date >= w.start && l.date <= w.end);
    if (!w.full) {
      out.push(result(ws, T, SRC, {
        status: "Needs review", code: "BEV_PARTIAL_WEEK", date: w.start,
        reason: `Partial week (${label}) only partly inside the period. Check beverage deliveries by hand.`,
        details: lines.map((l) => `${l.date}: ${l.invoice || "no invoice"}, ${money(l.amount)}`),
      }));
    } else if (lines.length === 0) {
      out.push(result(ws, T, SRC, {
        status: "Flag", code: "BEV_MISSING", date: w.start, reason: `No beverage delivery for the week ${label}.`,
      }));
    } else if (lines.length > 1) {
      out.push(result(ws, T, SRC, {
        status: "Flag", code: "BEV_MULTIPLE", date: w.start,
        worksheetAmount: round2(lines.reduce((s, l) => s + (l.amount ?? 0), 0)),
        reason: `${lines.length} beverage deliveries for the week ${label}; expected exactly one.`,
        details: lines.map((l) => `${l.date}: ${l.invoice || "no invoice"}, ${money(l.amount)}`),
      }));
    } else {
      const l = lines[0];
      const bad = !l.invoice.trim() || l.amount === null || l.amount <= 0;
      out.push(result(ws, T, SRC, bad ? {
        status: "Flag", code: "BEV_INCOMPLETE", date: l.date, invoice: l.invoice, worksheetAmount: l.amount,
        reason: `Beverage delivery for the week ${label} needs an invoice number and an amount above $0.00.`,
      } : {
        status: "Matched", code: "MATCHED", date: l.date, invoice: l.invoice, worksheetAmount: l.amount,
        reason: `One beverage delivery for the week ${label}.`,
      }));
    }
  }
  for (const l of bev.filter((x) => x.date === null)) {
    out.push(result(ws, T, SRC, {
      status: "Needs review", code: "BEV_NO_DATE", invoice: l.invoice, worksheetAmount: l.amount,
      reason: "Beverage delivery has no readable date, so it cannot be assigned to a week.",
    }));
  }
  return out;
}

const weeks = (ws: Worksheet) => weeksOf(ws.beginDate, ws.endDate);
