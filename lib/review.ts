// Pure view-model helpers for the UI: files -> session data, store groups, progress, filters.
import type { CheckResult, CheckStatus, CheckType } from "./checks";
import { buildPairing } from "./pairing";
import type { CreditItemRow, ParsedFile, ReviewProgress, SessionData, Worksheet } from "./types";

export const CHECK_TYPES: CheckType[] = ["Food invoices", "Credits", "Transfers", "Beverage", "Cash", "Worksheet lines"];
export const NOTE_MAX = 2000;

export type FileOrigin = "worksheets" | "scc" | "restored";

export interface FileEntry {
  id: string;
  name: string;
  size: number;
  parsed: ParsedFile;
  origin: FileOrigin;
}

export const emptyData = (): SessionData => ({ worksheets: [], orders: [], invoices: [], creditList: [], creditItems: [] });
export const emptyProgress = (): ReviewProgress => ({ reviews: {}, storeDone: {} });

export function kindLabel(k: ParsedFile["kind"]): string {
  switch (k) {
    case "worksheet":
      return "Worksheet";
    case "orders":
      return "My Orders";
    case "invoice-pdf":
      return "Invoice PDF";
    case "credit-list":
      return "Credit list";
    case "credit-items":
      return "Credit items";
    case "unknown":
      return "Unknown file";
    default:
      return "Unreadable";
  }
}

/** Stable identifier for a credit items file: its credit invoice numbers (survives reload and re-import). */
export function creditFileKey(rows: CreditItemRow[]): string {
  const inv = [...new Set(rows.map((r) => r.creditInvoiceNo).filter(Boolean))].sort();
  return inv.length ? inv.join(",") : `rows:${rows.length}`;
}

/** Turn stored links (file key -> CR No) into the index-based map runChecks expects. */
export function indexCreditLinks(files: CreditItemRow[][], links: Record<string, string>): Record<number, string> {
  const out: Record<number, string> = {};
  files.forEach((rows, i) => {
    const cr = links[creditFileKey(rows)];
    if (cr) out[i] = cr;
  });
  return out;
}

export const groupId =(store: string, periodStart: string) => `${store}|${periodStart}`;

/** Build session data from parsed files. A second worksheet for the same store and period replaces the first. */
export function dataFromEntries(entries: FileEntry[]): SessionData {
  const d = emptyData();
  const sheets = new Map<string, Worksheet>();
  for (const e of entries) {
    const p = e.parsed;
    if (p.kind === "worksheet") sheets.set(groupId(p.data.store, p.data.beginDate), p.data);
    else if (p.kind === "orders") d.orders.push(...p.data);
    else if (p.kind === "invoice-pdf") d.invoices.push(p.data);
    else if (p.kind === "credit-list") d.creditList.push(...p.data);
    else if (p.kind === "credit-items") d.creditItems.push(p.data);
  }
  d.worksheets = [...sheets.values()];
  return d;
}

/** Chips for data that came back from a saved session (the original files are never stored). */
export function entriesFromData(data: SessionData): FileEntry[] {
  const out: FileEntry[] = [];
  const add = (name: string, parsed: ParsedFile) =>
    out.push({ id: `restored-${out.length + 1}`, name, size: 0, parsed, origin: "restored" });
  data.worksheets.forEach((w) => add(`Worksheet ${w.store} (${w.beginDate})`, { kind: "worksheet", data: w, warnings: [] }));
  if (data.orders.length) add("My Orders (restored)", { kind: "orders", data: data.orders, warnings: [] });
  data.invoices.forEach((i) => add(`Invoice ${i.invoiceNo} (restored)`, { kind: "invoice-pdf", data: i, warnings: [] }));
  if (data.creditList.length) add("Credit list (restored)", { kind: "credit-list", data: data.creditList, warnings: [] });
  data.creditItems.forEach((c, i) => add(`Credit items ${i + 1} (restored)`, { kind: "credit-items", data: c, warnings: [] }));
  return out;
}

export function isHandled(p: ReviewProgress, key: string): boolean {
  const r = p.reviews[key];
  return !!r && (r.reviewed || !!r.resolved);
}

export type GroupStatus = "Done" | "In progress" | "Not started" | "Clean";

export interface StoreGroup {
  id: string;
  store: string;
  periodStart: string;
  periodEnd: string;
  worksheet: Worksheet;
  results: CheckResult[];
  flags: number;
  needsReview: number;
  matched: number;
  /** Flags + needs-review results (the ones a person has to look at). */
  actionable: number;
  /** Actionable results marked reviewed or resolved. */
  handled: number;
  /** The non-Matched engine results this store's view shows (its own plus transfer issues listed on it). */
  view: CheckResult[];
}

/**
 * One definition of a store's counts, used by the dashboard cards, the store header, the summary bar and the meters:
 * flags, needs-review and actionable count the non-Matched results the store's view shows (buildPairing's viewKeys).
 * That is the store's own results plus transfer issues the engine reports under the other store. A transfer issue
 * shown on both stores counts on both stores; the overall totals count it once (see overall()).
 */
