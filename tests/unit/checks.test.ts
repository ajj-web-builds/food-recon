import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { linkCreditItems, runChecks, weeksOf, withinTolerance } from "@/lib/checks";
import type { CheckResult } from "@/lib/checks";
import { parseFile } from "@/lib/parse/detect";
import type {
  CreditItemRow, CreditRequestRow, FoodLineKind, InvoicePdf, OrderRow, SessionData, Worksheet, WorksheetLine,
} from "@/lib/types";

// ---- in-memory builders (synthetic data only) ----
let row = 1;
function line(kind: FoodLineKind, date: string | null, invoice: string | number, amount: number | null): WorksheetLine {
  return {
    table: kind === "beverage-delivery" ? "cola" : "food", kind, description: kind, date,
    invoice: String(invoice).trim(), amount, row: (row += 2), issues: [],
  };
}
const FD = (date: string, invoice: string, amount: number | null) => line("food-delivery", date, invoice, amount);
const BEV = (date: string, invoice: string, amount: number | null) => line("beverage-delivery", date, invoice, amount);

function ws(store: string, lines: WorksheetLine[], begin = "2026-01-05", end = "2026-01-18"): Worksheet {
  return {
    store, beginDate: begin, endDate: end, lines,
    summary: {
      beginningFoodInventory: 0, totalFoodBought: 0, totalFoodSold: 0, endingFoodInventory: 0, totalFoodUsed: 0,
      totalFoodAndColaUsed: 0, beginningColaInventory: 0, totalColaBought: 0, totalColaSold: 0,
      endingColaInventory: 0, totalColaUsed: 0,
    },
  };
}
const order = (date: string, invoice: string, store = "1001", orderStatus = "Complete"): OrderRow => ({
  orderDate: date, store, orderStatus, invoice, salesOrder: "", stockShortage: "No Shortage", scc: "MN",
});
const pdf = (invoiceNo: string, invoiceDate: string, foodSubtotal: number, store = "1001"): InvoicePdf => ({
  invoiceNo, invoiceDate, store, foodSubtotal, nonFoodSubtotal: null, totalTaxes: null, totalDue: null,
});
const item = (creditInvoiceNo: string, approvedAmt: number, o: Partial<CreditItemRow> = {}): CreditItemRow => ({
  status: "Issued", approvedQty: 1, crQty: 1, approvedAmt, creditInvoiceNo, itemDescription: "Synthetic item",
  item: "100001", uom: "EA", creditType: "", estCrAmt: approvedAmt, totalQty: 1, estTax: 0, unitPrice: approvedAmt,
  openQty: 0, ...o,
});
const cr = (crNo: string, o: Partial<CreditRequestRow> = {}): CreditRequestRow => ({
  store: "1001", submittedDate: "2026-01-09", crNo, status: "Issued", invoice: "MN0000101", salesOrderNo: "",
  invoiceDate: "2026-01-06", totalEstCrAmt: 95, totalItemsRequested: 2, ...o,
});
function data(p: Partial<SessionData>): SessionData {
  return { worksheets: [], orders: [], invoices: [], creditList: [], creditItems: [], ...p };
}
const codes = (rs: CheckResult[]) => rs.map((r) => r.code).sort();
const find = (rs: CheckResult[], code: string, invoice?: string) =>
  rs.find((r) => r.code === code && (invoice === undefined || r.invoice === invoice));

