import { describe, expect, it } from "vitest";
import { runChecks } from "@/lib/checks";
import { buildPairing } from "@/lib/pairing";
import { buildRows, isIssueRow } from "@/lib/rows";
import type { FoodLineKind, InvoicePdf, OrderRow, SessionData, Worksheet, WorksheetLine } from "@/lib/types";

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
const data = (p: Partial<SessionData>): SessionData => ({
  worksheets: [], orders: [], invoices: [], creditList: [], creditItems: [], ...p,
});
const rowsFor = (d: SessionData, store = "1001") => buildRows(buildPairing(d, runChecks(d), store));

describe("I8 rows", () => {
  it("AC-2: same invoice with a different amount stays one row with an amount flag", () => {
    const d = data({
      worksheets: [ws("1001", [line("food-delivery", "2026-01-06", "MN0000101", 1559.01)])],
      orders: [order("2026-01-06", "MN0000101")],
      invoices: [pdf("MN0000101", "2026-01-06", 1569.01)],
    });
    const rows = rowsFor(d).filter((r) => r.group === "Invoices");
    expect(rows).toHaveLength(1);
    expect(rows[0].left?.invoice).toBe("MN0000101");
    expect(rows[0].right?.invoice).toBe("MN0000101");
    expect(rows[0].flags).toContain("Amount differs: $1559.01 vs $1569.01 (-$10.00)");
  });

  it("AC-3: a worksheet line with no SCC invoice gets a right placeholder with its reason", () => {
    const d = data({
      worksheets: [ws("1001", [line("food-delivery", "2026-01-06", "MN0000999", 50)])],
      orders: [order("2026-01-06", "MN0000101")],
    });
    const r = rowsFor(d).find((x) => x.left?.invoice === "MN0000999");
    expect(r?.right).toBeNull();
    expect(r?.placeholderReason).toBe("No matching SCC invoice");
  });

  it("AC-3: an SCC invoice that is not on the worksheet gets a left placeholder", () => {
    const d = data({
      worksheets: [ws("1001", [])],
      orders: [order("2026-01-06", "MN0000105")],
      invoices: [pdf("MN0000105", "2026-01-06", 20)],
    });
    const rows = rowsFor(d);
    const r = rows.find((x) => x.right?.invoice === "MN0000105");
    expect(r?.left).toBeNull();
    expect(r?.placeholderReason).toBe("Not on this store's worksheet");
    expect(r?.status).toBe("not-on-worksheet");
  });

  it("AC-3: a transfer with no mirror gets 'No matching transfer record'", () => {
    const d = data({ worksheets: [ws("1001", [line("transfer-sell", "2026-01-08", "1002", -100)]), ws("1002", [])] });
    const r = rowsFor(d).find((x) => x.left?.kind === "transfer");
    expect(r?.placeholderReason).toBe("No matching transfer record");
  });

  it("AC-1: every item appears in exactly one row, and a matched transfer is one row on each store", () => {
    const d = data({
      worksheets: [
        ws("1001", [line("transfer-sell", "2026-01-08", "1002", -100)]),
        ws("1002", [line("transfer-buy", "2026-01-08", "1001", 100)]),
      ],
    });
    const pairing = buildPairing(d, runChecks(d), "1001");
    const all = buildRows(pairing);
    const rows = all.filter((r) => r.group === "Transfers");
    expect(rows).toHaveLength(1);
    expect(rows[0].left && rows[0].right).toBeTruthy();
    expect(rows[0].flags).toEqual([]);
    expect(all.flatMap((r) => [r.left, r.right]).filter(Boolean)).toHaveLength(pairing.left.length + pairing.right.length);
  });

  it("AC-4: Issues only drops Matched and Checked inside the worksheet rows", () => {
    const d = data({
      worksheets: [ws("1001", [line("food-delivery", "2026-01-06", "MN0000101", 10), line("food-delivery", "2026-01-06", "MN0000999", 5)])],
      orders: [order("2026-01-06", "MN0000101")],
      invoices: [pdf("MN0000101", "2026-01-06", 10)],
    });
    const rows = rowsFor(d);
    expect(rows.find((r) => r.left?.invoice === "MN0000101")?.status).toBe("matched");
    expect(rows.filter(isIssueRow).map((r) => r.left?.invoice)).toEqual(["MN0000999"]);
  });
});

describe("I8 rows: checked-inside placeholder", () => {
  it("AC-3: a cash row's right side says only 'Checked inside the worksheet'", () => {
    const d = data({ worksheets: [ws("1001", [line("food-cash", "2026-01-09", "", 25)])] });
    const r = rowsFor(d).find((x) => x.left?.kind === "cash");
    expect(r?.right).toBeNull();
    expect(r?.status).toBe("checked-inside-worksheet");
    expect(r?.placeholderReason).toBe("Checked inside the worksheet");
  });
});
