// Corrections (issue #8, AC-11 to AC-13). Pure: a correction is an override applied on top of the parsed data before
// the checks and pairing run, so one correction re-runs everything everywhere. The source data is never changed.
import { runChecks, type CheckOptions, type CheckResult } from "./checks";
import type { PairItem } from "./pairing";
import type { Correction, CorrectionField, CorrectionTarget, CorrectionValue, SessionData, WorksheetLine } from "./types";
import { invoiceKey } from "./invoice-key";
import { normalizeStore, round2, toIsoDate, toNumber } from "./util";

export const REASON_MAX = 500;
export const MAX_CORRECTIONS = 500;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

export const FIELD_LABEL: Record<CorrectionField, string> = {
  amount: "Amount",
  date: "Date",
  invoice: "ID / invoice number",
  store: "Counterpart store",
  adjustment: "Known adjustment",
};

// ---- applying ----

const lineValue = (l: WorksheetLine, f: CorrectionField): CorrectionValue =>
  f === "amount" ? l.amount : f === "date" ? l.date : f === "invoice" || f === "store" ? l.invoice : null;

function withLineValue(l: WorksheetLine, f: CorrectionField, v: CorrectionValue): WorksheetLine {
  if (f === "amount") return { ...l, amount: typeof v === "number" ? v : null };
  if (f === "date") return { ...l, date: typeof v === "string" ? v : null };
  if (f === "invoice" || f === "store") return { ...l, invoice: String(v ?? "") };
  return l;
}

const same = (a: CorrectionValue, b: CorrectionValue) => a === b;

function applyAll(data: SessionData, corrections: Correction[]): { data: SessionData; skipped: string[] } {
  const live = corrections.filter((c) => c.field !== "adjustment");
  if (live.length === 0) return { data, skipped: [] };
  const worksheets = data.worksheets.map((w) => ({ ...w, lines: [...w.lines] }));
  let orders = data.orders;
  let invoices = data.invoices;
  const skipped: string[] = [];
  for (const c of live) {
    const t = c.target;
    if (t.type === "worksheet-line") {
      const ws = worksheets.find((w) => w.store === t.store && w.beginDate === t.periodStart);
      const line = ws?.lines[t.index];
      if (!ws || !line || !same(lineValue(line, c.field), c.original)) {
        skipped.push(c.id);
        continue;
      }
      ws.lines[t.index] = withLineValue(line, c.field, c.value);
    } else {
      // Same guard as worksheet lines: the SCC value must still be the one the correction replaced.
      const now = readOriginal({ ...data, worksheets, orders, invoices }, t, c.field);
      if (now === undefined || !same(now, c.original)) {
        skipped.push(c.id);
        continue;
      }
      if (c.field === "amount" && typeof c.value === "number") {
        invoices = invoices.map((i) => (i.invoiceNo === t.invoice ? { ...i, foodSubtotal: c.value as number } : i));
      } else if (c.field === "date" && typeof c.value === "string") {
        invoices = invoices.map((i) => (i.invoiceNo === t.invoice ? { ...i, invoiceDate: c.value as string } : i));
        orders = orders.map((o) => (o.invoice === t.invoice ? { ...o, orderDate: c.value as string } : o));
      } else if (c.field === "invoice" && typeof c.value === "string") {
        invoices = invoices.map((i) => (i.invoiceNo === t.invoice ? { ...i, invoiceNo: c.value as string } : i));
        orders = orders.map((o) => (o.invoice === t.invoice ? { ...o, invoice: c.value as string } : o));
      }
    }
  }
  return { data: { ...data, worksheets, orders, invoices }, skipped };
}

/**
 * The data with every correction applied, in order. A correction whose original value no longer matches the line or
 * the SCC invoice (the source was replaced or refreshed, say) is skipped instead of overwriting the new value.
 */
export function applyCorrections(data: SessionData, corrections: Correction[]): SessionData {
  return applyAll(data, corrections).data;
}