export function buildGroups(data: SessionData, results: CheckResult[], progress: ReviewProgress): StoreGroup[] {
  const byKey = new Map(results.map((r) => [r.key, r]));
  const groups = data.worksheets.map((w): StoreGroup => {
    const rs = results.filter((r) => r.store === w.store && r.periodStart === w.beginDate);
    let act = rs.filter((r) => r.status !== "Matched");
    try {
      const keys = buildPairing(data, results, w.store, w.beginDate).viewKeys;
      act = keys.map((k) => byKey.get(k)).filter((r): r is CheckResult => !!r);
    } catch {
      // keep the store's own results
    }
    const flags = act.filter((r) => r.status === "Flag").length;
    const needsReview = act.filter((r) => r.status === "Needs review").length;
    return {
      id: groupId(w.store, w.beginDate),
      store: w.store,
      periodStart: w.beginDate,
      periodEnd: w.endDate,
      worksheet: w,
      results: rs,
      flags,
      needsReview,
      matched: rs.filter((r) => r.status === "Matched").length,
      actionable: act.length,
      handled: act.filter((r) => isHandled(progress, r.key)).length,
      view: act,
    };
  });
  return groups.sort(
    (a, b) => a.store.localeCompare(b.store, undefined, { numeric: true }) || a.periodStart.localeCompare(b.periodStart),
  );
}

export function groupStatus(g: StoreGroup, progress: ReviewProgress): GroupStatus {
  if (progress.storeDone[g.id]) return "Done";
  if (g.actionable === 0) return "Clean";
  return g.handled > 0 ? "In progress" : "Not started";
}

export interface Overall {
  stores: number;
  done: number;
  checks: number;
  flags: number;
  needsReview: number;
  matched: number;
  actionable: number;
  handled: number;
}

/** Overall totals. Each issue counts once, even when a transfer issue shows on two stores, so the overall figure can be
 * lower than the sum of the store cards (never higher). */
export function overall(groups: StoreGroup[], progress: ReviewProgress): Overall {
  const o: Overall = { stores: groups.length, done: 0, checks: 0, flags: 0, needsReview: 0, matched: 0, actionable: 0, handled: 0 };
  const seen = new Set<string>();
  for (const g of groups) {
    if (progress.storeDone[g.id]) o.done++;
    o.checks += g.results.length;
    o.matched += g.matched;
    for (const r of g.view) {
      if (seen.has(r.key)) continue;
      seen.add(r.key);
      o.actionable++;
      if (r.status === "Flag") o.flags++;
      else if (r.status === "Needs review") o.needsReview++;
      if (isHandled(progress, r.key)) o.handled++;
    }
  }
  return o;
}

export interface ReviewPatch {
  reviewed?: boolean;
  resolved?: boolean;
  note?: string;
}

/** Immutable update of one result's review state; empty entries are removed. */
export function updateReview(p: ReviewProgress, key: string, patch: ReviewPatch): ReviewProgress {
  const cur = p.reviews[key] ?? { reviewed: false };
  const reviewed = patch.reviewed ?? cur.reviewed;
  const resolved = patch.resolved ?? cur.resolved ?? false;
  const note = (patch.note ?? cur.note ?? "").slice(0, NOTE_MAX);
  const reviews = { ...p.reviews };
  if (!reviewed && !resolved && note === "") delete reviews[key];
  else reviews[key] = { reviewed, resolved, ...(note ? { note } : {}) };
  return { ...p, reviews };
}

export function setStoreDone(p: ReviewProgress, id: string, done: boolean): ReviewProgress {
  const storeDone = { ...p.storeDone };
  if (done) storeDone[id] = true;
  else delete storeDone[id];
  return { ...p, storeDone };
}

export interface Filters {
  status: CheckStatus | "All";
  type: CheckType | "All";
  query: string;
  hideHandled: boolean;
}

export const defaultFilters = (): Filters => ({ status: "All", type: "All", query: "", hideHandled: false });

export function filterResults(rs: CheckResult[], f: Filters, p: ReviewProgress): CheckResult[] {
  const q = f.query.trim().toLowerCase();
  return rs.filter((r) => {
    if (f.status !== "All" && r.status !== f.status) return false;
    if (f.type !== "All" && r.checkType !== f.type) return false;
    if (f.hideHandled && r.status !== "Matched" && isHandled(p, r.key)) return false;
    if (!q) return true;
    const hay = [r.code, r.reason, r.invoice, r.date ?? "", r.source, r.suggestion ?? "", p.reviews[r.key]?.note ?? "", ...r.details]
      .join(" ")
      .toLowerCase();
    return hay.includes(q);
  });
}

/** Group results by check type in a fixed order; order within a type is kept (flags first). */
export function groupByType(rs: CheckResult[]): { type: CheckType; results: CheckResult[] }[] {
  return CHECK_TYPES.map((type) => ({ type, results: rs.filter((r) => r.checkType === type) })).filter((g) => g.results.length > 0);
}
