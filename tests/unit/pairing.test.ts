import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runChecks, type CheckResult } from "@/lib/checks";
import { parseFile } from "@/lib/parse/detect";
import { buildPairing, type PairItem, type StorePairing } from "@/lib/pairing";
import type {
  CreditItemRow, CreditRequestRow, FoodLineKind, InvoicePdf, OrderRow, SessionData, Worksheet, WorksheetLine,
} from "@/lib/types";

// Synthetic data only: stores 1001-1003, invoices like MN0000101.
let row = 1;
function line(kind: FoodLineKind, date: string | null, invoice: string, amount: number | null): WorksheetLine {
  return {
    table: kind === "beverage-delivery" ? "cola" : "food", kind, description: kind, date, invoice, amount,
    row: (row += 2), issues: [],
  };
}
const FD = (date: string, invoice: string, amount: number) => line("food-delivery", date, invoice, amount);
const CM = (date: string, invoice: string, amount: number) => line("credit-memo", date, invoice, amount);
const SELL = (date: string, to: string, amount: number) => line("transfer-sell", date, to, amount);
const BUY = (date: string, from: string, amount: number) => line("transfer-buy", date, from, amount);

function ws(store: string, lines: WorksheetLine[]): Worksheet {
  return {
    store, beginDate: "2026-01-05", endDate: "2026-01-18", lines,
    summary: {
      beginningFoodInventory: 0, totalFoodBought: 0, totalFoodSold: 0, endingFoodInventory: 0, totalFoodUsed: 0,
      totalFoodAndColaUsed: 0, beginningColaInventory: 0, totalColaBought: 0, totalColaSold: 0,
      endingColaInventory: 0, totalColaUsed: 0,
    },
  };
}
const order = (date: string, invoice: string, store = "1001"): OrderRow => ({
  orderDate: date, store, orderStatus: "Complete", invoice, salesOrder: "", stockShortage: "No Shortage", scc: "MN",
});
const pdf = (invoiceNo: string, invoiceDate: string, foodSubtotal: number, store = "1001"): InvoicePdf => ({
  invoiceNo, invoiceDate, store, foodSubtotal, nonFoodSubtotal: null, totalTaxes: null, totalDue: null,
});
const item = (creditInvoiceNo: string, approvedAmt: number): CreditItemRow => ({
  status: "Issued", approvedQty: 1, crQty: 1, approvedAmt, creditInvoiceNo, itemDescription: "Synthetic item",
  item: "100001", uom: "EA", creditType: "", estCrAmt: approvedAmt, totalQty: 1, estTax: 0, unitPrice: approvedAmt, openQty: 0,
});
const cr = (crNo: string, total: number): CreditRequestRow => ({
  store: "1001", submittedDate: "2026-01-09", crNo, status: "Issued", invoice: "MN0000101", salesOrderNo: "",
  invoiceDate: "2026-01-06", totalEstCrAmt: total, totalItemsRequested: 1,
});
const data = (p: Partial<SessionData>): SessionData => ({
  worksheets: [], orders: [], invoices: [], creditList: [], creditItems: [], ...p,
});

function pair(d: SessionData, store: string) {
  const results = runChecks(d);
  return { results, p: buildPairing(d, results, store) };
}
const byInvoice = (items: PairItem[], invoice: string) => items.find((i) => i.invoice === invoice) as PairItem;

