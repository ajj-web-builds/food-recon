import { describe, expect, it } from "vitest";
import { runChecks } from "@/lib/checks";
import { hasNoLetters, invoiceKey, invoicePrefix } from "@/lib/invoice-key";
import { buildPairing } from "@/lib/pairing";
import { buildRows } from "@/lib/rows";
import type { CreditItemRow, FoodLineKind, InvoicePdf, OrderRow, SessionData, Worksheet, WorksheetLine } from "@/lib/types";

// Synthetic data only: stores 1001-1002, invoices like MN0473528.
let rowNo = 1;
const line = (kind: FoodLineKind, date: string | null, invoice: string, amount: number | null): WorksheetLine => ({
  table: "food", kind, description: kind, date, invoice, amount, row: (rowNo += 2), issues: [],
});
const FD = (invoice: string, amount = 100, date = "2026-01-06") => line("food-delivery", date, invoice, amount);
const ws = (lines: WorksheetLine[]): Worksheet => ({
  store: "1001", beginDate: "2026-01-05", endDate: "2026-01-18", lines,
  summary: {
    beginningFoodInventory: 0, totalFoodBought: 0, totalFoodSold: 0, endingFoodInventory: 0, totalFoodUsed: 0,
    totalFoodAndColaUsed: 0, beginningColaInventory: 0, totalColaBought: 0, totalColaSold: 0,
    endingColaInventory: 0, totalColaUsed: 0,
  },
});
const order = (invoice: string, date = "2026-01-06"): OrderRow => ({
  orderDate: date, store: "1001", orderStatus: "Complete", invoice, salesOrder: "", stockShortage: "No Shortage", scc: "MN",
});
const pdf = (invoiceNo: string, foodSubtotal = 100, invoiceDate = "2026-01-06"): InvoicePdf => ({
  invoiceNo, invoiceDate, store: "1001", foodSubtotal, nonFoodSubtotal: null, totalTaxes: null, totalDue: null,
});
const data = (p: Partial<SessionData>): SessionData => ({
  worksheets: [], orders: [], invoices: [], creditList: [], creditItems: [], ...p,
});
const rowsOf = (d: SessionData) => buildRows(buildPairing(d, runChecks(d), "1001")).filter((r) => r.group === "Invoices");