describe("AC-12: result model and tolerance", () => {
  it("every result carries the full model", () => {
    const rs = runChecks(data({
      worksheets: [ws("1001", [FD("2026-01-08", "MN0000102", 500)])],
      orders: [order("2026-01-08", "MN0000102")], invoices: [pdf("MN0000102", "2026-01-08", 520)],
    }));
    const r = find(rs, "AMOUNT_DIFFERS", "MN0000102") as CheckResult;
    expect(r).toMatchObject({
      status: "Flag", checkType: "Food invoices", store: "1001", date: "2026-01-08", invoice: "MN0000102",
      worksheetAmount: 500, sourceAmount: 520, difference: -20,
    });
    expect(r.reason).toMatch(/differs/);
    expect(r.source).toMatch(/PDF/);
    expect(new Set(rs.map((x) => x.key)).size).toBe(rs.length);
  });

  it("AC-7: $0.01 tolerance boundary", () => {
    expect(withinTolerance(100, 100.01)).toBe(true);
    expect(withinTolerance(100, 100.02)).toBe(false);
    expect(withinTolerance(100.004, 100)).toBe(true); // rounds to cents first
    const mk = (amt: number) => runChecks(data({
      worksheets: [ws("1001", [FD("2026-01-06", "MN0000101", amt)])],
      orders: [order("2026-01-06", "MN0000101")], invoices: [pdf("MN0000101", "2026-01-06", 100)],
    })).filter((r) => r.checkType === "Food invoices");
    expect(codes(mk(100.01))).toEqual(["MATCHED"]);
    expect(codes(mk(100.02))).toEqual(["AMOUNT_DIFFERS"]);
  });
});

describe("AC-7: food invoice check", () => {
  const base = (lines: WorksheetLine[], extra: Partial<SessionData> = {}) =>
    runChecks(data({ worksheets: [ws("1001", lines)], ...extra })).filter((r) => r.checkType === "Food invoices");

  it("MATCHED, including 3-4 decimal and integer amounts and numeric invoice text", () => {
    const rs = base(
      [FD("2026-01-06", "MN0000101", 1234.5678), FD("2026-01-08", "MN0000102", 500)],
      {
        orders: [order("2026-01-06", "MN0000101"), order("2026-01-08", "MN0000102")],
        invoices: [pdf("MN0000101", "2026-01-06", 1234.57), pdf("MN0000102", "2026-01-08", 500)],
      },
    );
    expect(codes(rs)).toEqual(["MATCHED", "MATCHED"]);
  });

  it("MISSING_FROM_WORKSHEET", () => {
    const rs = base([], { orders: [order("2026-01-06", "MN0000101")] });
    expect(codes(rs)).toEqual(["MISSING_FROM_WORKSHEET"]);
    expect(rs[0].status).toBe("Flag");
  });

  it("MISSING_FROM_WORKSHEET ignores invoices outside the period and other stores", () => {
    const rs = base([], { orders: [order("2026-02-06", "MN0000101"), order("2026-01-06", "MN0000999", "1002")] });
    expect(rs).toEqual([]);
  });

  it("NOT_IN_SCC suggests the nearest unmatched SCC invoice within 3 days", () => {
    const rs = base([FD("2026-01-15", "MN0000104", 300)], {
      orders: [order("2026-01-15", "MN0000105"), order("2026-01-12", "MN0000108")],
    });
    const r = find(rs, "NOT_IN_SCC") as CheckResult;
    expect(r.status).toBe("Flag");
    expect(r.suggestion).toBe("MN0000105");
    expect(r.reason).toContain("Possible match: MN0000105");
    expect(find(rs, "MISSING_FROM_WORKSHEET", "MN0000105")).toBeDefined();
  });

  it("NOT_IN_SCC tie-breaks by closest PDF amount and gives no suggestion beyond 3 days", () => {
    const tie = base([FD("2026-01-15", "MN0000104", 300)], {
      orders: [order("2026-01-14", "MN0000105"), order("2026-01-16", "MN0000106")],
      invoices: [pdf("MN0000105", "2026-01-14", 900), pdf("MN0000106", "2026-01-16", 301)],
    });
    expect(find(tie, "NOT_IN_SCC")?.suggestion).toBe("MN0000106");
    const far = base([FD("2026-01-15", "MN0000104", 300)], { orders: [order("2026-01-10", "MN0000105")] });
    expect(find(far, "NOT_IN_SCC")?.suggestion).toBeUndefined();
  });

  it("DATE_DIFFERS shows both dates and days apart", () => {
    const rs = base([FD("2026-01-17", "MN0000106", 410)], {
      orders: [order("2026-01-16", "MN0000106")], invoices: [pdf("MN0000106", "2026-01-16", 410)],
    });
    expect(codes(rs)).toEqual(["DATE_DIFFERS"]);
    expect(rs[0].reason).toContain("2026-01-17");
    expect(rs[0].reason).toContain("2026-01-16");
    expect(rs[0].reason).toContain("1 day apart");
    expect(rs[0].sourceAmount).toBe(410); // PDF Food SUBTOTAL shown when a PDF is loaded
  });

  it("uses the order date when no PDF is loaded", () => {
    const rs = base([FD("2026-01-06", "MN0000101", 100)], { orders: [order("2026-01-07", "MN0000101")] });
    expect(codes(rs)).toEqual(["DATE_DIFFERS", "NEEDS_PDF"].sort());
  });

  it("AMOUNT_DIFFERS reports the difference", () => {
    const rs = base([FD("2026-01-08", "MN0000102", 500)], {
      orders: [order("2026-01-08", "MN0000102")], invoices: [pdf("MN0000102", "2026-01-08", 520)],
    });
    expect(codes(rs)).toEqual(["AMOUNT_DIFFERS"]);
    expect(rs[0].difference).toBe(-20);
  });

  it("NEEDS_PDF is Needs review", () => {
    const rs = base([FD("2026-01-08", "MN0000102", 500)], { orders: [order("2026-01-08", "MN0000102")] });
    expect(rs).toHaveLength(1);
    expect(rs[0]).toMatchObject({ code: "NEEDS_PDF", status: "Needs review", reason: "Needs PDF to verify amount." });
  });

  it("DUPLICATE_INVOICE sums lines and names the likely-wrong extra line", () => {
    const rs = base([FD("2026-01-13", "MN0000103", 800), FD("2026-01-13", "MN0000103", 30)], {
      orders: [order("2026-01-13", "MN0000103")], invoices: [pdf("MN0000103", "2026-01-13", 800)],
    });
    expect(codes(rs)).toEqual(["DUPLICATE_INVOICE"]);
    expect(rs[0]).toMatchObject({ worksheetAmount: 830, sourceAmount: 800, difference: 30, status: "Flag" });
    expect(rs[0].details).toHaveLength(2);
    expect(rs[0].reason).toContain("extra line is the likely error");
  });

  it("only Complete orders count as invoices; others are Needs review", () => {
    const rs = base([], { orders: [order("2026-01-06", "MN0000101", "1001", "Cancelled")] });
    expect(rs).toHaveLength(1);
    expect(rs[0]).toMatchObject({ code: "ORDER_NOT_COMPLETE", status: "Needs review" });
    const onSheet = base([FD("2026-01-06", "MN0000101", 100)], {
      orders: [order("2026-01-06", "MN0000101", "1001", "Cancelled")],
    });
    expect(codes(onSheet)).toEqual(["ORDER_NOT_COMPLETE"]);
  });

  it("matches zero-padded store ids in orders", () => {
    const rs = base([FD("2026-01-06", "MN0000101", 100)], {
      orders: [order("2026-01-06", "MN0000101", "01001")], invoices: [pdf("MN0000101", "2026-01-06", 100)],
    });
    expect(codes(rs)).toEqual(["MATCHED"]);
  });
});