describe("I7-AC-4: food invoice pairing", () => {
  it("a matched line shows its SCC counterpart and links both ways", () => {
    const d = data({
      worksheets: [ws("1001", [FD("2026-01-08", "MN0000102", 500)])],
      orders: [order("2026-01-08", "MN0000102")], invoices: [pdf("MN0000102", "2026-01-08", 500)],
    });
    const { results, p } = pair(d, "1001");
    const l = byInvoice(p.left, "MN0000102");
    expect(l.status).toBe("matched");
    expect(l.counterpart).toEqual({ source: "SCC invoice PDF", id: "MN0000102", date: "2026-01-08", amount: 500 });
    expect(l.resultKeys).toEqual([results.find((r) => r.code === "MATCHED" && r.invoice === "MN0000102")?.key]);
    const r = p.right.find((x) => x.partnerId === l.id) as PairItem;
    expect(r.group).toBe("SCC invoices");
    expect(r.status).toBe("matched");
    expect(l.partnerId).toBe(r.id);
  });

  it("not found in SCC invoices when SCC data is loaded", () => {
    const d = data({
      worksheets: [ws("1001", [FD("2026-01-08", "MN0000999", 500)])],
      orders: [order("2026-01-08", "MN0000102")],
    });
    const l = byInvoice(pair(d, "1001").p.left, "MN0000999");
    expect(l.status).toBe("not-found");
    expect(l.missingFrom).toBe("Not found in SCC invoices");
    expect(l.counterpart).toBeNull();
  });

  it("no SCC data loaded is never a false not-found", () => {
    const d = data({ worksheets: [ws("1001", [FD("2026-01-08", "MN0000999", 500)])] });
    const l = byInvoice(pair(d, "1001").p.left, "MN0000999");
    expect(l.status).toBe("no-data");
    expect(l.missingFrom).toBe("No SCC data loaded");
  });

  it("an SCC invoice in the period with no worksheet line is not on the worksheet", () => {
    const d = data({
      worksheets: [ws("1001", [])], orders: [order("2026-01-09", "MN0000105")], invoices: [pdf("MN0000105", "2026-01-09", 250)],
    });
    const { results, p } = pair(d, "1001");
    const r = byInvoice(p.right, "MN0000105");
    expect(r.status).toBe("not-on-worksheet");
    expect(r.missingFrom).toBe("Not on this store's worksheet");
    expect(r.amount).toBe(250);
    expect(r.resultKeys).toEqual([results.find((x) => x.code === "MISSING_FROM_WORKSHEET")?.key]);
  });

  it("an amount mismatch keeps both amounts and the signed difference", () => {
    const d = data({
      worksheets: [ws("1001", [FD("2026-01-08", "MN0000102", 500)])],
      orders: [order("2026-01-08", "MN0000102")], invoices: [pdf("MN0000102", "2026-01-08", 520)],
    });
    const l = byInvoice(pair(d, "1001").p.left, "MN0000102");
    expect(l.status).toBe("mismatch");
    expect(l.amount).toBe(500);
    expect(l.counterpart?.amount).toBe(520);
    expect(l.difference).toBe(-20);
  });

  it("the $0.01 tolerance matches the engine", () => {
    const d = data({
      worksheets: [ws("1001", [FD("2026-01-08", "MN0000102", 500.01), FD("2026-01-09", "MN0000103", 500.02)])],
      orders: [order("2026-01-08", "MN0000102"), order("2026-01-09", "MN0000103")],
      invoices: [pdf("MN0000102", "2026-01-08", 500), pdf("MN0000103", "2026-01-09", 500)],
    });
    const { p } = pair(d, "1001");
    expect(byInvoice(p.left, "MN0000102").status).toBe("matched");
    expect(byInvoice(p.left, "MN0000103").status).toBe("mismatch");
  });
});

describe("I7-AC-4: credit pairing", () => {
  it("matched, amount differs, not found and no data", () => {
    const base = { worksheets: [ws("1001", [CM("2026-01-09", "MN0000201", -95)])] };
    const matched = pair(data({ ...base, creditItems: [[item("MN0000201", 95)]] }), "1001").p.left[0];
    expect(matched.status).toBe("matched");
    expect(matched.counterpart?.source).toBe("SCC credit request items");

    const differs = pair(data({ ...base, creditItems: [[item("MN0000201", 100)]] }), "1001").p.left[0];
    expect(differs.status).toBe("mismatch");
    expect(differs.difference).toBe(-5);

    const missing = pair(data({ ...base, creditItems: [[item("MN0000999", 10)]] }), "1001").p.left[0];
    expect(missing.status).toBe("not-found");
    expect(missing.missingFrom).toBe("Not found in credit requests");

    const none = pair(data(base), "1001").p.left[0];
    expect(none.status).toBe("no-data");
    expect(none.missingFrom).toBe("No credit data loaded");
  });

  it("an issued credit the worksheet does not record is not on the worksheet", () => {
    const d = data({
      worksheets: [ws("1001", [])], creditList: [cr("CR0000301", 50)], creditItems: [[item("MN0000300", 50)]],
    });
    const r = byInvoice(pair(d, "1001").p.right, "MN0000300");
    expect(r.group).toBe("Credit requests");
    expect(r.status).toBe("not-on-worksheet");
  });
});