describe("I10 invoice key", () => {
  it("AC-I1: the key drops a 2-letter prefix (any case) and leading zeros", () => {
    for (const id of ["0473528", "473528", "MN0473528", "mn0473528", " MN0473528 "]) expect(invoiceKey(id)).toBe("473528");
    expect(invoiceKey("MN0000")).toBe("0");
  });

  it("AC-I1: ids that do not fit the pattern fall back to the trimmed upper-case id", () => {
    expect(invoiceKey(" abc-12 ")).toBe("ABC-12");
    expect(invoiceKey("M0473528")).toBe("M0473528");
    expect(invoiceKey("")).toBe("");
  });

  it("AC-I2: the prefix is upper-cased, or null", () => {
    expect(invoicePrefix("mn0473528")).toBe("MN");
    expect(invoicePrefix("0473528")).toBeNull();
    expect(invoicePrefix("abc")).toBeNull();
    expect(hasNoLetters("0473528")).toBe(true);
    expect(hasNoLetters("MN0473528")).toBe(false);
  });

  it("AC-I1: a worksheet entry without letters pairs with the full SCC id (engine and rows), shown in full on the right", () => {
    const d = data({ worksheets: [ws([FD("0473528")])], orders: [order("MN0473528")], invoices: [pdf("MN0473528")] });
    const results = runChecks(d);
    expect(results.filter((r) => r.checkType === "Food invoices").map((r) => r.code)).toEqual(["MATCHED"]);
    const rows = rowsOf(d);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("matched");
    expect(rows[0].left?.invoice).toBe("0473528"); // exactly what was entered (AC-I5)
    expect(rows[0].right?.invoice).toBe("MN0473528");
  });

  it("AC-I1: an SCC invoice with a matching key is not also reported missing from the worksheet", () => {
    const d = data({ worksheets: [ws([FD("473528")])], orders: [order("MN0473528")], invoices: [pdf("MN0473528")] });
    expect(runChecks(d).some((r) => r.code === "MISSING_FROM_WORKSHEET" || r.code === "NOT_IN_SCC")).toBe(false);
  });

  it("AC-I1: duplicate lines entered differently group under one key", () => {
    const d = data({ worksheets: [ws([FD("0473528", 40), FD("MN0473528", 60)])], orders: [order("MN0473528")], invoices: [pdf("MN0473528", 100)] });
    const codes = runChecks(d).filter((r) => r.checkType === "Food invoices").map((r) => r.code);
    expect(codes).toEqual(["DUPLICATE_INVOICE"]);
  });

  it("AC-I1: credits keyed by invoice number pair on the key", () => {
    const item: CreditItemRow = {
      status: "Issued", approvedQty: 1, crQty: 1, approvedAmt: 95, creditInvoiceNo: "MN0000201", itemDescription: "Item",
      item: "X", uom: "EA", creditType: "", estCrAmt: 95, totalQty: 1, estTax: 0, unitPrice: 95, openQty: 0,
    };
    const d = data({ worksheets: [ws([line("credit-memo", "2026-01-09", "0000201", -95)])], creditItems: [[item]] });
    const res = runChecks(d).filter((r) => r.checkType === "Credits");
    expect(res.map((r) => r.code)).toEqual(["MATCHED"]);
  });

  it("AC-I2: a different prefix still pairs, and is a flagged issue with the flag text", () => {
    const d = data({ worksheets: [ws([FD("MX0473528")])], orders: [order("MN0473528")], invoices: [pdf("MN0473528")] });
    const res = runChecks(d).filter((r) => r.checkType === "Food invoices");
    expect(res.map((r) => r.code)).toEqual(["PREFIX_DIFFERS"]);
    expect(res[0].status).toBe("Flag");
    const rows = rowsOf(d);
    expect(rows).toHaveLength(1);
    expect(rows[0].right?.invoice).toBe("MN0473528");
    expect(rows[0].status).toBe("mismatch");
    expect(rows[0].flags).toContain("Prefix differs: MX vs MN");
  });

  it("AC-I2: the same prefix in another case is not a difference", () => {
    const d = data({ worksheets: [ws([FD("mn0473528")])], orders: [order("MN0473528")], invoices: [pdf("MN0473528")] });
    expect(runChecks(d).some((r) => r.code === "PREFIX_DIFFERS")).toBe(false);
  });

  it("AC-I3: PULSE 4.0 is a neutral chip and not an issue", () => {
    const d = data({ worksheets: [ws([FD("0473528")])], orders: [order("MN0473528")], invoices: [pdf("MN0473528")] });
    const row = rowsOf(d)[0];
    expect(row.left?.chips).toEqual(["PULSE 4.0"]);
    expect(row.status).toBe("matched");
    expect(row.flags).toEqual([]);
    // The fixture worksheet always carries beverage week flags (BEV_MISSING), so compare with the same data entered
    // with the full id: the digits-only entry must add no flags and no review items.
    const full = data({ worksheets: [ws([FD("MN0473528")])], orders: [order("MN0473528")], invoices: [pdf("MN0473528")] });
    const p = buildPairing(d, runChecks(d), "1001");
    const base = buildPairing(full, runChecks(full), "1001");
    expect(p.summary.flags).toBe(base.summary.flags);
    expect(p.summary.needsReview).toBe(base.summary.needsReview);
    expect(runChecks(d).filter((r) => r.checkType === "Food invoices" && r.code !== "MATCHED")).toEqual([]);
    // A full id gets no chip.
    expect(rowsOf(full)[0].left?.chips).toEqual([]);
  });

  it("AC-I4: two SCC records with the same key are not auto-paired, and both are listed", () => {
    const d = data({
      worksheets: [ws([FD("0473528")])],
      orders: [order("MN0473528"), order("MX0473528")],
      invoices: [pdf("MN0473528"), pdf("MX0473528")],
    });
    const res = runChecks(d).filter((r) => r.checkType === "Food invoices");
    expect(res.map((r) => r.code)).toEqual(["AMBIGUOUS_INVOICE"]);
    expect(res[0].details).toEqual(["Candidate: MN0473528", "Candidate: MX0473528"]);
    const rows = rowsOf(d);
    expect(rows).toHaveLength(1);
    expect(rows[0].right).toBeNull();
    expect(rows[0].placeholderReason).toBe("Ambiguous invoice number");
    expect(rows[0].flags[0]).toBe("Ambiguous invoice number: 0473528 matches MN0473528 and MX0473528");
    expect(rows[0].status).toBe("mismatch");
  });

  const creditItem = (id: string, amt: number, status = "Issued"): CreditItemRow => ({
    status, approvedQty: 1, crQty: 1, approvedAmt: amt, creditInvoiceNo: id, itemDescription: "Item",
    item: "X", uom: "EA", creditType: "", estCrAmt: amt, totalQty: 1, estTax: 0, unitPrice: amt, openQty: 0,
  });
  const creditRows = (d: SessionData) => buildRows(buildPairing(d, runChecks(d), "1001")).filter((r) => r.group === "Credits");

  it("AC-I4: two credit ids with the same key are ambiguous, not summed, and not paired", () => {
    const d = data({
      worksheets: [ws([line("credit-memo", "2026-01-09", "0000201", -100)])],
      creditItems: [[creditItem("MN0000201", 40), creditItem("MX0000201", 60)]],
    });
    const res = runChecks(d).filter((r) => r.checkType === "Credits");
    expect(res.map((r) => r.code)).toEqual(["AMBIGUOUS_INVOICE"]);
    expect(res[0].status).toBe("Flag");
    expect(res[0].details).toEqual(["Candidate: MN0000201", "Candidate: MX0000201"]);
    const rows = creditRows(d).filter((r) => r.left);
    expect(rows).toHaveLength(1);
    expect(rows[0].right).toBeNull();
    expect(rows[0].placeholderReason).toBe("Ambiguous invoice number");
    expect(rows[0].flags[0]).toBe("Ambiguous invoice number: 0000201 matches MN0000201 and MX0000201");
    expect(rows[0].status).toBe("mismatch");
  });

  it("AC-I2: a credit prefix difference is reported even when no item is Issued", () => {
    const d = data({
      worksheets: [ws([line("credit-memo", "2026-01-09", "MX0000201", -95)])],
      creditItems: [[creditItem("MN0000201", 95, "Pending")]],
    });
    const res = runChecks(d).filter((r) => r.checkType === "Credits");
    expect(res.map((r) => r.code).sort()).toEqual(["CREDIT_NOT_ISSUED", "PREFIX_DIFFERS"]);
    const row = creditRows(d).find((r) => r.left);
    expect(row?.flags).toContain("Prefix differs: MX vs MN");
    expect(row?.right?.invoice).toBe("MN0000201");
  });

  it("AC-I2: a food prefix difference is reported even when the SCC order is not Complete", () => {
    const d = data({ worksheets: [ws([FD("MX0473528")])], orders: [{ ...order("MN0473528"), orderStatus: "Processing" }] });
    const res = runChecks(d).filter((r) => r.checkType === "Food invoices");
    expect(res.map((r) => r.code).sort()).toEqual(["ORDER_NOT_COMPLETE", "PREFIX_DIFFERS"]);
    expect(rowsOf(d)[0].flags).toContain("Prefix differs: MX vs MN");
  });

  it("AC-I4: two not-complete orders sharing a key are ambiguous too", () => {
    const d = data({
      worksheets: [ws([FD("0473528")])],
      orders: [{ ...order("MN0473528"), orderStatus: "Processing" }, { ...order("MX0473528"), orderStatus: "Processing" }],
    });
    const res = runChecks(d).filter((r) => r.checkType === "Food invoices");
    expect(res.map((r) => r.code)).toEqual(["AMBIGUOUS_INVOICE"]);
    // The pairing view picks no arbitrary counterpart (P2).
    const rows = rowsOf(d);
    expect(rows).toHaveLength(1);
    expect(rows[0].right).toBeNull();
    expect(rows[0].placeholderReason).toBe("Ambiguous invoice number");
    expect(rows[0].flags[0]).toBe("Ambiguous invoice number: 0473528 matches MN0473528 and MX0473528");
  });

  it("AC-I4: a Complete order and a Processing order sharing a key are ambiguous, not matched", () => {
    const d = data({
      worksheets: [ws([FD("0000201")])],
      orders: [order("MN0000201"), { ...order("MX0000201"), orderStatus: "Processing" }],
      invoices: [pdf("MN0000201")],
    });
    const res = runChecks(d).filter((r) => r.checkType === "Food invoices");
    expect(res.map((r) => r.code)).toEqual(["AMBIGUOUS_INVOICE"]);
    expect(res[0].details).toEqual(["Candidate: MN0000201", "Candidate: MX0000201"]);
    const rows = rowsOf(d);
    expect(rows).toHaveLength(1);
    expect(rows[0].right).toBeNull();
    expect(rows[0].status).toBe("mismatch");
    expect(rows[0].flags[0]).toBe("Ambiguous invoice number: 0000201 matches MN0000201 and MX0000201");
  });
});
