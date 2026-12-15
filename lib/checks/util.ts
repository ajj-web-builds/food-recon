import { round2 } from "../util";
import type { CheckResult, CheckStatus, CheckType } from "./types";
import type { Worksheet } from "../types";

export const TOLERANCE = 0.01;

const cents = (n: number) => Math.round(round2(n) * 100);

/** True when two amounts, rounded to cents, differ by no more than $0.01. */
export function withinTolerance(a: number, b: number): boolean {
  return Math.abs(cents(a) - cents(b)) <= Math.round(TOLERANCE * 100);
}

export function diff(ws: number | null, src: number | null): number | null {
  return ws === null || src === null ? null : (cents(ws) - cents(src)) / 100;
}

export const money = (n: number | null) =>
  n === null ? "n/a" : `${n < 0 ? "-" : ""}$${Math.abs(n).toFixed(2)}`;

export function dayNumber(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}
export const daysBetween = (a: string, b: string) => Math.abs(dayNumber(a) - dayNumber(b));
export const inPeriod = (ws: Worksheet, d: string | null) => d !== null && d >= ws.beginDate && d <= ws.endDate;

type Partial_ = Partial<CheckResult> & { code: string; reason: string; status: CheckStatus };

export function result(ws: Worksheet, checkType: CheckType, source: string, p: Partial_): CheckResult {
  const worksheetAmount = p.worksheetAmount ?? null;
  const sourceAmount = p.sourceAmount ?? null;
  return {
    key: "",
    checkType,
    source,
    store: ws.store,
    periodStart: ws.beginDate,
    periodEnd: ws.endDate,
    date: null,
    invoice: "",
    details: [],
    ...p,
    worksheetAmount,
    sourceAmount,
    difference: p.difference !== undefined ? p.difference : diff(worksheetAmount, sourceAmount),
  };
}

/** Give every result a stable, unique key (store|period|type|code|invoice|date, with a counter on collisions). */
export function assignKeys(results: CheckResult[]): CheckResult[] {
  const seen = new Map<string, number>();
  return results.map((r) => {
    const base = [r.store, r.periodStart, r.checkType, r.code, r.invoice, r.date ?? ""].join("|");
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return { ...r, key: n === 0 ? base : `${base}#${n + 1}` };
  });
}