describe("I7-AC-2/4/5: transfers appear on both stores", () => {
  const matchedPair = () =>
    data({
      worksheets: [ws("1001", [SELL("2026-01-08", "1002", -100)]), ws("1002", [BUY("2026-01-08", "1001", 100)])],
    });

  it("both-sides transfers: each store shows its own line, the counterpart and an other-store item", () => {
    const d = matchedPair();
    const results = runChecks(d);
    const key = results.find((r) => r.checkType === "Transfers" && r.status === "Matched")?.key as string;
    const a = buildPairing(d, results, "1001");
    const b = buildPairing(d, results, "1002");
    const la = a.left.find((i) => i.kind === "transfer") as PairItem;
    const lb = b.left.find((i) => i.kind === "transfer") as PairItem;
    expect(la.status).toBe("matched");
    expect(lb.status).toBe("matched");
    // The engine reports the pair once (lower store); both views link to that same key for review notes.
    expect(la.resultKeys).toEqual([key]);
    expect(lb.resultKeys).toEqual([key]);
    expect(la.counterpart).toEqual({ source: "Store 1002 worksheet", id: "Store 1002", date: "2026-01-08", amount: 100 });
    expect(lb.counterpart).toEqual({ source: "Store 1001 worksheet", id: "Store 1001", date: "2026-01-08", amount: -100 });
    const ra = a.right.find((i) => i.group === "Other stores' worksheets") as PairItem;
    expect(ra.status).toBe("matched");
    expect(ra.partnerId).toBe(la.id);
    expect(ra.amount).toBe(100);
    expect(b.right.find((i) => i.group === "Other stores' worksheets")?.partnerId).toBe(lb.id);
  });

  it("a one-sided transfer: not on the other worksheet, and the other store sees it as not on its worksheet", () => {
    const d = data({ worksheets: [ws("1001", [SELL("2026-01-08", "1002", -100)]), ws("1002", [])] });
    const results = runChecks(d);
    const a = buildPairing(d, results, "1001");
    const b = buildPairing(d, results, "1002");
    const la = a.left.find((i) => i.kind === "transfer") as PairItem;
    expect(la.status).toBe("not-found");
    expect(la.missingFrom).toBe("Not on Store 1002's worksheet");
    const rb = b.right.find((i) => i.kind === "other-store-line") as PairItem;
    expect(rb.status).toBe("not-on-worksheet");
    expect(rb.missingFrom).toBe("Not on this store's worksheet (other store lists it)");
    expect(rb.resultKeys).toEqual(la.resultKeys);
    // The engine's flag belongs to 1001, so 1002's own flag count does not include it.
    expect(b.summary.notOnWorksheet).toBe(1);
  });

  it("a wrong-sign pair is a mismatch on both stores", () => {
    const d = data({
      worksheets: [ws("1001", [SELL("2026-01-08", "1002", 100)]), ws("1002", [BUY("2026-01-08", "1001", 100)])],
    });
    const results = runChecks(d);
    for (const s of ["1001", "1002"]) {
      expect(buildPairing(d, results, s).left.find((i) => i.kind === "transfer")?.status).toBe("mismatch");
    }
  });

  it("counterpart store not loaded is no-data, not not-found", () => {
    const d = data({ worksheets: [ws("1001", [SELL("2026-01-08", "1003", -100)])] });
    const l = pair(d, "1001").p.left.find((i) => i.kind === "transfer") as PairItem;
    expect(l.status).toBe("no-data");
    expect(l.missingFrom).toBe("Store 1003's worksheet is not loaded");
  });

  it("the same two stores can have several transfers without crossing them", () => {
    const d = data({
      worksheets: [
        ws("1001", [SELL("2026-01-08", "1002", -100), SELL("2026-01-09", "1002", -40)]),
        ws("1002", [BUY("2026-01-08", "1001", 100)]),
      ],
    });
    const left = pair(d, "1001").p.left.filter((i) => i.kind === "transfer");
    expect(left.map((i) => i.status)).toEqual(["matched", "not-found"]);
  });
});

