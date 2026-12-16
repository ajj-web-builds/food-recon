// Pairing model for the two-pane store view (issue #7, ADR-0007). Pure: data + engine results in, items out.
// The checks engine stays the source of truth. Every status here is derived from the engine's results for the
// same line, so this layer can never disagree with the engine on matched vs not matched. It only adds the
// counterpart (what the line was compared with) and a plain-English "missing from" label.
import type { CheckResult, CheckStatus } from "./checks";
import { byKey as groupByInvoiceKey, sccInvoices } from "./checks/food";
import { inPeriod, money } from "./checks/util";
import { AMBIGUOUS_FLAG, PULSE_CHIP, hasNoLetters, invoiceKey, invoicePrefix, prefixFlag } from "./invoice-key";
import type { SessionData, Worksheet, WorksheetLine } from "./types";
import { normalizeStore } from "./util";

export type PairStatus =
  | "matched"
  | "mismatch"
  | "not-found"
  | "not-on-worksheet"
  | "checked-inside-worksheet"
  | "no-data"
  /** The engine could not decide (Needs review): counterpart missing a document, status not Complete, and so on. */
  | "needs-review";

export type ItemKind =
  | "food-invoice"
  | "credit-memo"
  | "transfer"
  | "beverage"
  | "cash"
  | "other"
  | "scc-invoice"
  | "credit-request"
  | "other-store-line";

export type RightGroup = "SCC invoices" | "Credit requests" | "Other stores' worksheets";

export interface Counterpart {
  /** Where the other side lives, e.g. "SCC invoice PDF" or "Store 1002 worksheet". */
  source: string;
  id: string;
  date: string | null;
  amount: number | null;
}

export interface PairItem {
  /** Unique within one pairing. */
  id: string;
  side: "left" | "right";
  kind: ItemKind;
  group: RightGroup | null;
  label: string;
  date: string | null;
  invoice: string;
  amount: number | null;
  status: PairStatus;
  counterpart: Counterpart | null;
  /** Plain-English tag for a missing side, e.g. "Not found in SCC invoices". Null when nothing is missing. */
  missingFrom: string | null;
  /** worksheet amount - counterpart amount, for amount mismatches; null otherwise. */
  difference: number | null;
  /** The item on the other pane this one is paired with, if any. */
  partnerId: string | null;
  /** Existing engine result keys, so review notes keep working. Mirrored right-hand items carry none. */
  resultKeys: string[];
  /** Worst engine status among resultKeys (null when there are none). */
  engineStatus: CheckStatus | null;
  reasons: string[];
  /** Worksheet period start this item belongs to (the store's period for right items). */
  period: string;
  /** Extra plain-English flags about the identifier (issue #10): "Prefix differs: MX vs MN", "Ambiguous invoice number: ...". */
  flags: string[];
  /** Neutral, non-issue notes shown as grey chips, e.g. "PULSE 4.0" (entered without letters). */
  chips: string[];
}

export interface PairingSummary {
  /** Left items only, so a pair counts once. */
  matched: number;
  mismatch: number;
  notFound: number;
  /** Right items. */
  notOnWorksheet: number;
  noData: number;
  needsReview: number;
  checkedInside: number;
  /** Engine Flag results that belong to this store. Equals the engine's own flag count for the store. */
  flags: number;
}

export interface StorePairing {
  store: string;
  left: PairItem[];
  right: PairItem[];
  summary: PairingSummary;
  /** Keys of the non-Matched engine results this store's view shows: its own, plus transfer results the engine
   * reports under the other store but that appear here as a line. Used for the header and the progress meter. */
  viewKeys: string[];
}

// ---- helpers ----

/** "Beverage week 2026-01-05 to 2026-01-11", taken from the engine's reason text; falls back to the result date. */
function beverageLabel(r: CheckResult): string {
  const m = /(\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})/.exec(r.reason);
  if (m) return `Beverage week ${m[1]} to ${m[2]}`;
  return `Beverage ${r.date ?? ""}`.trim();
}

const RANK: Record<CheckStatus, number> = { Flag: 2, "Needs review": 1, Matched: 0 };
function worst(rs: CheckResult[]): CheckStatus | null {
  return rs.reduce<CheckStatus | null>((w, r) => (w === null || RANK[r.status] > RANK[w] ? r.status : w), null);
}

