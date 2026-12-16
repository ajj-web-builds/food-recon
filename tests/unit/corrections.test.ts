import { describe, expect, it } from "vitest";
import { runChecks } from "@/lib/checks";
import { affectedStores, applyCorrections, cleanCorrections, correctionsForItem, correctionTarget, logForStore, readOriginal, skippedCorrections, undoCorrection, validateCorrection } from "@/lib/corrections";
import { parseSessionJson, sessionToJson } from "@/lib/export";
import { buildPairing } from "@/lib/pairing";
import { buildRows, isIssueRow } from "@/lib/rows";
import { SESSION_VERSION, type Correction, type FoodLineKind, type InvoicePdf, type OrderRow, type Session, type SessionData, type Worksheet, type WorksheetLine } from "@/lib/types";

// Synthetic data only: stores 1001-1002, invoices like MN0000101.
let row = 1;
const line = (kind: FoodLineKind, date: string | null, invoice: string, amount: number | null): WorksheetLine => ({
  table: "food", kind, description: kind, date, invoice, amount, row: (row += 2), issues: [],
});
const ws = (store: string, lines: WorksheetLine[]): Worksheet => ({
  store, beginDate: "2026-01-05", endDate: "2026-01-18", lines,
  summary: {
    beginningFoodInventory: 0, totalFoodBought: 0, totalFoodSold: 0, endingFoodInventory: 0, totalFoodUsed: 0,
    totalFoodAndColaUsed: 0, beginningColaInventory: 0, totalColaBought: 0, totalColaSold: 0,
    endingColaInventory: 0, totalColaUsed: 0,
  },
});
const order = (date: string, invoice: string): OrderRow => ({
  orderDate: date, store: "1001", orderStatus: "Complete", invoice, salesOrder: "", stockShortage: "No Shortage", scc: "MN",
});
const pdf = (invoiceNo: string, invoiceDate: string, foodSubtotal: number): InvoicePdf => ({
  invoiceNo, invoiceDate, store: "1001", foodSubtotal, nonFoodSubtotal: null, totalTaxes: null, totalDue: null,
});
const data = (p: Partial<SessionData>): SessionData => ({ worksheets: [], orders: [], invoices: [], creditList: [], creditItems: [], ...p });
let n = 0;
const fix = (c: Pick<Correction, "target" | "field" | "original" | "value"> & Partial<Correction>): Correction => ({
  id: `c${(n += 1)}`, reason: "Synthetic reason", at: "2026-01-10T12:00:00.000Z", affectedStores: [], resultKeys: [], ...c,
});
const status = (d: SessionData, store: string) => buildPairing(d, runChecks(d), store);

// Store 1001 sells 100 to 1002; 1002's buy line says 90.
const transfers = () =>
  data({ worksheets: [ws("1001", [line("transfer-sell", "2026-01-08", "1002", -100)]), ws("1002", [line("transfer-buy", "2026-01-08", "1001", 90)])] });
const buyFix = fix({ target: { type: "worksheet-line", store: "1002", periodStart: "2026-01-05", index: 0 }, field: "amount", original: 90, value: 100 });