/** Ids of corrections that were not applied because their original value no longer matches the source (stale). */
export function skippedCorrections(data: SessionData, corrections: Correction[]): string[] {
  return applyAll(data, corrections).skipped;
}

const slot = (f: CorrectionField): CorrectionField => (f === "store" ? "invoice" : f);
const sameTarget = (a: CorrectionTarget, b: CorrectionTarget) =>
  a.type === "worksheet-line"
    ? b.type === "worksheet-line" && a.store === b.store && a.periodStart === b.periodStart && a.index === b.index
    : b.type === "scc-invoice" && a.invoice === b.invoice;

/**
 * Remove one correction and keep the later ones consistent. The next correction of the same value (100 to 110, then
 * 110 to 120) is rebased to start from the undone one's original, so the data, the log and the badge agree. After an
 * undone SCC invoice-number change, later corrections that named the new number go back to the old one.
 */
export function undoCorrection(corrections: Correction[], id: string): Correction[] {
  const i = corrections.findIndex((c) => c.id === id);
  if (i < 0) return corrections;
  const gone = corrections[i];
  if (gone.field === "adjustment") return corrections.filter((c) => c.id !== id);
  let rebased = false;
  const out: Correction[] = [];
  corrections.forEach((c, j) => {
    if (j === i) return;
    if (j < i || c.field === "adjustment") return void out.push(c);
    let next = c;
    if (gone.target.type === "scc-invoice" && gone.field === "invoice" && c.target.type === "scc-invoice" && c.target.invoice === gone.value) {
      next = { ...next, target: { type: "scc-invoice", invoice: gone.target.invoice } };
    }
    if (!rebased && sameTarget(next.target, gone.target) && slot(next.field) === slot(gone.field) && next.original === gone.value) {
      rebased = true;
      next = { ...next, original: gone.original };
    }
    out.push(next);
  });
  return out;
}

/** The value a correction would replace, read from the (already corrected) data. undefined when the target is gone. */
export function readOriginal(data: SessionData, target: CorrectionTarget, field: CorrectionField): CorrectionValue | undefined {
  if (field === "adjustment") return null;
  if (target.type === "worksheet-line") {
    const line = data.worksheets.find((w) => w.store === target.store && w.beginDate === target.periodStart)?.lines[target.index];
    return line ? lineValue(line, field) : undefined;
  }
  const pdf = data.invoices.find((i) => i.invoiceNo === target.invoice);
  const order = data.orders.find((o) => o.invoice === target.invoice);
  if (field === "invoice") return pdf || order ? target.invoice : undefined;
  if (field === "amount") return pdf ? pdf.foodSubtotal : undefined;
  if (field === "date") return pdf?.invoiceDate ?? order?.orderDate ?? undefined;
  return undefined;
}

// ---- validation ----

export type Validated = { ok: true; value: CorrectionValue } | { ok: false; field: "value" | "reason"; message: string };

/** Validate the form input for one correction. The reason is always required. */
export function validateCorrection(field: CorrectionField, raw: string, reason: string): Validated {
  const why = reason.trim();
  const v = raw.trim();
  let value: CorrectionValue = null;
  if (field === "amount") {
    const n = toNumber(v);
    if (n === null || Math.abs(n) > 10_000_000) return { ok: false, field: "value", message: "Enter an amount as a number, for example 1559.01." };
    value = Math.round(n * 10_000) / 10_000;
  } else if (field === "date") {
    const d = toIsoDate(v);
    if (!d) return { ok: false, field: "value", message: "Enter a real date as YYYY-MM-DD or M/D/YYYY." };
    value = d;
  } else if (field === "invoice") {
    if (v === "" || v.length > 40 || !/^[A-Za-z0-9._\- ]+$/.test(v)) {
      return { ok: false, field: "value", message: "Enter an ID of up to 40 letters, numbers, spaces, dots or dashes." };
    }
    value = v;
  } else if (field === "store") {
    if (!/^\d{1,6}$/.test(v)) return { ok: false, field: "value", message: "Enter a store number, digits only." };
    value = normalizeStore(v);
  }
  if (why === "") return { ok: false, field: "reason", message: "Give a reason for this correction." };
  if (why.length > REASON_MAX) return { ok: false, field: "reason", message: `Keep the reason under ${REASON_MAX} characters.` };
  return { ok: true, value };
}