describe("I7 Codex round: transfer pairing fixes", () => {
  const later = (store: string, lines: WorksheetLine[]): Worksheet => ({
    ...ws(store, lines), beginDate: "2026-01-19", endDate: "2026-02-01",
  });

  it("an other-store transfer from another loaded period is not shown as not-on-worksheet", () => {
    const d = data({
      worksheets: [
        ws("1001", []),
        later("1001", [SELL("2026-01-20", "1002", -100)]),
        ws("1002", []),
        later("1002", [BUY("2026-01-20", "1001", 100)]),
      ],
    });
    const results = runChecks(d);
    const first = buildPairing(d, results, "1001", "2026-01-05");
    expect(first.right.filter((i) => i.kind === "other-store-line")).toEqual([]);
    expect(first.summary.notOnWorksheet).toBe(0);
    const second = buildPairing(d, results, "1001", "2026-01-19");
    const other = second.right.filter((i) => i.kind === "other-store-line");
    expect(other).toHaveLength(1);
    expect(other[0].status).toBe("matched");
  });

  it("a mismatched transfer's result key is in the full results but not in the higher store's own results", () => {
    const d = data({
      worksheets: [ws("1001", [SELL("2026-01-08", "1002", 100)]), ws("1002", [BUY("2026-01-08", "1001", 100)])],
    });
    const results = runChecks(d);
    const l = buildPairing(d, results, "1002").left.find((i) => i.kind === "transfer") as PairItem;
    expect(l.status).toBe("mismatch");
    const key = l.resultKeys[0];
    expect(results.some((r) => r.key === key)).toBe(true);
    // StoreDetail must therefore hand the review lookup every result, not just the store's own.
    expect(results.filter((r) => r.store === "1002").some((r) => r.key === key)).toBe(false);
  });

  it("a paired transfer links both ways (partnerId on the left and right item)", () => {
    const d = data({
      worksheets: [ws("1001", [SELL("2026-01-08", "1002", -100)]), ws("1002", [BUY("2026-01-08", "1001", 100)])],
    });
    const results = runChecks(d);
    for (const s of ["1001", "1002"]) {
      const p = buildPairing(d, results, s);
      const l = p.left.find((i) => i.kind === "transfer") as PairItem;
      const r = p.right.find((i) => i.kind === "other-store-line") as PairItem;
      expect(r.partnerId).toBe(l.id);
      expect(l.partnerId).toBe(r.id);
    }
  });
});

describe("I7-AC-4: checked inside the worksheet", () => {
  it("beverage and cash lines are not counted as unmatched", () => {
    const d = data({
      worksheets: [ws("1001", [line("food-cash", "2026-01-08", "", 12.5), line("beverage-delivery", "2026-01-07", "B1", 80)])],
    });
    const { p } = pair(d, "1001");
    const inside = p.left.filter((i) => i.status === "checked-inside-worksheet");
    expect(inside.map((i) => i.kind).sort()).toEqual(["beverage", "beverage", "cash"]);
    expect(p.summary.notFound + p.summary.mismatch + p.summary.notOnWorksheet).toBe(0);
    expect(p.summary.checkedInside).toBe(3);
  });
});

// Documented definition (ADR-0008): a store's view counts its own results plus any result one of its rows points at,
// so a transfer issue the engine reports under the lower store counts on both stores.
function viewedFlags(results: CheckResult[], p: StorePairing, s: string): number {
  const keys = new Set([...p.left, ...p.right].flatMap((i) => i.resultKeys));
  return results.filter((r) => r.status === "Flag" && (r.store === s || keys.has(r.key))).length;
}

