import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runSccBundle } from "../../scripts/scc-bundle";
import { buildCreditList, buildInvoicePdf, buildOrders } from "../fixtures/build-fixtures";
import { validateSccBundle } from "@/lib/scc/bundle";

// Synthetic only: stores 1001-1003 built from tests/fixtures/generated plus a store 1003 order and invoice made here.
const GEN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "generated");
const MANIFEST = { pulledAt: "2026-01-19T12:02:00Z", periodStart: "2026-01-05", periodEnd: "2026-01-19" };

let root: string;
let raw: string;

const sandbox = (name: string) => {
  const d = path.join(root, name);
  mkdirSync(d, { recursive: true });
  return d;
};

beforeAll(async () => {
  root = mkdtempSync(path.join(tmpdir(), "scc-cli-"));
  raw = sandbox("raw");
  mkdirSync(path.join(raw, "invoices"));
  mkdirSync(path.join(raw, "credit-items"));
  writeFileSync(path.join(raw, "manifest.json"), JSON.stringify(MANIFEST));
  for (const f of ["orders.xlsx", "credit-list.xlsx", "worksheet-1001.xlsx"]) copyFileSync(path.join(GEN, f), path.join(raw, f));
  for (const f of readdirSync(GEN)) {
    if (f.endsWith(".pdf")) copyFileSync(path.join(GEN, f), path.join(raw, "invoices", f));
    if (f.startsWith("credit-items-")) copyFileSync(path.join(GEN, f), path.join(raw, "credit-items", f));
  }
  writeFileSync(path.join(raw, "orders-1003.xlsx"), await buildOrders([{ date: "2026-01-09", store: "1003", invoice: "MN0000401" }]));
  writeFileSync(path.join(raw, "invoices", "INV_MN_MN0000401.pdf"), await buildInvoicePdf({ invoiceNo: "MN0000401", invoiceDate: "2026-01-09", store: "1003", food: 215.25 }));
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("I6-AC-4/6: scc:bundle CLI", () => {
  it("builds a valid compact bundle from the synthetic raw dir (stores 1001-1003)", async () => {
    const out = path.join(root, "out", "scc-2026-01-19.json");
    const r = await runSccBundle(raw, out);
    expect(r.code).toBe(0);
    const text = readFileSync(out, "utf8");
    expect(text).not.toContain("\n");
    expect(text).not.toContain('": ');
    const v = validateSccBundle(JSON.parse(text));
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    const b = v.data;
    expect(b.stores).toEqual(["1001", "1002", "1003"]);
    expect(b.pulledAt).toBe(MANIFEST.pulledAt);
    expect(b.periodStart).toBe("2026-01-05");
    expect(b.orders).toHaveLength(7);
    expect(b.invoices.map((i) => i.invoiceNo)).toEqual(["MN0000101", "MN0000102", "MN0000103", "MN0000105", "MN0000106", "MN0000301", "MN0000401"]);
    expect(b.invoices.find((i) => i.invoiceNo === "MN0000401")).toMatchObject({ store: "1003", foodSubtotal: 215.25 });
    expect(b.creditList.map((c) => c.crNo)).toEqual(["700001", "700002", "700003"]);
    expect(b.creditList.every((c) => c.store === "1001")).toBe(true);
    expect(b.creditItems).toHaveLength(3);
    // The worksheet in the raw dir is not SCC data and is not in the bundle.
    expect(r.lines.join("\n")).toContain("Skipped worksheet-1001.xlsx");
  });

  it("is byte-stable across runs and prints counts and file names only", async () => {
    const a = path.join(root, "a.json");
    const b = path.join(root, "b.json");
    const r = await runSccBundle(raw, a);
    await runSccBundle(raw, b);
    expect(readFileSync(a, "utf8")).toBe(readFileSync(b, "utf8"));
    const printed = r.lines.join("\n");
    expect(printed).not.toMatch(/MN0000\d{3}/);
    expect(printed).toContain("Orders: 7, invoices: 7, credit requests: 3, credit items: 3");
  });

  it("uses manifest stores when given", async () => {
    const dir = sandbox("with-stores");
    copyFileSync(path.join(GEN, "orders.xlsx"), path.join(dir, "orders.xlsx"));
    writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ ...MANIFEST, stores: ["1002", "01001"] }));
    const out = path.join(root, "stores.json");
    expect((await runSccBundle(dir, out)).code).toBe(0);
    expect(JSON.parse(readFileSync(out, "utf8")).stores).toEqual(["1001", "1002"]);
  });

  it("a raw dir with only orders (no credit requests, no PDFs) is valid", async () => {
    const dir = sandbox("orders-only");
    copyFileSync(path.join(GEN, "orders.xlsx"), path.join(dir, "orders.xlsx"));
    writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(MANIFEST));
    const out = path.join(root, "orders-only.json");
    expect((await runSccBundle(dir, out)).code).toBe(0);
    const b = JSON.parse(readFileSync(out, "utf8"));
    expect(b.creditList).toEqual([]);
    expect(b.invoices).toEqual([]);
  });

  describe("error exits (non-zero, plain English, nothing written)", () => {
    const out = () => path.join(root, `never-${Math.random().toString(36).slice(2)}.json`);

    it("missing arguments", async () => {
      const r = await runSccBundle(undefined, undefined);
      expect(r.code).toBe(1);
      expect(r.lines[0]).toContain("Usage");
    });

    it("missing raw dir", async () => {
      const o = out();
      const r = await runSccBundle(path.join(root, "does-not-exist"), o);
      expect(r.code).toBe(1);
      expect(r.lines[0]).toContain("raw folder was not found");
      expect(existsSync(o)).toBe(false);
    });

    it("missing manifest", async () => {
      const dir = sandbox("no-manifest");
      copyFileSync(path.join(GEN, "orders.xlsx"), path.join(dir, "orders.xlsx"));
      const r = await runSccBundle(dir, out());
      expect(r.code).toBe(1);
      expect(r.lines[0]).toContain("manifest.json is missing");
    });

    it("manifest that is not JSON, and manifest with bad fields", async () => {
      const dir = sandbox("bad-manifest");
      copyFileSync(path.join(GEN, "orders.xlsx"), path.join(dir, "orders.xlsx"));
      writeFileSync(path.join(dir, "manifest.json"), "{nope");
      expect((await runSccBundle(dir, out())).lines[0]).toContain("not valid JSON");
      writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ ...MANIFEST, periodEnd: "Jan 19" }));
      const r = await runSccBundle(dir, out());
      expect(r.code).toBe(1);
      expect(r.lines[0]).toContain("periodEnd must be a date");
    });

    it("no orders file", async () => {
      const dir = sandbox("no-orders");
      writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(MANIFEST));
      copyFileSync(path.join(GEN, "credit-list.xlsx"), path.join(dir, "credit-list.xlsx"));
      const r = await runSccBundle(dir, out());
      expect(r.code).toBe(1);
      expect(r.lines[0]).toContain("No My Orders export");
    });

    it("an unreadable file is skipped with a warning, and the pull still succeeds", async () => {
      const dir = sandbox("unreadable");
      copyFileSync(path.join(GEN, "orders.xlsx"), path.join(dir, "orders.xlsx"));
      writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(MANIFEST));
      writeFileSync(path.join(dir, "broken.xlsx"), "this is not a spreadsheet");
      const o = out();
      const r = await runSccBundle(dir, o);
      expect(r.code).toBe(0);
      expect(r.lines).toContain("Skipped files: 1");
      const v = validateSccBundle(JSON.parse(readFileSync(o, "utf8")));
      expect(v.ok && v.data.warnings.some((w) => w.startsWith("broken.xlsx: skipped"))).toBe(true);
    });

    it("an unusable file with no orders read still fails", async () => {
      const dir = sandbox("only-broken");
      writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(MANIFEST));
      writeFileSync(path.join(dir, "broken.xlsx"), "this is not a spreadsheet");
      const o = out();
      const r = await runSccBundle(dir, o);
      expect(r.code).toBe(1);
      expect(existsSync(o)).toBe(false);
    });

    it("a credit-items folder file of the wrong type is skipped with a warning", async () => {
      const dir = sandbox("wrong-type");
      copyFileSync(path.join(GEN, "orders.xlsx"), path.join(dir, "orders.xlsx"));
      writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(MANIFEST));
      mkdirSync(path.join(dir, "credit-items"));
      copyFileSync(path.join(GEN, "orders.xlsx"), path.join(dir, "credit-items", "oops.xlsx"));
      const o = out();
      const r = await runSccBundle(dir, o);
      expect(r.code).toBe(0);
      expect(r.lines).toContain("Skipped files: 1");
      const v = validateSccBundle(JSON.parse(readFileSync(o, "utf8")));
      expect(v.ok && v.data.warnings).toContain("oops.xlsx: skipped, it is not a Credit Request Items export");
    });
  });
});