describe("AC-8: credit memo check", () => {
  const memo = (invoice: string, amount: number) => line("credit-memo", "2026-01-09", invoice, amount);
  const run = (lines: WorksheetLine[], extra: Partial<SessionData>, opts = {}) =>
    runChecks(data({ worksheets: [ws("1001", lines)], ...extra }), opts).filter((r) => r.checkType === "Credits");

  it("CREDIT_NOT_FOUND is a Flag when items files are loaded, Needs review when none are", () => {
    const flag = run([memo("MN0000201", -100)], { creditItems: [[item("MN0000299", 50)]] });
    expect(flag[0]).toMatchObject({ code: "CREDIT_NOT_FOUND", status: "Flag" });
    const review = run([memo("MN0000201", -100)], {});
    expect(review[0]).toMatchObject({ code: "CREDIT_NOT_FOUND", status: "Needs review" });
    expect(review[0].reason).toContain("Upload the credit items file");
  });

  it("matches on all items or excluding fee lines, and says which", () => {
    const items = [[item("MN0000201", 80), item("MN0000201", 15, { item: "DC", itemDescription: "Delivery Service Admin Fee" })]];
    const all = run([memo("MN0000201", -95)], { creditItems: items });
    expect(all[0]).toMatchObject({ code: "MATCHED", status: "Matched", sourceAmount: 95 });
    expect(all[0].reason).toContain("all items");
    const noFee = run([memo("MN0000201", -80)], { creditItems: items });
    expect(noFee[0]).toMatchObject({ code: "MATCHED", sourceAmount: 80 });
    expect(noFee[0].reason).toContain("excluding fee");
  });

  it("CREDIT_AMOUNT_DIFFERS shows both totals", () => {
    const items = [[item("MN0000201", 80), item("MN0000201", 15, { item: "DC" })]];
    const rs = run([memo("MN0000201", -100)], { creditItems: items });
    expect(rs[0]).toMatchObject({ code: "CREDIT_AMOUNT_DIFFERS", status: "Flag", worksheetAmount: -100, sourceAmount: 95, difference: 5 });
    expect(rs[0].reason).toContain("$95.00");
    expect(rs[0].reason).toContain("$80.00");
  });

  it("tolerates $0.01 and ignores non-Issued item rows in sums", () => {
    const items = [[item("MN0000201", 100.01), item("MN0000201", 40, { status: "Rejected" })]];
    expect(run([memo("MN0000201", -100)], { creditItems: items })[0].code).toBe("MATCHED");
  });

  it("Needs review when no item is Issued", () => {
    const rs = run([memo("MN0000201", -100)], { creditItems: [[item("MN0000201", 100, { status: "Rejected" })]] });
    expect(rs[0]).toMatchObject({ code: "CREDIT_NOT_ISSUED", status: "Needs review" });
  });

  it("CREDIT_MISSING_FROM_WORKSHEET for an Issued linked credit; Rejected/Cancelled/Draft are ignored", () => {
    const items = [[item("MN0000201", 80), item("MN0000201", 15, { item: "DC" })]];
    const rs = run([], { creditItems: items, creditList: [cr("700001")] });
    expect(codes(rs)).toEqual(["CREDIT_MISSING_FROM_WORKSHEET"]);
    expect(rs[0]).toMatchObject({ status: "Flag", invoice: "MN0000201", sourceAmount: 95 });
    for (const status of ["Rejected", "Cancelled", "Draft"]) {
      expect(run([], { creditItems: items, creditList: [cr("700001", { status })] })).toEqual([]);
    }
  });

  it("ignores credit requests outside the period or at other stores", () => {
    const items = [[item("MN0000201", 80), item("MN0000201", 15, { item: "DC" })]];
    expect(run([], { creditItems: items, creditList: [cr("700001", { submittedDate: "2026-02-01" })] })).toEqual([]);
    expect(run([], { creditItems: items, creditList: [cr("700001", { store: "01002" })] })).toEqual([]);
  });

  it("Issued list row with no items file loaded is Needs review", () => {
    const rs = run([], { creditList: [cr("700001")] });
    expect(rs[0]).toMatchObject({ code: "CREDIT_ITEMS_NOT_LINKED", status: "Needs review" });
    expect(rs[0].reason).toContain("Upload");
  });

  it("items files auto-link by total and count, can be linked manually, and ambiguity stays unlinked", () => {
    const files = [[item("MN0000201", 80), item("MN0000201", 15)], [item("MN0000202", 50)]];
    const list = [cr("700001"), cr("700002", { totalEstCrAmt: 50, totalItemsRequested: 1 })];
    expect(linkCreditItems(list, files).map((c) => c?.crNo)).toEqual(["700001", "700002"]);
    const dup = [cr("700001"), cr("700009")];
    expect(linkCreditItems(dup, [files[0]])).toEqual([null]);
    expect(linkCreditItems(dup, [files[0]], { 0: "700009" })[0]?.crNo).toBe("700009");
    // manual link drives CREDIT_MISSING_FROM_WORKSHEET
    const rs = runChecks(data({ worksheets: [ws("1001", [])], creditItems: [files[0]], creditList: dup }), { creditLinks: { 0: "700001" } });
    expect(rs.filter((r) => r.code === "CREDIT_MISSING_FROM_WORKSHEET")).toHaveLength(1);
  });
});