describe("I7-AC-7: summary counts agree with the engine", () => {
  it("flags equal the flags in the store's view: own results plus transfer results shown on it (hand-built data)", () => {
    const d = data({
      worksheets: [
        ws("1001", [
          FD("2026-01-08", "MN0000102", 500), FD("2026-01-09", "MN0000999", 20), CM("2026-01-09", "MN0000201", -95),
          SELL("2026-01-08", "1002", -100), SELL("2026-01-10", "1003", -10), line("food-cash", "2026-01-08", "", 5),
        ]),
        ws("1002", [BUY("2026-01-08", "1001", 100), line("beverage-delivery", "2026-01-07", "B1", 80)]),
        ws("1003", []),
      ],
      orders: [order("2026-01-08", "MN0000102"), order("2026-01-09", "MN0000105")],
      invoices: [pdf("MN0000102", "2026-01-08", 520), pdf("MN0000105", "2026-01-09", 250)],
      creditItems: [[item("MN0000201", 95)]],
    });
    const results = runChecks(d);
    for (const s of ["1001", "1002", "1003"]) {
      const p = buildPairing(d, results, s);
      expect(p.summary.flags).toBe(viewedFlags(results, p, s));
      const keys = [...p.left, ...p.right].flatMap((i) => i.resultKeys);
      for (const r of results.filter((x) => x.store === s)) expect(keys).toContain(r.key);
    }
    const p = buildPairing(d, results, "1001");
    expect(p.summary.notFound).toBeGreaterThanOrEqual(2); // MN0000999 and the one-sided transfer
    expect(p.summary.mismatch).toBeGreaterThanOrEqual(1); // MN0000102 amount
    expect(p.summary.notOnWorksheet).toBeGreaterThanOrEqual(1); // MN0000105
  });

  it("matched left lines never carry an engine flag", () => {
    const d = data({
      worksheets: [ws("1001", [FD("2026-01-08", "MN0000102", 500)])],
      orders: [order("2026-01-08", "MN0000102")], invoices: [pdf("MN0000102", "2026-01-08", 520)],
    });
    const { results, p } = pair(d, "1001");
    const byKey = new Map(results.map((r) => [r.key, r]));
    for (const i of p.left.filter((x) => x.status === "matched")) {
      for (const k of i.resultKeys) expect(byKey.get(k)?.status).toBe("Matched");
    }
  });
});

describe("I7-AC-7: the synthetic fixtures (stores 1001 and 1002)", () => {
  const dir = path.resolve(__dirname, "../fixtures/generated");
  async function load(): Promise<SessionData> {
    const d = data({});
    for (const f of readdirSync(dir).sort()) {
      const p = await parseFile(readFileSync(path.join(dir, f)));
      if (p.kind === "worksheet") d.worksheets.push(p.data);
      else if (p.kind === "orders") d.orders.push(...p.data);
      else if (p.kind === "invoice-pdf") d.invoices.push(p.data);
      else if (p.kind === "credit-list") d.creditList.push(...p.data);
      else if (p.kind === "credit-items") d.creditItems.push(p.data);
    }
    return d;
  }

  it("covers every engine result and flags equal the flags in the store's view (own plus shown transfer results)", async () => {
    const d = await load();
    const results = runChecks(d);
    for (const s of ["1001", "1002"]) {
      const p = buildPairing(d, results, s);
      expect(p.summary.flags).toBe(viewedFlags(results, p, s));
      const keys = new Set([...p.left, ...p.right].flatMap((i) => i.resultKeys));
      for (const r of results.filter((x) => x.store === s)) expect(keys.has(r.key)).toBe(true);
    }
    const p1 = buildPairing(d, results, "1001");
    expect(byInvoice(p1.left, "MN0000101").status).toBe("matched");
    expect(byInvoice(p1.left, "MN0000102")).toMatchObject({ status: "mismatch", difference: -20 });
    expect(byInvoice(p1.left, "MN0000104").status).toBe("not-found");
    expect(byInvoice(p1.right, "MN0000105").status).toBe("not-on-worksheet");
    expect(byInvoice(p1.left, "MN0000201").status).toBe("mismatch");
  });

  it("store 1002 shows the transfer that the engine reports under 1001", async () => {
    const d = await load();
    const results = runChecks(d);
    const p2 = buildPairing(d, results, "1002");
    const t = p2.left.filter((i) => i.kind === "transfer");
    expect(t.length).toBeGreaterThan(0);
    expect(t.some((i) => i.status === "matched" && i.resultKeys.some((k) => results.find((r) => r.key === k)?.store === "1001"))).toBe(true);
  });
});