// ---- other stores affected ----

function signature(results: CheckResult[]): Map<string, string> {
  const by = new Map<string, string[]>();
  for (const r of results) {
    const sig = [r.checkType, r.code, r.status, r.invoice, r.date ?? "", r.worksheetAmount ?? "", r.sourceAmount ?? ""].join("|");
    by.set(r.store, [...(by.get(r.store) ?? []), sig]);
  }
  return new Map([...by].map(([k, v]) => [k, v.sort().join("\n")]));
}

/** Stores whose results differ between the two data sets (optionally leaving out one store, the corrected line's own). */
export function affectedStores(before: SessionData, after: SessionData, opts: CheckOptions = {}, exclude?: string): string[] {
  try {
    const a = signature(runChecks(before, opts));
    const b = signature(runChecks(after, opts));
    return [...new Set([...a.keys(), ...b.keys()])]
      .filter((s) => s !== exclude && a.get(s) !== b.get(s))
      .sort((x, y) => x.localeCompare(y, undefined, { numeric: true }));
  } catch {
    return [];
  }
}

// ---- from a row's cell to a correction target ----

export interface TargetInfo {
  target: CorrectionTarget;
  fields: CorrectionField[];
  /** Engine result keys behind this cell, used when it is marked a known adjustment. */
  resultKeys: string[];
  /** The store whose view the cell was corrected from (the owner of the log entry). Set by the view. */
  store?: string;
}

const TRANSFER_ID = /^(?:R\|)?(.+)\|(\d{4}-\d{2}-\d{2})\|L(\d+)$/;
const LEFT_ID = /^L\|([^|]+)\|(\d{4}-\d{2}-\d{2})\|/;
const LINE_KIND: Record<string, WorksheetLine["kind"]> = { "food-invoice": "food-delivery", "credit-memo": "credit-memo", cash: "food-cash" };

/** What can be corrected on this cell, or null when it has no single line behind it (beverage weeks, folded duplicates). */
export function correctionTarget(item: PairItem, data: SessionData, partner?: PairItem | null): TargetInfo | null {
  // A paired right-hand cell carries no result keys (the left cell owns them), so a known adjustment uses the partner's.
  const resultKeys = [...new Set([...item.resultKeys, ...(partner?.resultKeys ?? [])])];
  if (item.kind === "scc-invoice") {
    const pdf = data.invoices.some((i) => i.invoiceNo === item.invoice);
    const order = data.orders.some((o) => o.invoice === item.invoice);
    if (!pdf && !order) return null;
    return {
      target: { type: "scc-invoice", invoice: item.invoice },
      fields: [...(pdf ? (["amount"] as const) : []), "date", "invoice", "adjustment"],
      resultKeys,
    };
  }
  if (item.kind === "transfer" || item.kind === "other-store-line") {
    const m = TRANSFER_ID.exec(item.id);
    if (!m) return null;
    const target: CorrectionTarget = { type: "worksheet-line", store: m[1], periodStart: m[2], index: Number(m[3]) };
    if (readOriginal(data, target, "amount") === undefined) return null;
    return { target, fields: ["amount", "date", "store", "adjustment"], resultKeys };
  }
  const kind = LINE_KIND[item.kind];
  const m = item.side === "left" && kind ? LEFT_ID.exec(item.id) : null;
  if (!m || !kind) return null;
  const ws = data.worksheets.find((w) => w.store === m[1] && w.beginDate === m[2]);
  const idx = (ws?.lines ?? []).flatMap((l, i) =>
    l.kind === kind && invoiceKey(l.invoice) === invoiceKey(item.invoice) && (kind !== "food-cash" || (l.date === item.date && l.amount === item.amount)) ? [i] : [],
  );
  if (idx.length !== 1) return null;
  return { target: { type: "worksheet-line", store: m[1], periodStart: m[2], index: idx[0] }, fields: ["amount", "date", "invoice", "adjustment"], resultKeys };
}