const AMOUNT_CODES = new Set(["AMOUNT_DIFFERS", "CREDIT_AMOUNT_DIFFERS", "TRANSFER_AMOUNT_DIFFERS"]);
const EXTRA_CODES = new Set(["TRANSFER_BAD_STORE_VALUE", "TRANSFER_SELF"]);
const RIGHT_ONLY_CREDIT = new Set(["CREDIT_MISSING_FROM_WORKSHEET", "CREDIT_ITEMS_NOT_LINKED"]);

const lineId = (ws: Worksheet, idx: number) => `${ws.store}|${ws.beginDate}|L${idx}`;
const isTransfer = (l: WorksheetLine) => l.kind === "transfer-sell" || l.kind === "transfer-buy";
const isPairResult = (r: CheckResult) => r.details.length === 2 && /^(Sell|Buy), store /.test(r.details[0]);

function differenceOf(rs: CheckResult[]): number | null {
  return rs.find((r) => AMOUNT_CODES.has(r.code) && r.difference !== null)?.difference ?? null;
}

// ---- transfers: attach each worksheet transfer line to its engine results ----

interface TLine {
  id: string;
  ws: Worksheet;
  line: WorksheetLine;
  /** Integer part of the counterpart store value ("" when none). */
  counter: string;
  extras: CheckResult[];
  main: CheckResult | null;
}

/**
 * The engine reports a transfer pair once (under the lower store), so the other store's line has no result of its
 * own. Match each line to its results: a pair result is found by the exact "Sell/Buy, store N: date, amount" text
 * the engine writes into its details; an unpaired result by store, date and amount.
 */
function attachTransfers(worksheets: Worksheet[], results: CheckResult[]): TLine[] {
  const tr = results.filter((r) => r.checkType === "Transfers");
  const taken = new Set<string>();
  const out: TLine[] = [];
  for (const ws of worksheets) {
    ws.lines.forEach((line, idx) => {
      if (!isTransfer(line)) return;
      const m = /^\d+/.exec(line.invoice.trim());
      const counter = m ? normalizeStore(m[0]) : "";
      const own = (r: CheckResult) =>
        r.store === ws.store && r.periodStart === ws.beginDate && r.date === line.date && r.worksheetAmount === line.amount;
      const extras = tr.filter((r) => EXTRA_CODES.has(r.code) && own(r) && r.invoice === line.invoice && !taken.has(r.key));
      for (const e of extras) taken.add(e.key);
      let main: CheckResult | null = null;
      if (counter && counter !== ws.store) {
        const text = `${line.kind === "transfer-sell" ? "Sell" : "Buy"}, store ${ws.store}: ${line.date ?? "no date"}, ${money(line.amount)}`;
        main =
          tr.find((r) => {
            if (EXTRA_CODES.has(r.code) || taken.has(`${r.key}|${ws.store}`)) return false;
            if (isPairResult(r)) {
              const sides = (r.store === ws.store && r.invoice === counter) || (r.store === counter && r.invoice === ws.store);
              return sides && r.details.includes(text);
            }
            return own(r) && r.invoice === counter;
          }) ?? null;
        if (main) taken.add(`${main.key}|${ws.store}`);
      }
      out.push({ id: lineId(ws, idx), ws, line, counter, extras, main });
    });
  }
  return out;
}

function transferStatus(t: TLine): { status: PairStatus; missingFrom: string | null; reasons: string[] } {
  const rs = [...(t.main ? [t.main] : []), ...t.extras];
  const reasons = rs.map((r) => r.reason);
  const main = t.main;
  if (main) {
    let status: PairStatus;
    let missingFrom: string | null = null;
    switch (main.code) {
      case "MATCHED":
        status = "matched";
        break;
      case "TRANSFER_NO_MIRROR":
        status = "not-found";
        missingFrom = `Not on Store ${t.counter}'s worksheet`;
        break;
      case "TRANSFER_COUNTERPART_NOT_UPLOADED":
        status = "no-data";
        missingFrom = `Store ${t.counter}'s worksheet is not loaded`;
        break;
      case "TRANSFER_COUNTERPART_PERIOD":
        status = "needs-review";
        break;
      default:
        status = "mismatch"; // date, amount or sign differs
    }
    // A clean pairing on the integer part can still carry a bad store value flag.
    if (status === "matched" && t.extras.some((e) => e.status === "Flag")) status = "mismatch";
    return { status, missingFrom, reasons };
  }
  const bad = t.extras.some((e) => e.code === "TRANSFER_BAD_STORE_VALUE" || e.code === "TRANSFER_SELF");
  return {
    status: bad ? "not-found" : "needs-review",
    missingFrom: bad ? "Counterpart store is not a valid other store" : null,
    reasons,
  };
}