describe("I8-AC-5: Needs review count matches the store header", () => {
  it("AC-5: a transfer whose other store is not loaded counts as Needs review", () => {
    const d = data({ worksheets: [ws("1001", [SELL("2026-01-08", "1003", -100), SELL("2026-01-09", "1003", -50)])] });
    const { results, p } = pair(d, "1001");
    const headerToReview = results.filter((r) => r.store === "1001" && r.status === "Needs review").length;
    expect(headerToReview).toBe(2);
    expect(p.left.filter((i) => i.kind === "transfer").every((i) => i.status === "no-data")).toBe(true);
    expect(p.summary.needsReview).toBe(headerToReview);
  });

  it("AC-5: a cash line counts as Needs review in the bar, like the header's to-review figure", () => {
    const d = data({
      worksheets: [ws("1001", [SELL("2026-01-08", "1003", -100), line("food-cash", "2026-01-09", "", 25)])],
    });
    const { results, p } = pair(d, "1001");
    const headerToReview = results.filter((r) => r.store === "1001" && r.status === "Needs review").length;
    expect(headerToReview).toBe(2);
    expect(p.left.find((i) => i.kind === "cash")?.status).toBe("checked-inside-worksheet");
    expect(p.summary.needsReview).toBe(headerToReview);
  });
});

describe("I8-QA: a transfer issue reported under the lower store counts on the other store's view", () => {
  it("QA-4: the counterpart store's view keys and flags include the transfer issue it shows", () => {
    const d = data({
      worksheets: [
        ws("1001", [BUY("2026-01-08", "1002", 40)]),
        ws("1002", [SELL("2026-01-08", "1001", -50)]),
      ],
    });
    const { results, p: p2 } = pair(d, "1002");
    const shown = new Set([...p2.left, ...p2.right].flatMap((i) => i.resultKeys));
    const issues = results.filter((r) => shown.has(r.key) && r.status !== "Matched");
    expect(issues.length).toBeGreaterThan(0);
    for (const r of issues) expect(p2.viewKeys).toContain(r.key);
    expect(p2.summary.flags).toBe(issues.filter((r) => r.status === "Flag").length);
  });
});

describe("I8-QA: dashboard and store view share one per-store definition", () => {
  it("QA-5: store groups use the store-view counts; the overall total counts a shared transfer issue once", async () => {
    const { buildGroups, overall } = await import("@/lib/review");
    const { emptyProgress } = await import("@/lib/review");
    const d = data({
      worksheets: [ws("1001", [BUY("2026-01-08", "1002", 40)]), ws("1002", [SELL("2026-01-08", "1001", -50)])],
    });
    const results = runChecks(d);
    const groups = buildGroups(d, results, emptyProgress());
    expect(groups).toHaveLength(2);
    for (const g of groups) {
      const p = buildPairing(d, results, g.store, g.periodStart);
      expect(g.flags).toBe(p.summary.flags);
      expect(g.needsReview).toBe(p.summary.needsReview);
      expect(g.actionable).toBe(p.viewKeys.length);
    }
    const g2 = groups.find((g) => g.store === "1002") as (typeof groups)[number];
    expect(g2.actionable).toBeGreaterThan(0); // the issue the engine reports under 1001 is on 1002's card too
    const o = overall(groups, emptyProgress());
    const union = new Set(groups.flatMap((g) => g.view.map((r) => r.key)));
    expect(o.actionable).toBe(union.size);
    expect(o.actionable).toBeLessThanOrEqual(groups.reduce((n, g) => n + g.actionable, 0));
    expect(o.flags + o.needsReview).toBe(o.actionable);
  });
});