/** The corrections that apply to this cell, so it can show the original struck through next to the corrected value. */
export function correctionsForItem(item: PairItem, corrections: Correction[], data: SessionData): Correction[] {
  return corrections.filter((c) => {
    const t = c.target;
    if (t.type === "scc-invoice") {
      return item.kind === "scc-invoice" && item.invoice === (c.field === "invoice" ? String(c.value) : t.invoice);
    }
    const line = data.worksheets.find((w) => w.store === t.store && w.beginDate === t.periodStart)?.lines[t.index];
    if (!line) return false;
    const pos = `${t.store}|${t.periodStart}|L${t.index}`;
    if (item.kind === "transfer") return item.id === pos;
    if (item.kind === "other-store-line") return item.id === `R|${pos}`;
    const kind = LINE_KIND[item.kind];
    return item.side === "left" && !!kind && line.kind === kind && item.id.startsWith(`L|${t.store}|${t.periodStart}|`) && invoiceKey(item.invoice) === invoiceKey(line.invoice);
  });
}

// ---- display ----

export function formatValue(f: CorrectionField, v: CorrectionValue): string {
  if (v === null) return "(none)";
  if (f === "amount" && typeof v === "number") return `${v < 0 ? "-" : ""}$${Math.abs(round2(v)).toFixed(2)}`;
  return String(v);
}

/** Corrections that belong in one store's log: its own lines, ones made from its view, and ones that changed its results. */
export function logForStore(corrections: Correction[], store: string): Correction[] {
  return corrections.filter(
    (c) => (c.target.type === "worksheet-line" && c.target.store === store) || c.store === store || c.affectedStores.includes(store),
  );
}

// ---- persistence (import, restore) ----

const FIELDS: CorrectionField[] = ["amount", "date", "invoice", "store", "adjustment"];
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const cleanVal = (v: unknown): CorrectionValue => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" ? v.slice(0, 200) : null);

/** Strict copy of the corrections in an imported or restored session. Bad entries are dropped; never throws. */
export function cleanCorrections(raw: unknown): Correction[] {
  if (!Array.isArray(raw)) return [];
  const out: Correction[] = [];
  for (const r of raw.slice(0, MAX_CORRECTIONS)) {
    if (!isObj(r) || !isObj(r.target) || typeof r.id !== "string" || typeof r.reason !== "string") continue;
    const field = r.field as CorrectionField;
    if (!FIELDS.includes(field)) continue;
    const t = r.target;
    let target: CorrectionTarget;
    if (t.type === "worksheet-line" && typeof t.store === "string" && typeof t.periodStart === "string" && ISO.test(t.periodStart) && Number.isInteger(t.index) && (t.index as number) >= 0) {
      target = { type: "worksheet-line", store: t.store.slice(0, 40), periodStart: t.periodStart, index: t.index as number };
    } else if (t.type === "scc-invoice" && typeof t.invoice === "string") {
      target = { type: "scc-invoice", invoice: t.invoice.slice(0, 80) };
    } else continue;
    const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 100).map((x) => x.slice(0, 200)) : []);
    out.push({
      id: r.id.slice(0, 80),
      target,
      field,
      original: cleanVal(r.original),
      value: cleanVal(r.value),
      reason: r.reason.slice(0, REASON_MAX),
      at: typeof r.at === "string" ? r.at.slice(0, 40) : "",
      affectedStores: strs(r.affectedStores),
      resultKeys: strs(r.resultKeys),
      ...(typeof r.store === "string" && r.store ? { store: r.store.slice(0, 40) } : {}),
    });
  }
  return out;
}