describe("AC-9: transfer check", () => {
  const sell = (date: string, to: string | number, amount: number) => line("transfer-sell", date, to, amount);
  const buy = (date: string, from: string | number, amount: number) => line("transfer-buy", date, from, amount);
  const run = (a: WorksheetLine[], b?: WorksheetLine[], periodB: [string, string] = ["2026-01-05", "2026-01-18"]) =>
    runChecks(data({ worksheets: [ws("1001", a), ...(b ? [ws("1002", b, ...periodB)] : [])] }))
      .filter((r) => r.checkType === "Transfers");

  it("MATCHED is reported once for a pair, and numeric invoice cells work", () => {
    const rs = run([sell("2026-01-07", 1002, -200)], [buy("2026-01-07", "1001", 200)]);
    expect(rs).toHaveLength(1);
    expect(rs[0]).toMatchObject({ code: "MATCHED", status: "Matched" });
    expect(rs[0].details).toHaveLength(2);
  });

  it("pairs when the Buy side holds the lines (order independent) and never reuses a line", () => {
    const rs = run(
      [sell("2026-01-07", "1002", -200), sell("2026-01-07", "1002", -200)],
      [buy("2026-01-07", "1001", 200)],
    );
    expect(codes(rs)).toEqual(["MATCHED", "TRANSFER_NO_MIRROR"]);
  });

  it("exact date+amount is preferred over amount-only", () => {
    const rs = run(
      [sell("2026-01-07", "1002", -200)],
      [buy("2026-01-09", "1001", 200), buy("2026-01-07", "1001", 200)],
    );
    expect(find(rs, "MATCHED")).toBeDefined();
    expect(find(rs, "TRANSFER_NO_MIRROR")).toBeDefined(); // the leftover 01/09 Buy has no Sell
  });

  it("TRANSFER_NO_MIRROR when counterpart covers the date", () => {
    const rs = run([sell("2026-01-11", "1002", -60)], []);
    expect(rs[0]).toMatchObject({ code: "TRANSFER_NO_MIRROR", status: "Flag" });
  });

  it("TRANSFER_COUNTERPART_NOT_UPLOADED is Needs review", () => {
    const rs = run([sell("2026-01-09", "1003", -75)]);
    expect(rs[0]).toMatchObject({ code: "TRANSFER_COUNTERPART_NOT_UPLOADED", status: "Needs review" });
    expect(rs[0].reason).toBe("Upload store 1003 to verify.");
  });

  it("counterpart period not covering the date is Needs review", () => {
    const rs = run([sell("2026-01-09", "1002", -75)], [], ["2026-02-02", "2026-02-15"]);
    expect(rs[0]).toMatchObject({ code: "TRANSFER_COUNTERPART_PERIOD", status: "Needs review" });
  });

  it("TRANSFER_DATE_DIFFERS", () => {
    const rs = run([sell("2026-01-07", "1002", -200)], [buy("2026-01-08", "1001", 200)]);
    expect(rs).toHaveLength(1);
    expect(rs[0]).toMatchObject({ code: "TRANSFER_DATE_DIFFERS", status: "Flag" });
  });

  it("TRANSFER_AMOUNT_DIFFERS shows both amounts and the difference", () => {
    const rs = run([sell("2026-01-07", "1002", -200)], [buy("2026-01-07", "1001", 150)]);
    expect(rs).toHaveLength(1);
    expect(rs[0]).toMatchObject({ code: "TRANSFER_AMOUNT_DIFFERS", status: "Flag", worksheetAmount: -200, sourceAmount: 150, difference: -50 });
  });

  it("TRANSFER_WRONG_SIGN (Buy negative) pairs on absolute value", () => {
    const rs = run([buy("2026-01-14", "1002", -40)], [sell("2026-01-14", "1001", -40)]);
    expect(rs).toHaveLength(1);
    expect(rs[0].code).toBe("TRANSFER_WRONG_SIGN");
    expect(rs[0].reason).toContain("Buy");
  });

  it("TRANSFER_WRONG_SIGN (Sell positive)", () => {
    const rs = run([sell("2026-01-14", "1002", 40)], [buy("2026-01-14", "1001", 40)]);
    expect(codes(rs)).toEqual(["TRANSFER_WRONG_SIGN"]);
  });

  it("TRANSFER_BAD_STORE_VALUE (1002.1) is flagged but still pairs on the integer part", () => {
    const rs = run([sell("2026-01-07", "1002.1", -200)], [buy("2026-01-07", "1001", 200)]);
    expect(codes(rs)).toEqual(["MATCHED", "TRANSFER_BAD_STORE_VALUE"]);
    const alone = run([sell("2026-01-11", "1002.1", -60)], []);
    expect(codes(alone)).toEqual(["TRANSFER_BAD_STORE_VALUE", "TRANSFER_NO_MIRROR"]);
  });

  it("transfer to the same store is a Flag", () => {
    const rs = run([sell("2026-01-07", "1001", -20)]);
    expect(rs).toHaveLength(1);
    expect(rs[0]).toMatchObject({ code: "TRANSFER_SELF", status: "Flag" });
  });

  it("zero-padded counterpart values are normalized", () => {
    const rs = run([sell("2026-01-07", "01002", -200)], [buy("2026-01-07", "1001", 200)]);
    expect(codes(rs)).toEqual(["MATCHED"]);
  });
});