// ---- main entry ----

/** Build the two panes for one store (all of its worksheet periods, or just `period`). */
export function buildPairing(data: SessionData, results: CheckResult[], store: string, period?: string): StorePairing {
  const sheets = data.worksheets.filter((w) => w.store === store && (period === undefined || w.beginDate === period));
  const left: PairItem[] = [];
  const right: PairItem[] = [];
  const hasOrders = data.orders.length > 0;
  const periods = new Set(sheets.map((w) => w.beginDate));
  const assigned = new Set<string>();

  const mk = (p: Partial<PairItem> & Pick<PairItem, "id" | "side" | "kind" | "label" | "status" | "period">, rs: CheckResult[]): PairItem => ({
    group: null, date: null, invoice: "", amount: null, counterpart: null, missingFrom: null, difference: null,
    partnerId: null, resultKeys: rs.map((r) => r.key), engineStatus: worst(rs), reasons: rs.map((r) => r.reason),
    flags: [], chips: [], ...p,
  });
  const claim = (rs: CheckResult[]) => rs.forEach((r) => assigned.add(r.key));
  /** A right-hand copy of a paired left item, linked both ways. Carries no result keys (the left item owns them). */
  const mirror = (l: PairItem, group: RightGroup, kind: ItemKind, c: Counterpart): PairItem => {
    const r = mk(
      {
        id: `R|${l.id}`, side: "right", kind, group, label: `${c.source} ${c.id}`, status: l.status, period: l.period,
        date: c.date, invoice: c.id, amount: c.amount, difference: l.difference, partnerId: l.id, reasons: l.reasons,
        counterpart: { source: `Store ${store} worksheet`, id: l.invoice, date: l.date, amount: l.amount },
      },
      [],
    );
    r.engineStatus = l.engineStatus;
    l.partnerId = r.id;
    return r;
  };

  const tlines = attachTransfers(data.worksheets, results);
  const leftByMain = new Map<string, PairItem>();

  for (const ws of sheets) {
    const wsResults = results.filter((r) => r.store === ws.store && r.periodStart === ws.beginDate);
    const period0 = ws.beginDate;

    // Food invoices: one left item per invoice (duplicates are folded into it).
    const { complete, other } = sccInvoices(store, data);
    const sccKeys = groupByInvoiceKey(complete);
    const otherKeys = groupByInvoiceKey(other);
    // Keyed by the invoice key (issue #10), so an entry without letters pairs with the full SCC id.
    const food = new Map<string, { first: WorksheetLine; total: number; count: number }>();
    for (const l of ws.lines) {
      if (l.kind !== "food-delivery") continue;
      const k = invoiceKey(l.invoice);
      const g = food.get(k);
      food.set(k, { first: g?.first ?? l, total: (g?.total ?? 0) + (l.amount ?? 0), count: (g?.count ?? 0) + 1 });
    }
    for (const [key, g] of food) {
      const inv = g.first.invoice;
      const rs = wsResults.filter((r) => r.checkType === "Food invoices" && invoiceKey(r.invoice) === key && r.code !== "MISSING_FROM_WORKSHEET");
      claim(rs);
      const sccCands = sccKeys.get(key) ?? [];
      const otherCands = otherKeys.get(key) ?? [];
      // Ambiguity is judged on distinct full ids across complete and not-complete orders, as in the engine.
      const cands = [...new Set([...sccCands, ...otherCands].map((c) => c.invoice))];
      const ambiguous = cands.length > 1;
      const scc = ambiguous ? undefined : sccCands[0];
      const notComplete = ambiguous ? undefined : otherCands[0];
      const codes = new Set(rs.map((r) => r.code));
      const flags: string[] = [];
      let status: PairStatus = "matched";
      let missingFrom: string | null = null;
      if (ambiguous) {
        status = "mismatch";
        flags.push(`${AMBIGUOUS_FLAG}: ${inv} matches ${[...cands].sort().join(" and ")}`);
      } else if (codes.has("NOT_IN_SCC")) {
        status = hasOrders ? "not-found" : "no-data";
        missingFrom = hasOrders ? "Not found in SCC invoices" : "No SCC data loaded";
      } else if (codes.has("AMOUNT_DIFFERS") || codes.has("DATE_DIFFERS") || codes.has("DUPLICATE_INVOICE")) status = "mismatch";
      else if (codes.has("NEEDS_PDF") || codes.has("ORDER_NOT_COMPLETE")) status = "needs-review";
      if (codes.has("PREFIX_DIFFERS")) {
        status = "mismatch";
        const sccP = invoicePrefix(scc?.invoice ?? notComplete?.invoice ?? "") ?? "";
        const entered = ws.lines.filter((l) => l.kind === "food-delivery" && invoiceKey(l.invoice) === key).map((l) => invoicePrefix(l.invoice));
        flags.push(prefixFlag(entered.find((p) => p !== null && p !== sccP) ?? "", sccP));
      }
      const counterpart: Counterpart | null = scc
        ? { source: scc.pdf ? "SCC invoice PDF" : "SCC My Orders", id: scc.invoice, date: scc.date, amount: scc.pdf?.foodSubtotal ?? null }
        : notComplete
          ? { source: "SCC My Orders", id: notComplete.invoice, date: notComplete.orderDate, amount: null }
          : null;
      const item = mk(
        {
          id: `L|${ws.store}|${period0}|F|${inv}`, side: "left", kind: "food-invoice", period: period0,
          label: `Invoice ${inv}${g.count > 1 ? ` (${g.count} lines)` : ""}`, date: g.first.date, invoice: inv,
          amount: Math.round(g.total * 100) / 100, status, missingFrom, counterpart, difference: differenceOf(rs), flags,
          chips: counterpart && hasNoLetters(inv) ? [PULSE_CHIP] : [],
        },
        rs,
      );
      left.push(item);
      if (counterpart) right.push(mirror(item, "SCC invoices", "scc-invoice", counterpart));
    }
    // SCC-only food results.
    for (const r of wsResults.filter((x) => x.checkType === "Food invoices" && !food.has(invoiceKey(x.invoice)))) {
      claim([r]);
      const missing = r.code === "MISSING_FROM_WORKSHEET";
      right.push(
        mk(
          {
            id: `R|${r.key}`, side: "right", kind: "scc-invoice", group: "SCC invoices", period: period0,
            label: `${r.source} ${r.invoice}`, date: r.date, invoice: r.invoice, amount: r.sourceAmount,
            status: missing ? "not-on-worksheet" : "needs-review",
            missingFrom: missing ? "Not on this store's worksheet" : null,
          },
          [r],
        ),
      );
    }

    // Credit memos.
    const memos = new Map<string, { first: WorksheetLine; total: number }>();
    for (const l of ws.lines) {
      if (l.kind !== "credit-memo") continue;
      const k = invoiceKey(l.invoice);
      const g = memos.get(k);
      memos.set(k, { first: g?.first ?? l, total: (g?.total ?? 0) + (l.amount ?? 0) });
    }
    for (const [mkey, g] of memos) {
      const inv = g.first.invoice;
      const all = wsResults.filter((r) => r.checkType === "Credits" && invoiceKey(r.invoice) === mkey && !RIGHT_ONLY_CREDIT.has(r.code));
      claim(all);
      const prefixRes = all.find((r) => r.code === "PREFIX_DIFFERS");
      const rs = all;
      const flags: string[] = [];
      const code = all.find((r) => r.code !== "PREFIX_DIFFERS")?.code ?? (prefixRes ? "MATCHED" : "");
      let status: PairStatus = "needs-review";
      let missingFrom: string | null = null;
      if (code === "MATCHED") status = "matched";
      else if (code === "CREDIT_AMOUNT_DIFFERS") status = "mismatch";
      else if (code === "CREDIT_NOT_FOUND") {
        const flagged = rs[0].status === "Flag";
        status = flagged ? "not-found" : "no-data";
        missingFrom = flagged ? "Not found in credit requests" : "No credit data loaded";
      }
      if (prefixRes) {
        status = "mismatch";
        const sccP = invoicePrefix(data.creditItems.flat().find((r) => invoiceKey(r.creditInvoiceNo) === mkey)?.creditInvoiceNo ?? "") ?? "";
        const entered = ws.lines.filter((l) => l.kind === "credit-memo" && invoiceKey(l.invoice) === mkey).map((l) => invoicePrefix(l.invoice));
        flags.push(prefixFlag(entered.find((p) => p !== null && p !== sccP) ?? "", sccP));
      }
      if (code === "AMBIGUOUS_INVOICE") {
        status = "mismatch";
        const ids = [...new Set(data.creditItems.flat().filter((r) => invoiceKey(r.creditInvoiceNo) === mkey).map((r) => r.creditInvoiceNo.trim().toUpperCase()))].sort();
        flags.push(`${AMBIGUOUS_FLAG}: ${inv} matches ${ids.join(" and ")}`);
      }
      const found = code === "MATCHED" || code === "CREDIT_AMOUNT_DIFFERS" || code === "CREDIT_NOT_ISSUED";
      // The right cell shows the full SCC id (issue #10 AC-I5).
      const sccCreditId = data.creditItems.flat().find((r) => invoiceKey(r.creditInvoiceNo) === mkey)?.creditInvoiceNo ?? inv;
      const counterpart: Counterpart | null = found
        ? { source: "SCC credit request items", id: sccCreditId, date: null, amount: rs[0].sourceAmount }
        : null;
      const item = mk(
        {
          id: `L|${ws.store}|${period0}|C|${inv}`, side: "left", kind: "credit-memo", period: period0, label: `Credit ${inv}`,
          date: g.first.date, invoice: inv, amount: Math.round(g.total * 100) / 100, status, missingFrom, counterpart,
          difference: differenceOf(rs), flags, chips: counterpart && hasNoLetters(inv) ? [PULSE_CHIP] : [],
        },
        rs,
      );
      left.push(item);
      if (counterpart) right.push(mirror(item, "Credit requests", "credit-request", counterpart));
    }
    // Credit requests the worksheet does not record.
    for (const r of wsResults.filter((x) => x.checkType === "Credits" && RIGHT_ONLY_CREDIT.has(x.code))) {
      claim([r]);
      const missing = r.code === "CREDIT_MISSING_FROM_WORKSHEET";
      right.push(
        mk(
          {
            id: `R|${r.key}`, side: "right", kind: "credit-request", group: "Credit requests", period: period0,
            label: missing ? `Credit ${r.invoice}` : `Credit request ${r.invoice}`, date: r.date, invoice: r.invoice,
            amount: r.sourceAmount, status: missing ? "not-on-worksheet" : "needs-review",
            missingFrom: missing ? "Not on this store's worksheet" : null,
          },
          [r],
        ),
      );
    }

    // Transfers on this store's worksheet.
    for (const t of tlines.filter((x) => x.ws === ws)) {
      const rs = [...(t.main ? [t.main] : []), ...t.extras];
      claim(rs);
      const { status, missingFrom, reasons } = transferStatus(t);
      const partnerLine = t.main
        ? tlines.find((o) => o !== t && o.main === t.main && o.ws.store === t.counter)
        : undefined;
      const item = mk(
        {
          id: t.id, side: "left", kind: "transfer", period: period0,
          label: `Transfer ${t.line.kind === "transfer-sell" ? "out (Sell)" : "in (Buy)"} ${t.counter ? `with store ${t.counter}` : t.line.invoice}`,
          date: t.line.date, invoice: t.line.invoice, amount: t.line.amount, status, missingFrom, reasons,
          counterpart: partnerLine
            ? { source: `Store ${t.counter} worksheet`, id: `Store ${t.counter}`, date: partnerLine.line.date, amount: partnerLine.line.amount }
            : null,
          difference: differenceOf(rs),
        },
        rs,
      );
      left.push(item);
      if (t.main) leftByMain.set(t.main.key, item);
    }

    // Checked inside the worksheet (beverage, cash) and lines the parser could not classify.
    for (const r of wsResults.filter((x) => x.checkType === "Beverage" || x.checkType === "Cash" || x.checkType === "Worksheet lines")) {
      claim([r]);
      const inside = r.checkType !== "Worksheet lines";
      left.push(
        mk(
          {
            id: `L|${r.key}`, side: "left", kind: r.checkType === "Beverage" ? "beverage" : r.checkType === "Cash" ? "cash" : "other",
            period: period0, label: r.checkType === "Beverage" ? beverageLabel(r) : `${r.checkType} ${r.invoice}`.trim(),
            date: r.date, invoice: r.invoice, amount: r.worksheetAmount,
            status: inside ? "checked-inside-worksheet" : "needs-review",
          },
          [r],
        ),
      );
    }

    // Safety net: any engine result for this worksheet that no rule above claimed still shows up.
    for (const r of wsResults.filter((x) => !assigned.has(x.key))) {
      claim([r]);
      left.push(
        mk(
          {
            id: `L|${r.key}`, side: "left", kind: "other", period: period0, label: `${r.checkType} ${r.invoice}`.trim(),
            date: r.date, invoice: r.invoice, amount: r.worksheetAmount,
            status: r.status === "Matched" ? "matched" : r.status === "Flag" ? "mismatch" : "needs-review",
          },
          [r],
        ),
      );
    }
  }

  // Right pane, other stores' worksheets: transfer lines that name this store.
  if (sheets.length > 0) {
    for (const t of tlines) {
      if (t.ws.store === store || t.counter !== store) continue;
      // Only lines inside the selected worksheet's period, the same date test the engine uses for transfers.
      if (!sheets.some((w) => inPeriod(w, t.line.date))) continue;
      const partner = t.main ? leftByMain.get(t.main.key) : undefined;
      const base = {
        id: `R|${t.id}`, side: "right" as const, kind: "other-store-line" as const, group: "Other stores' worksheets" as const,
        label: `Store ${t.ws.store} worksheet: transfer ${t.line.kind === "transfer-sell" ? "out (Sell)" : "in (Buy)"}`,
        date: t.line.date, invoice: t.line.invoice, amount: t.line.amount, period: partner?.period ?? sheets[0].beginDate,
      };
      if (partner) {
        // Paired: the same status as the left line, linked both ways. The left item owns the result keys.
        const r = mk(
          {
            ...base, status: partner.status, difference: partner.difference, partnerId: partner.id, reasons: partner.reasons,
            counterpart: { source: `Store ${store} worksheet`, id: partner.invoice, date: partner.date, amount: partner.amount },
          },
          [],
        );
        r.engineStatus = partner.engineStatus;
        partner.partnerId = r.id; // reverse link, as the food and credit mirror helper does
        right.push(r);
        continue;
      }
      // Unpaired: the other store lists it and this store does not. Its result belongs to the other store.
      const rs = t.main ? [t.main] : [];
      const undecided = !t.main || t.main.code === "TRANSFER_COUNTERPART_PERIOD";
      right.push(
        mk(
          {
            ...base, status: undecided ? "needs-review" : "not-on-worksheet",
            missingFrom: undecided ? null : "Not on this store's worksheet (other store lists it)",
          },
          rs,
        ),
      );
    }
  }

  const own = (r: CheckResult) => r.store === store && periods.has(r.periodStart);
  const byKey = new Map(results.map((r) => [r.key, r]));
  // Results this view shows: the store's own, plus any result its lines point at (a transfer issue the engine
  // reports under the lower-numbered store still appears as a row on the other store).
  const viewed = new Map<string, CheckResult>();
  for (const r of results) if (own(r)) viewed.set(r.key, r);
  for (const it of [...left, ...right]) {
    for (const k of it.resultKeys) {
      const r = byKey.get(k);
      if (r) viewed.set(k, r);
    }
  }
  const viewList = [...viewed.values()].filter((r) => r.status !== "Matched");
  const flagKeys = new Set(viewList.filter((r) => r.status === "Flag").map((r) => r.key));
  const count = (items: PairItem[], s: PairStatus) => items.filter((i) => i.status === s).length;
  return {
    store,
    left,
    right,
    summary: {
      matched: count(left, "matched"),
      mismatch: count(left, "mismatch"),
      notFound: count(left, "not-found"),
      notOnWorksheet: count(right, "not-on-worksheet"),
      noData: count(left, "no-data"),
      // Same definition as the store header's "to review": the engine's Needs review results for this store and
      // period(s). Counting the engine's results directly keeps the bar and the header equal for every line type,
      // including no-data transfers and cash lines, which the pairing classes as "checked inside the worksheet" (AC-5).
      needsReview: viewList.filter((r) => r.status === "Needs review").length,
      checkedInside: count(left, "checked-inside-worksheet"),
      flags: flagKeys.size,
    },
    viewKeys: viewList.map((r) => r.key),
  };
}
