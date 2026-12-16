import { describe, expect, it } from "vitest";
import { SCC_BUNDLE_VERSION, buildSccBundle, validateManifest, validateSccBundle, type SccBuildInput } from "@/lib/scc/bundle";
import type { CreditItemRow, CreditRequestRow, InvoicePdf, OrderRow } from "@/lib/types";

// Synthetic data only: stores 1001-1003, invoices MN0000101, credit invoices MN0000201.
const order = (invoice: string, store: string): OrderRow => ({
  orderDate: "2026-01-06",
  store,
  orderStatus: "Complete",
  invoice,
  salesOrder: "SO1",
  stockShortage: "",
  scc: "SCC1",
});
const inv = (invoiceNo: string, store: string | null, food = 100): InvoicePdf => ({
  invoiceNo,
  invoiceDate: "2026-01-06",
  store,
  foodSubtotal: food,
  nonFoodSubtotal: 5,
  totalTaxes: 0,
  totalDue: food + 5,
});
const cr = (crNo: string, store = "1001"): CreditRequestRow => ({
  store,
  submittedDate: "2026-01-09",
  crNo,
  status: "Issued",
  invoice: "MN0000101",
  salesOrderNo: "SO1",
  invoiceDate: "2026-01-06",
  totalEstCrAmt: 95,
  totalItemsRequested: 2,
});
const item = (creditInvoiceNo: string, itemCode: string): CreditItemRow => ({
  status: "Approved",
  approvedQty: 1,
  crQty: 1,
  approvedAmt: 80,
  creditInvoiceNo,
  itemDescription: "Synthetic cheese",
  item: itemCode,
  uom: "CS",
  creditType: "",
  estCrAmt: 80,
  totalQty: 1,
  estTax: null,
  unitPrice: 80,
  openQty: null,
});

const manifest = { pulledAt: "2026-01-19T12:02:00Z", periodStart: "2026-01-05", periodEnd: "2026-01-19" };
const input = (over: Partial<SccBuildInput> = {}): SccBuildInput => ({
  manifest,
  orders: [order("MN0000102", "1002"), order("MN0000101", "1001")],
  invoices: [inv("MN0000102", "1002"), inv("MN0000101", "1001")],
  creditList: [cr("700002"), cr("700001")],
  creditItems: [item("MN0000202", "B"), item("MN0000201", "A")],
  ...over,
});
const good = () => buildSccBundle(input());
const clone = () => JSON.parse(JSON.stringify(good())) as Record<string, unknown> & { orders: Record<string, unknown>[] };

function reject(v: unknown, text: string) {
  const r = validateSccBundle(v);
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.error.message).toContain(text);
}