describe("AC-10: beverage check", () => {
  const run = (lines: WorksheetLine[], begin = "2026-01-05", end = "2026-01-18") =>
    runChecks(data({ worksheets: [ws("1001", lines, begin, end)] })).filter((r) => r.checkType === "Beverage");

  it("weeks are Monday to Sunday", () => {
    expect(weeksOf("2026-01-05", "2026-01-18")).toEqual([
      { start: "2026-01-05", end: "2026-01-11", full: true },
      { start: "2026-01-12", end: "2026-01-18", full: true },
    ]);
    expect(weeksOf("2026-01-07", "2026-01-18").map((w) => w.full)).toEqual([false, true]);
  });

  it("MATCHED for one complete delivery per week", () => {
    const rs = run([BEV("2026-01-07", "100001", 400), BEV("2026-01-15", "100002", 390)]);
    expect(codes(rs)).toEqual(["MATCHED", "MATCHED"]);
  });

  it("BEV_MISSING", () => {
    const rs = run([BEV("2026-01-07", "100001", 400)]);
    expect(find(rs, "BEV_MISSING")).toMatchObject({ status: "Flag", date: "2026-01-12" });
  });

  it("BEV_MULTIPLE lists each delivery", () => {
    const rs = run([BEV("2026-01-06", "100001", 400), BEV("2026-01-09", "100002", 100), BEV("2026-01-15", "100003", 1)]);
    const r = find(rs, "BEV_MULTIPLE") as CheckResult;
    expect(r.status).toBe("Flag");
    expect(r.details).toHaveLength(2);
  });

  it("BEV_INCOMPLETE for missing invoice or amount <= 0", () => {
    const rs = run([BEV("2026-01-07", "", 400), BEV("2026-01-15", "100002", 0)]);
    expect(codes(rs)).toEqual(["BEV_INCOMPLETE", "BEV_INCOMPLETE"]);
    expect(codes(run([BEV("2026-01-07", "100001", null), BEV("2026-01-15", "100002", -5)]))).toEqual(["BEV_INCOMPLETE", "BEV_INCOMPLETE"]);
  });

  it("partial weeks are Needs review", () => {
    const rs = run([BEV("2026-01-15", "100002", 390)], "2026-01-07", "2026-01-18");
    expect(find(rs, "BEV_PARTIAL_WEEK")).toMatchObject({ status: "Needs review", date: "2026-01-05" });
    expect(find(rs, "MATCHED")).toBeDefined();
    const tail = run([], "2026-01-05", "2026-01-15");
    expect(codes(tail)).toEqual(["BEV_MISSING", "BEV_PARTIAL_WEEK"]);
  });
});