describe("I8 corrections", () => {
  it("AC-11: a correction overrides the line and never changes the source data", () => {
    const d = transfers();
    const before = JSON.stringify(d);
    const out = applyCorrections(d, [buyFix]);
    expect(out.worksheets[1].lines[0].amount).toBe(100);
    expect(JSON.stringify(d)).toBe(before);
    expect(readOriginal(d, buyFix.target, "amount")).toBe(90);
  });

  it("AC-11: a stale correction (original no longer matches) is skipped, not applied to the wrong value", () => {
    const stale = fix({ ...buyFix, original: 55 });
    expect(applyCorrections(transfers(), [stale]).worksheets[1].lines[0].amount).toBe(90);
  });

  it("AC-11: amount, date, invoice and store corrections each change their field; an adjustment changes no data", () => {
    const d = data({ worksheets: [ws("1001", [line("food-delivery", "2026-01-06", "MN0000101", 10)])] });
    const t = { type: "worksheet-line" as const, store: "1001", periodStart: "2026-01-05", index: 0 };
    const out = applyCorrections(d, [
      fix({ target: t, field: "amount", original: 10, value: 12 }),
      fix({ target: t, field: "date", original: "2026-01-06", value: "2026-01-07" }),
      fix({ target: t, field: "invoice", original: "MN0000101", value: "MN0000102" }),
      fix({ target: t, field: "adjustment", original: null, value: null }),
    ]);
    expect(out.worksheets[0].lines[0]).toMatchObject({ amount: 12, date: "2026-01-07", invoice: "MN0000102" });
    const tr = transfers();
    const s = fix({ target: { ...t, store: "1001" }, field: "store", original: "1002", value: "1003" });
    expect(applyCorrections(tr, [s]).worksheets[0].lines[0].invoice).toBe("1003");
  });

  it("AC-12: fixing a transfer on one store re-matches the other store's row, counts and flags", () => {
    const d = transfers();
    const mismatch = (s: string) => status(d, s).left.filter((i) => i.kind === "transfer")[0].status;
    expect(mismatch("1001")).toBe("mismatch");
    expect(mismatch("1002")).toBe("mismatch");
    const fixed = applyCorrections(d, [buyFix]);
    const p1 = status(fixed, "1001");
    expect(p1.left.filter((i) => i.kind === "transfer")[0].status).toBe("matched");
    expect(status(fixed, "1002").left.filter((i) => i.kind === "transfer")[0].status).toBe("matched");
    // The summary flags also count beverage-week flags in the fixture, so assert on the transfer rows only.
    const transferIssues = (x: SessionData) => buildRows(status(x, "1001")).filter((r) => r.group === "Transfers" && r.flags.length > 0);
    expect(transferIssues(fixed)).toHaveLength(0);
    expect(transferIssues(d)).toHaveLength(1);
    expect(p1.summary.flags).toBeLessThan(status(d, "1001").summary.flags);
    // Both stores changed; the log names the other one.
    expect(affectedStores(d, fixed, {}, "1002")).toEqual(["1001"]);
  });

  it("AC-12: a resolved row drops out of Issues only", () => {
    const d = transfers();
    const issues = (x: SessionData) => buildRows(status(x, "1001")).filter((r) => r.group === "Transfers" && isIssueRow(r));
    expect(issues(d)).toHaveLength(1);
    expect(issues(applyCorrections(d, [buyFix]))).toHaveLength(0);
  });

  it("AC-12: correcting an SCC invoice amount re-matches the worksheet line", () => {
    const d = data({
      worksheets: [ws("1001", [line("food-delivery", "2026-01-06", "MN0000101", 1559.01)])],
      orders: [order("2026-01-06", "MN0000101")],
      invoices: [pdf("MN0000101", "2026-01-06", 1569.01)],
    });
    expect(status(d, "1001").left.find((i) => i.kind === "food-invoice")?.status).toBe("mismatch");
    const c = fix({ target: { type: "scc-invoice", invoice: "MN0000101" }, field: "amount", original: 1569.01, value: 1559.01 });
    const fixed = applyCorrections(d, [c]);
    expect(status(fixed, "1001").left.find((i) => i.kind === "food-invoice")?.status).toBe("matched");
    expect(d.invoices[0].foodSubtotal).toBe(1569.01);
  });

  it("AC-11: the corrected cell can be found, so it shows the original struck through", () => {
    const fixed = applyCorrections(transfers(), [buyFix]);
    const p = status(fixed, "1002");
    const cell = p.left.find((i) => i.kind === "transfer")!;
    expect(correctionsForItem(cell, [buyFix], fixed).map((c) => c.id)).toEqual([buyFix.id]);
    const other = status(fixed, "1001").right.find((i) => i.kind === "other-store-line")!;
    expect(correctionsForItem(other, [buyFix], fixed)).toHaveLength(1);
    expect(correctionTarget(cell, fixed)?.target).toEqual(buyFix.target);
    expect(correctionTarget(other, fixed)?.target).toEqual(buyFix.target);
  });

  it("AC-13: undo (removing the correction) restores the original matching everywhere", () => {
    const d = transfers();
    const on = applyCorrections(d, [buyFix]);
    const off = applyCorrections(d, [buyFix].filter((c) => c.id !== buyFix.id));
    expect(runChecks(off)).toEqual(runChecks(d));
    expect(runChecks(on)).not.toEqual(runChecks(d));
  });

  it("AC-13: the log is per store: a store sees its own lines and corrections that changed it", () => {
    const logged = { ...buyFix, affectedStores: ["1001"] };
    expect(logForStore([logged], "1002")).toHaveLength(1);
    expect(logForStore([logged], "1001")).toHaveLength(1);
    expect(logForStore([logged], "1003")).toHaveLength(0);
  });
});

