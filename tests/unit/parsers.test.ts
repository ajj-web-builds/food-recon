import { describe, expect, it } from "vitest";
import {
  buildCreditItems, buildCreditList, buildInvoicePdf, buildOrders, buildWorksheet,
} from "../fixtures/build-fixtures";
import { parseCreditItems, parseCreditList } from "@/lib/parse/credit";
import { parseFile } from "@/lib/parse/detect";
import { parseInvoicePdf } from "@/lib/parse/invoice-pdf";
import { parseOrders } from "@/lib/parse/orders";
import { parseWorksheet } from "@/lib/parse/worksheet";

const FD = "Food Delivery";

describe("AC-4: worksheet parser", () => {
  const opts = {
    store: "01001",
    food: [
      { description: FD, date: "2026-01-06", invoice: 12345, amount: 1234.5678 },
      { description: "Credit Memo", date: "2026-01-09", invoice: "MN0000201", amount: -100 },
      { description: "Intra Store Transfer (Sell)", date: "2026-01-07", invoice: "1002.1", amount: -60 },
      { description: "Mystery", date: "2026-01-08", invoice: "x", amount: 5 },
    ],
    cola: [{ description: "Beverage Delivery", date: "2026-01-07", invoice: "100001", amount: 400 }],
  };

  it("reads store, period, summary, lines and stops at NOTES", async () => {
    const r = await parseWorksheet(await buildWorksheet(opts));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.store).toBe("1001");
    expect(r.data.beginDate).toBe("2026-01-05");
    expect(r.data.endDate).toBe("2026-01-18");
    expect(r.data.summary.totalFoodBought).toBe(2000);
    expect(r.data.summary.totalFoodAndColaUsed).toBe(2500);
    expect(r.data.summary.endingColaInventory).toBe(100);
    expect(r.data.lines).toHaveLength(5); // 4 food + 1 cola, nothing after NOTES
    const [a, b, c, e] = r.data.lines;
    expect(a).toMatchObject({ kind: "food-delivery", invoice: "12345", amount: 1234.5678, date: "2026-01-06", table: "food" });
    expect(b).toMatchObject({ kind: "credit-memo", amount: -100 });
    expect(c).toMatchObject({ kind: "transfer-sell", invoice: "1002.1" });
    expect(e.kind).toBe("unknown");
    expect(e.issues).toContain("Needs review: unknown line type");
    expect(r.data.lines[4]).toMatchObject({ table: "cola", kind: "beverage-delivery", invoice: "100001" });
  });

  it("works when rows and columns are shifted", async () => {
    const r = await parseWorksheet(await buildWorksheet({ ...opts, rowOffset: 6, colOffset: 3 }));
    expect(r.ok && r.data.lines.length).toBe(5);
    expect(r.ok && r.data.summary.totalFoodBought).toBe(2000);
  });

  it("rejects non-worksheets without throwing", async () => {
    const r = await parseWorksheet(await buildOrders([]));
    expect(r).toMatchObject({ ok: false, error: { code: "WRONG_TYPE" } });
    expect(await parseWorksheet(new Uint8Array([1, 2, 3]))).toMatchObject({ ok: false, error: { code: "UNREADABLE" } });
  });
});

describe("AC-5: SCC xlsx parsers", () => {
  it("My Orders: normalizes store, parses dates, drops exact duplicates", async () => {
    const row = { date: "2026-01-06", store: "1001", invoice: "MN0000101" };
    const r = await parseOrders(await buildOrders([row, row, { ...row, invoice: "MN0000102", status: "Hold" }]));
    expect(r.ok && r.data).toHaveLength(2);
    if (r.ok) {
      expect(r.data[0]).toMatchObject({ orderDate: "2026-01-06", store: "1001", orderStatus: "Complete", invoice: "MN0000101" });
      expect(r.data[1].orderStatus).toBe("Hold");
    }
  });

  it("My Orders: empty sheet gives zero rows; wrong file is a typed error", async () => {
    expect(await parseOrders(await buildOrders([]))).toMatchObject({ ok: true, data: [] });
    expect(await parseOrders(await buildCreditItems([]))).toMatchObject({ ok: false });
  });

  it("Credit list: strips zero padding and reads Excel datetimes", async () => {
    const r = await parseCreditList(
      await buildCreditList([{ store: "01001", submitted: "2026-01-09", crNo: "700001", status: "Issued", invoice: "MN0000101", invoiceDate: "2026-01-06", total: 95.5, items: 2 }]),
    );
    expect(r.ok && r.data[0]).toMatchObject({
      store: "1001", submittedDate: "2026-01-09", invoiceDate: "2026-01-06", crNo: "700001",
      status: "Issued", totalEstCrAmt: 95.5, totalItemsRequested: 2,
    });
  });

  it("Credit items: reads amounts, fee lines and tolerates empty Credit Type", async () => {
    const r = await parseCreditItems(
      await buildCreditItems([
        { creditInvoiceNo: "MN0000201", amount: 80 },
        { creditInvoiceNo: "MN0000201", amount: 15, item: "DC", description: "Delivery Service Admin Fee", creditType: "Shortage" },
      ]),
    );
    expect(r.ok && r.data).toHaveLength(2);
    if (r.ok) {
      expect(r.data[0]).toMatchObject({ creditInvoiceNo: "MN0000201", approvedAmt: 80, creditType: "", status: "Issued" });
      expect(r.data[1]).toMatchObject({ item: "DC", creditType: "Shortage", approvedAmt: 15 });
    }
  });
});