describe("AC-11: Food Bought (Cash)", () => {
  it("every cash line is Needs review", () => {
    const rs = runChecks(data({
      worksheets: [ws("1001", [line("food-cash", "2026-01-12", 7, 25), line("food-cash", "2026-01-13", "8", 10.5)])],
    })).filter((r) => r.checkType === "Cash");
    expect(rs).toHaveLength(2);
    for (const r of rs) {
      expect(r).toMatchObject({ code: "CASH_REVIEW", status: "Needs review" });
      expect(r.reason).toContain("Cash purchase -- no document to check, confirm receipt");
    }
  });
});

describe("AC-4/AC-12: unknown worksheet lines", () => {
  it("AC-12: every unknown line becomes a Needs review result", () => {
    const rs = runChecks(data({
      worksheets: [ws("1001", [line("unknown", "2026-01-12", 7, 25), line("unknown", "2026-01-13", 8, 10.5)])],
    })).filter((r) => r.checkType === "Worksheet lines");
    expect(rs).toHaveLength(2);
    for (const r of rs) {
      expect(r).toMatchObject({ code: "UNKNOWN_LINE_TYPE", status: "Needs review", reason: "Needs review: unknown line type" });
    }
  });
});

describe("AC-23: reference scenario from the synthetic fixtures (stores 1001 and 1002)", () => {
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

  it("produces the expected result for every scenario", async () => {
    const rs = runChecks(await load());
    const s1 = rs.filter((r) => r.store === "1001");
    const get = (code: string, invoice: string) => find(s1, code, invoice);

    expect(get("MATCHED", "MN0000101")).toBeDefined();
    expect(get("AMOUNT_DIFFERS", "MN0000102")).toMatchObject({ difference: -20 });
    expect(get("DUPLICATE_INVOICE", "MN0000103")).toBeDefined();
    expect(get("NOT_IN_SCC", "MN0000104")?.suggestion).toBe("MN0000105");
    expect(get("MISSING_FROM_WORKSHEET", "MN0000105")).toBeDefined();
    expect(get("DATE_DIFFERS", "MN0000106")).toBeDefined();
    expect(get("CREDIT_AMOUNT_DIFFERS", "MN0000201")).toBeDefined();
    expect(get("MATCHED", "MN0000202")).toBeDefined();
    expect(s1.filter((r) => r.code === "CREDIT_MISSING_FROM_WORKSHEET")).toEqual([]);

    expect(find(s1, "MATCHED", "1002")?.checkType).toBe("Transfers");
    expect(get("TRANSFER_COUNTERPART_NOT_UPLOADED", "1003")?.status).toBe("Needs review");
    expect(s1.filter((r) => r.code === "TRANSFER_NO_MIRROR")).toHaveLength(1);
    expect(s1.filter((r) => r.code === "TRANSFER_WRONG_SIGN")).toHaveLength(1);
    expect(s1.filter((r) => r.code === "TRANSFER_BAD_STORE_VALUE")).toHaveLength(1);

    expect(s1.filter((r) => r.code === "CASH_REVIEW")).toHaveLength(1);
    expect(s1.filter((r) => r.code === "BEV_MISSING")).toHaveLength(1);
    expect(s1.filter((r) => r.checkType === "Beverage" && r.status === "Matched")).toHaveLength(1);

    const s2 = rs.filter((r) => r.store === "1002");
    expect(s2.filter((r) => r.status !== "Matched")).toEqual([]);
    expect(s2.map((r) => r.checkType).sort()).toEqual(["Beverage", "Beverage", "Food invoices"]);
  });

  it("results are ordered flags first and deterministic", async () => {
    const d = await load();
    const a = runChecks(d);
    expect(runChecks(d).map((r) => r.key)).toEqual(a.map((r) => r.key));
    const order = a.map((r) => r.status);
    expect(order.lastIndexOf("Flag")).toBeLessThan(order.indexOf("Needs review"));
    expect(order.lastIndexOf("Needs review")).toBeLessThan(order.indexOf("Matched"));
  });
});