describe("I8 corrections: validation", () => {
  it("AC-11: a reason is required, and values are checked", () => {
    expect(validateCorrection("amount", "100", " ")).toMatchObject({ ok: false, field: "reason" });
    expect(validateCorrection("amount", "abc", "why")).toMatchObject({ ok: false, field: "value" });
    expect(validateCorrection("amount", "$1,559.01", "why")).toEqual({ ok: true, value: 1559.01 });
    expect(validateCorrection("date", "2026-02-30", "why")).toMatchObject({ ok: false, field: "value" });
    expect(validateCorrection("date", "1/7/2026", "why")).toEqual({ ok: true, value: "2026-01-07" });
    expect(validateCorrection("invoice", "<b>", "why")).toMatchObject({ ok: false, field: "value" });
    expect(validateCorrection("store", "01003", "why")).toEqual({ ok: true, value: "1003" });
    expect(validateCorrection("adjustment", "", "known timing")).toEqual({ ok: true, value: null });
  });
});

describe("I8 corrections: persistence", () => {
  const session = (corrections?: Correction[]): Session => ({
    version: SESSION_VERSION, id: "s", name: "n", savedAt: "2026-01-11T00:00:00.000Z", data: transfers(),
    progress: { reviews: {}, storeDone: {} }, ...(corrections ? { corrections } : {}),
  });

  it("AC-11: corrections survive JSON export and import", () => {
    const c = { ...buyFix, affectedStores: ["1001"], resultKeys: ["k1"] };
    const r = parseSessionJson(sessionToJson(session([c])));
    expect(r.ok && r.session.corrections).toEqual([c]);
  });

  it("AC-11: an old session without corrections still loads", () => {
    const r = parseSessionJson(sessionToJson(session()));
    expect(r.ok).toBe(true);
    expect(r.ok && r.session.corrections).toEqual([]);
  });

  it("AC-11: damaged corrections are dropped, not trusted", () => {
    const bad = [{ id: 1 }, { ...buyFix, field: "nope" }, { ...buyFix, target: { type: "x" } }, null, buyFix];
    expect(cleanCorrections(bad)).toEqual([buyFix]);
    expect(cleanCorrections("x")).toEqual([]);
  });
});