describe("I6-AC-1: validateSccBundle", () => {
  it("accepts a built bundle and survives a JSON round trip", () => {
    const r = validateSccBundle(JSON.parse(JSON.stringify(good())));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data).toEqual(good());
    expect(SCC_BUNDLE_VERSION).toBe(1);
  });

  it("rejects a wrong or missing version with a clear message", () => {
    reject({ ...clone(), version: 2 }, "version 2");
    reject({ ...clone(), version: "1" }, "version 1");
    const { version: _v, ...rest } = clone();
    void _v;
    reject(rest, "no version");
    const r = validateSccBundle({ ...clone(), version: 2 });
    if (!r.ok) expect(r.error.code).toBe("BAD_VERSION");
  });

  it("rejects non-objects without throwing", () => {
    for (const v of [null, undefined, 5, "x", [], true]) reject(v, "JSON object");
  });

  it("rejects missing fields and names them", () => {
    const b = clone();
    delete (b as Record<string, unknown>).orders;
    reject(b, "orders is missing");
    const c = clone();
    delete c.orders[0].invoice;
    reject(c, "orders[0].invoice is missing");
  });

  it("rejects wrongly typed fields, naming the failing one", () => {
    const b = clone();
    b.orders[1].invoice = 5;
    reject(b, "orders[1].invoice must be text");
    const c = clone();
    c.orders[0].store = null;
    reject(c, "orders[0].store must not be empty");
  });

  it("rejects bad dates and timestamps", () => {
    reject({ ...clone(), periodStart: "2026-02-30" }, "periodStart must be a date");
    reject({ ...clone(), periodEnd: "01/19/2026" }, "periodEnd must be a date");
    reject({ ...clone(), pulledAt: "2026-01-19T12:02:00" }, "pulledAt");
    reject({ ...clone(), pulledAt: "2026-01-19T12:02:00+01:00" }, "pulledAt");
    reject({ ...clone(), periodStart: "2026-01-20" }, "must not be after");
    const b = clone();
    b.orders[0].orderDate = "2026-13-01";
    reject(b, "orders[0].orderDate must be a date");
  });

  it("rejects non-array lists", () => {
    for (const k of ["orders", "invoices", "creditList", "creditItems", "stores", "warnings"]) {
      reject({ ...clone(), [k]: {} }, `${k} must be a list`);
    }
    reject({ ...clone(), orders: [5] }, "orders[0] must be an object");
  });

  it("rejects bad money values", () => {
    for (const bad of ["12.50", Number.NaN, Infinity, 1e12, {}]) {
      const b = clone();
      (b as unknown as { invoices: Record<string, unknown>[] }).invoices[0].foodSubtotal = bad;
      reject(b, "invoices[0].foodSubtotal must be a plain number");
    }
    const c = clone();
    (c as unknown as { invoices: Record<string, unknown>[] }).invoices[0].foodSubtotal = null;
    reject(c, "invoices[0].foodSubtotal must not be empty");
  });

  it("rejects unknown top-level fields", () => {
    reject({ ...clone(), extra: 1 }, "unknown field “extra”");
  });

  it("rejects stores that are not normalized, sorted and unique", () => {
    reject({ ...clone(), stores: ["01001"] }, "without leading zeros");
    reject({ ...clone(), stores: ["1002", "1001"] }, "sorted");
    reject({ ...clone(), stores: ["1001", "1001"] }, "sorted");
    reject({ ...clone(), stores: [1001] }, "stores[0] must be text");
  });

  it("defaults warnings to [] and checks their type", () => {
    const b = clone();
    delete (b as Record<string, unknown>).warnings;
    const r = validateSccBundle(b);
    expect(r.ok && r.data.warnings).toEqual([]);
    reject({ ...clone(), warnings: [1] }, "warnings[0] must be text");
  });
});

describe("I6-AC-2/3: buildSccBundle", () => {
  it("derives stores, sorted, from the data when the manifest has none", () => {
    const b = buildSccBundle(input({ orders: [order("MN1", "1003"), order("MN2", "999")], invoices: [inv("MN0000101", "01001"), inv("MN9", null)], creditList: [] }));
    expect(b.stores).toEqual(["999", "1001", "1003"]);
  });

  it("uses manifest stores (normalized, unique, sorted) when given", () => {
    const b = buildSccBundle(input({ manifest: { ...manifest, stores: ["1002", "01001", "1001"] } }));
    expect(b.stores).toEqual(["1001", "1002"]);
  });

  it("sorts every list by its natural key", () => {
    const b = good();
    expect(b.orders.map((o) => o.invoice)).toEqual(["MN0000101", "MN0000102"]);
    expect(b.invoices.map((o) => o.invoiceNo)).toEqual(["MN0000101", "MN0000102"]);
    expect(b.creditList.map((o) => o.crNo)).toEqual(["700001", "700002"]);
    expect(b.creditItems.map((o) => o.creditInvoiceNo)).toEqual(["MN0000201", "MN0000202"]);
  });

  it("de-duplicates by natural key, keeping the first row", () => {
    const b = buildSccBundle(
      input({
        orders: [order("MN0000101", "1001"), order("MN0000101", "1001"), order("MN0000101", "1002")],
        invoices: [inv("MN0000101", "1001", 10), inv("MN0000101", "1001", 99)],
        creditList: [cr("700001"), cr("700001", "1002")],
        creditItems: [item("MN0000201", "A"), item("MN0000201", "A"), item("MN0000201", "B")],
      }),
    );
    expect(b.orders).toHaveLength(2); // same invoice, different store is kept
    expect(b.invoices).toHaveLength(1);
    expect(b.invoices[0].foodSubtotal).toBe(10);
    expect(b.creditList).toHaveLength(1);
    expect(b.creditList[0].store).toBe("1001");
    expect(b.creditItems).toHaveLength(2);
  });

  it("is byte-stable regardless of input order or field order", () => {
    const a = input();
    const reversed = input({
      orders: [...a.orders].reverse().map((o) => Object.fromEntries(Object.entries(o).reverse()) as unknown as OrderRow),
      invoices: [...a.invoices].reverse(),
      creditList: [...a.creditList].reverse(),
      creditItems: [...a.creditItems].reverse(),
    });
    expect(JSON.stringify(buildSccBundle(reversed))).toBe(JSON.stringify(buildSccBundle(a)));
  });

  it("sorts and de-duplicates warnings", () => {
    expect(buildSccBundle(input({ warnings: ["b", "a", "b"] })).warnings).toEqual(["a", "b"]);
  });

  it("a bundle with zero credit requests is valid", () => {
    const b = buildSccBundle(input({ creditList: [], creditItems: [] }));
    expect(b.creditList).toEqual([]);
    expect(validateSccBundle(JSON.parse(JSON.stringify(b))).ok).toBe(true);
  });

  it("an empty bundle is valid", () => {
    const b = buildSccBundle({ manifest, orders: [], invoices: [], creditList: [], creditItems: [] });
    expect(b.stores).toEqual([]);
    expect(validateSccBundle(b).ok).toBe(true);
  });
});