describe("D6: the real raw layout", () => {
  it("builds from my_orders, my_orders_totals.json, credit_requests and credit-items, with warnings only for odd data", async () => {
    const dir = sandbox("real-layout");
    for (const d of ["my_orders", "invoices", "credit_requests", "credit-items"]) mkdirSync(path.join(dir, d));
    writeFileSync(
      path.join(dir, "manifest.json"),
      JSON.stringify({
        pulledAt: "2026-01-19T06:02:00-06:00",
        periodStart: "2026-01-05",
        periodEnd: "2026-01-18",
        periodLabel: "Synthetic label",
        periodSource: "synthetic",
        orderDateRange: ["2026-01-05", "2026-01-19"],
        creditScope: "synthetic",
        stores: ["1001", "1002", "1003"].map((s) => ({ store: s, dm: "Synthetic DM", orders: 1, invoices: 1, pdfs: 1, creditRequests: 0 })),
      }),
    );
    const w = (rel: string, b: Uint8Array | string) => writeFileSync(path.join(dir, rel), b);
    w("my_orders/My_Order_1001.xlsx", await buildOrders([{ date: "2026-01-06", store: "1001", invoice: "MN0000101" }]));
    w("my_orders/My_Order_1002.xlsx", await buildOrders([{ date: "2026-01-06", store: "1002", invoice: "MN0000102" }]));
    // Store 1003 has one order with no invoice yet.
    w("my_orders/My_Order_1003.xlsx", await buildOrders([{ date: "2026-01-09", store: "1003", invoice: "MN0000301" }, { date: "2026-01-10", store: "1003", invoice: "" }]));
    w(
      "my_orders_totals.json",
      JSON.stringify([
        { store: "1001", orderDate: "01/06/2026", invoice: "MN0000101", salesOrder: "50000101", status: "Complete", totalDollars: 120.75, scc: "MN" },
        { store: "1002", orderDate: "01/06/2026", invoice: "MN0000102", salesOrder: "50000102", status: "Complete", totalDollars: 999, scc: "MN" },
        { store: "1003", orderDate: "01/09/2026", invoice: "MN0000301", salesOrder: "50000301", status: "Complete", totalDollars: 235.75, scc: "MN" },
      ]),
    );
    // Total due = food + 12.50 non-food + 5.00 fee + 3.25 taxes.
    w("invoices/INV_MN_MN0000101.pdf", await buildInvoicePdf({ invoiceNo: "MN0000101", invoiceDate: "2026-01-06", store: "1001", food: 100 }));
    w("invoices/INV_MN_MN0000102.pdf", await buildInvoicePdf({ invoiceNo: "MN0000102", invoiceDate: "2026-01-06", store: "1002", food: 100 }));
    w("invoices/INV_MN_MN0000301.pdf", await buildInvoicePdf({ invoiceNo: "MN0000301", invoiceDate: "2026-01-09", store: "1003", food: 215 }));
    w("invoices/INV_MN_MN0000999.pdf", await buildInvoicePdf({ invoiceNo: "MN0000999", invoiceDate: "2026-01-09", store: "1001", food: 10 }));
    w(
      "credit_requests/Store Credit Request Details_1001.xlsx",
      await buildCreditList([{ store: "01001", submitted: "2026-01-08", crNo: "700001", status: "Issued", invoice: "MN0000101", invoiceDate: "2026-01-06", total: 50, items: 1 }]),
    );
    copyFileSync(path.join(GEN, "credit-items-MN0000201.xlsx"), path.join(dir, "credit-items", "700001.xlsx"));

    const outFile = path.join(root, "real-layout.json");
    const r = await runSccBundle(dir, outFile);
    expect(r.lines.join("\n")).not.toMatch(/Synthetic DM/);
    expect(r.code).toBe(0);
    const text = readFileSync(outFile, "utf8");
    expect(text).not.toContain("Synthetic DM");
    expect(text).not.toContain("periodLabel");
    const v = validateSccBundle(JSON.parse(text));
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    const b = v.data;
    expect(b.pulledAt).toBe("2026-01-19T12:02:00Z");
    expect(b.periodEnd).toBe("2026-01-18");
    expect(b.stores).toEqual(["1001", "1002", "1003"]);
    expect(b.orders).toHaveLength(4);
    expect(b.orders.find((o) => o.invoice === "MN0000101")?.totalDollars).toBe(120.75);
    expect(b.orders.find((o) => o.invoice === "")).toMatchObject({ store: "1003", totalDollars: null });
    expect(b.invoices).toHaveLength(4);
    expect(b.creditList.map((c) => c.crNo)).toEqual(["700001"]);
    expect(b.creditItems.length).toBeGreaterThan(0);
    // Only warnings: an unmatched PDF and a Total $ that differs from the PDF.
    expect(b.warnings.some((x) => x.includes("MN0000999") && x.includes("no matching order"))).toBe(true);
    expect(b.warnings.some((x) => x.includes("MN0000102") && x.includes("differs"))).toBe(true);
    expect(b.warnings.some((x) => x.includes("MN0000101"))).toBe(false);
  });
});