describe("I8 Codex review fixes", () => {
  const sccData = () =>
    data({
      worksheets: [ws("1001", [line("food-delivery", "2026-01-06", "MN0000101", 1559.01)])],
      orders: [order("2026-01-06", "MN0000101")],
      invoices: [pdf("MN0000101", "2026-01-06", 1569.01)],
    });
  const sccAmount = fix({ target: { type: "scc-invoice", invoice: "MN0000101" }, field: "amount", original: 1569.01, value: 1559.01 });

  it("AC-11: an adjustment on a paired right-hand cell resolves the partner's result keys", () => {
    const d = sccData();
    const p = status(d, "1001");
    const left = p.left.find((i) => i.kind === "food-invoice")!;
    const right = p.right.find((i) => i.kind === "scc-invoice")!;
    expect(left.resultKeys.length).toBeGreaterThan(0);
    expect(right.resultKeys).toEqual([]);
    expect(correctionTarget(right, d)?.resultKeys).toEqual([]);
    expect(correctionTarget(right, d, p.left.find((i) => i.id === right.partnerId))?.resultKeys).toEqual(left.resultKeys);
  });

  it("AC-11: an SCC correction whose original no longer matches is skipped and reported, not applied", () => {
    const refreshed = sccData();
    refreshed.invoices = [pdf("MN0000101", "2026-01-06", 1580)]; // the SCC data changed after the correction was made
    expect(applyCorrections(refreshed, [sccAmount]).invoices[0].foodSubtotal).toBe(1580);
    expect(skippedCorrections(refreshed, [sccAmount])).toEqual([sccAmount.id]);
    expect(skippedCorrections(sccData(), [sccAmount])).toEqual([]);
    expect(applyCorrections(sccData(), [sccAmount]).invoices[0].foodSubtotal).toBe(1559.01);
  });

  it("AC-13: undoing the first of two corrections to one field rebases the second, so data, log and badge agree", () => {
    const t = { type: "worksheet-line" as const, store: "1001", periodStart: "2026-01-05", index: 0 };
    const d = data({ worksheets: [ws("1001", [line("food-delivery", "2026-01-06", "MN0000101", 100)])] });
    const first = fix({ target: t, field: "amount", original: 100, value: 110 });
    const second = fix({ target: t, field: "amount", original: 110, value: 120 });
    const left = undoCorrection([first, second], first.id);
    expect(left.map((c) => c.id)).toEqual([second.id]);
    expect(left[0].original).toBe(100);
    expect(skippedCorrections(d, left)).toEqual([]);
    expect(applyCorrections(d, left).worksheets[0].lines[0].amount).toBe(120);
    // Undoing the later one leaves the first intact; undoing a middle one keeps the chain consistent.
    expect(applyCorrections(d, undoCorrection([first, second], second.id)).worksheets[0].lines[0].amount).toBe(110);
    const third = fix({ target: t, field: "amount", original: 120, value: 130 });
    const chain = undoCorrection([first, second, third], second.id);
    expect(applyCorrections(d, chain).worksheets[0].lines[0].amount).toBe(130);
    expect(skippedCorrections(d, chain)).toEqual([]);
  });

  it("AC-13: undoing an SCC invoice-number change sends later corrections back to the old number", () => {
    const d = sccData();
    const rename = fix({ target: { type: "scc-invoice", invoice: "MN0000101" }, field: "invoice", original: "MN0000101", value: "MN0000102" });
    const amount = fix({ target: { type: "scc-invoice", invoice: "MN0000102" }, field: "amount", original: 1569.01, value: 1559.01 });
    const left = undoCorrection([rename, amount], rename.id);
    expect(left[0].target).toEqual({ type: "scc-invoice", invoice: "MN0000101" });
    expect(skippedCorrections(d, left)).toEqual([]);
    expect(applyCorrections(d, left).invoices[0]).toMatchObject({ invoiceNo: "MN0000101", foodSubtotal: 1559.01 });
  });

  it("AC-13: an adjustment made from a store's view stays in that store's log and survives export/import", () => {
    const adj = fix({ target: { type: "scc-invoice", invoice: "MN0000101" }, field: "adjustment", original: null, value: null, store: "1001" });
    expect(logForStore([adj], "1001")).toHaveLength(1);
    expect(logForStore([adj], "1002")).toHaveLength(0);
    expect(cleanCorrections(JSON.parse(JSON.stringify([adj])))[0].store).toBe("1001");
  });
});