describe("AC-6: invoice PDF parser", () => {
  it("extracts fields from a 2-page invoice with thousands separators and split label", async () => {
    const r = await parseInvoicePdf(await buildInvoicePdf({ invoiceNo: "MN0000101", invoiceDate: "2026-01-06", store: "1001", food: 1234.56, nonFood: 1020.5 }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data).toMatchObject({
      invoiceNo: "MN0000101", invoiceDate: "2026-01-06", store: "1001",
      foodSubtotal: 1234.56, nonFoodSubtotal: 1020.5, totalTaxes: 3.25,
    });
    expect(r.data.totalDue).toBeCloseTo(1234.56 + 1020.5 + 5 + 3.25, 2);
  });

  it("returns typed errors for garbage and non-invoice PDFs", async () => {
    expect(await parseInvoicePdf(new Uint8Array([1, 2, 3]))).toMatchObject({ ok: false, error: { code: "UNREADABLE" } });
    const { PDFDocument } = await import("pdf-lib");
    const blank = await PDFDocument.create();
    blank.addPage();
    expect(await parseInvoicePdf(await blank.save())).toMatchObject({ ok: false, error: { code: "NO_TEXT" } });
  });
});

describe("AC-3: content detection", () => {
  it("detects each type from content, ignoring the file name", async () => {
    const kinds = await Promise.all([
      buildWorksheet({ store: "1001", food: [] }),
      buildOrders([]),
      buildCreditList([]),
      buildCreditItems([]),
      buildInvoicePdf({ invoiceNo: "MN0000101", invoiceDate: "2026-01-06", store: "1001", food: 10 }),
    ].map(async (p) => (await parseFile(await p)).kind));
    expect(kinds).toEqual(["worksheet", "orders", "credit-list", "credit-items", "invoice-pdf"]);
  });

  it("warns on unknown and unreadable files without throwing", async () => {
    expect((await parseFile(new TextEncoder().encode("hello"))).kind).toBe("unknown");
    expect((await parseFile(new Uint8Array([0x50, 0x4b, 1, 2, 3, 4]))).kind).toBe("error");
  });
});

describe("D7: invoice PDF amounts on the line below the label", () => {
  const header = ["INVOICE", "Invoice No: MN0000101", "Invoice Date: 1/6/2026", "Domino's Store 1001", "Food SUBTOTAL: $100.00"];

  it("reads TOTAL AMOUNT DUE, TOTAL TAXES and Non-Food SUBTOTAL from the following line", async () => {
    const { parseInvoiceText } = await import("@/lib/parse/invoice-pdf");
    const r = parseInvoiceText([...header, "Non-Food SUBTOTAL:", "$5.00", "TOTAL TAXES:", "$1.25", "TOTAL AMOUNT DUE:", "Page 1   $106.25"]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data).toMatchObject({ foodSubtotal: 100, nonFoodSubtotal: 5, totalTaxes: 1.25, totalDue: 106.25 });
    expect(r.warnings).toEqual([]);
  });

  it("does not take another total's amount, and only warns when an amount is missing", async () => {
    const { parseInvoiceText } = await import("@/lib/parse/invoice-pdf");
    const r = parseInvoiceText([...header, "TOTAL TAXES:", "TOTAL AMOUNT DUE: $105.00"]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.totalTaxes).toBeNull();
    expect(r.data.totalDue).toBe(105);
    expect(r.warnings).toContain("TOTAL TAXES not found");
  });
});

describe("E2-E4: invoice amounts by position, no-food invoices, quiet warnings", () => {
  const it0 = (str: string, x: number, y: number) => ({ str, transform: [1, 0, 0, 1, x, y] });
  const head = [it0("INVOICE", 10, 700), it0("Invoice No: MN0000101", 10, 690), it0("Invoice Date: 1/6/2026", 10, 680), it0("Domino's Store 1001", 10, 670)];

  it("takes the amount that sits just above TOTAL AMOUNT DUE and does not swap it with TOTAL TAXES", async () => {
    const { itemsToLines, amountsByPosition, parseInvoiceText } = await import("@/lib/parse/invoice-pdf");
    const items = [
      ...head,
      it0("Food SUBTOTAL: $100.00", 10, 140),
      it0("TOTAL TAXES:", 300, 120),
      it0("5.00", 450, 120),
      it0("105.00", 450, 104),
      it0("TOTAL AMOUNT DUE:", 300, 100),
    ];
    expect(amountsByPosition(items)).toMatchObject({ taxes: "5.00", due: "105.00" });
    const r = parseInvoiceText(itemsToLines(items), amountsByPosition(items));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data).toMatchObject({ foodSubtotal: 100, totalTaxes: 5, totalDue: 105, nonFoodSubtotal: null });
    expect(r.warnings).toEqual([]); // no Non-Food section is normal
  });

  it("an invoice with no Food section is valid: food 0 with a warning", async () => {
    const { parseInvoiceText } = await import("@/lib/parse/invoice-pdf");
    const r = parseInvoiceText(["INVOICE", "Invoice No: MN0000101", "Invoice Date: 1/6/2026", "Domino's Store 1001", "Non-Food SUBTOTAL: $5.00", "TOTAL TAXES: $0.50", "TOTAL AMOUNT DUE: $5.50"]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data).toMatchObject({ foodSubtotal: 0, nonFoodSubtotal: 5, totalDue: 5.5 });
    expect(r.warnings).toEqual(["No food on this invoice"]);
  });

  it("still fails when there is no food, no non-food and no total due", async () => {
    const { parseInvoiceText } = await import("@/lib/parse/invoice-pdf");
    const r = parseInvoiceText(["INVOICE", "Invoice No: MN0000101", "Invoice Date: 1/6/2026"]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("NO_FOOD_SUBTOTAL");
  });
});