describe("I6-AC-4: validateManifest", () => {
  it("accepts a manifest with or without stores", () => {
    expect(validateManifest(manifest).ok).toBe(true);
    expect(validateManifest({ ...manifest, stores: ["1001"] }).ok).toBe(true);
  });
  it("rejects bad manifests with plain-English reasons", () => {
    for (const v of [null, [], { ...manifest, pulledAt: "yesterday" }, { ...manifest, periodStart: "x" }, { ...manifest, stores: "1001" }, { ...manifest, stores: [{ dm: "x" }] }, { ...manifest, periodStart: "2026-02-01" }]) {
      const r = validateManifest(v);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.message).toMatch(/^manifest\.json is not valid/);
    }
  });
});

describe("D6: tolerant manifest and additive totalDollars", () => {
  it("ignores unknown keys, takes only stores[].store, and normalizes a pulledAt offset to Z", () => {
    const r = validateManifest({
      ...manifest,
      pulledAt: "2026-01-19T06:02:00-06:00",
      periodLabel: "Synthetic label",
      orderDateRange: ["2026-01-05", "2026-01-19"],
      stores: [{ store: "01001", dm: "Synthetic DM", orders: 3 }, "1002", { store: 1003 }],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data).toEqual({ pulledAt: "2026-01-19T12:02:00Z", periodStart: "2026-01-05", periodEnd: "2026-01-19", stores: ["01001", "1002", "1003"] });
    expect(JSON.stringify(buildSccBundle(input({ manifest: r.data })))).not.toContain("Synthetic DM");
  });

  it("accepts totalDollars (number or null), rejects other types, and stays valid without it", () => {
    const base = buildSccBundle(input());
    expect(base.orders[0]).not.toHaveProperty("totalDollars");
    expect(validateSccBundle(JSON.parse(JSON.stringify(base))).ok).toBe(true);
    const withTotal = JSON.parse(JSON.stringify(base));
    withTotal.orders[0].totalDollars = 120.75;
    withTotal.orders[1].totalDollars = null;
    const ok = validateSccBundle(withTotal);
    expect(ok.ok && ok.data.orders.map((o) => o.totalDollars)).toEqual([120.75, null]);
    withTotal.orders[0].totalDollars = "120.75";
    const bad = validateSccBundle(withTotal);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.message).toContain("orders[0].totalDollars must be a plain number");
  });

  it("keeps orders without an invoice apart by sales order", () => {
    const blank = (so: string): OrderRow => ({ ...order("", "1003"), salesOrder: so });
    expect(buildSccBundle(input({ orders: [blank("SO7"), blank("SO8"), blank("SO7")] })).orders).toHaveLength(2);
  });
});

describe("E4: warnings are de-duplicated and capped at 100", () => {
  it("keeps 99 and ends with 'and N more'", async () => {
    const { buildSccBundle, MAX_WARNINGS } = await import("@/lib/scc/bundle");
    const manifest = { pulledAt: "2026-01-19T12:02:00Z", periodStart: "2026-01-05", periodEnd: "2026-01-19" };
    const many = Array.from({ length: 150 }, (_, i) => `w${String(i).padStart(3, "0")}`);
    const b = buildSccBundle({ manifest, orders: [], invoices: [], creditList: [], creditItems: [], warnings: [...many, ...many] });
    expect(b.warnings).toHaveLength(MAX_WARNINGS);
    expect(b.warnings[MAX_WARNINGS - 1]).toBe("and 51 more");
  });
});
