import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runSccBundle } from "../../scripts/scc-bundle";
import { buildInvoicePdf, buildOrders } from "../fixtures/build-fixtures";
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

    it("unreadable file", async () => {
      const dir = sandbox("unreadable");
      copyFileSync(path.join(GEN, "orders.xlsx"), path.join(dir, "orders.xlsx"));
      writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(MANIFEST));
      writeFileSync(path.join(dir, "broken.xlsx"), "this is not a spreadsheet");
      const o = out();
      const r = await runSccBundle(dir, o);
      expect(r.code).toBe(1);
      expect(r.lines[0]).toContain("broken.xlsx");
      expect(existsSync(o)).toBe(false);
    });

    it("a credit-items folder file of the wrong type", async () => {
      const dir = sandbox("wrong-type");
      copyFileSync(path.join(GEN, "orders.xlsx"), path.join(dir, "orders.xlsx"));
      writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(MANIFEST));
      mkdirSync(path.join(dir, "credit-items"));
      copyFileSync(path.join(GEN, "orders.xlsx"), path.join(dir, "credit-items", "oops.xlsx"));
      const r = await runSccBundle(dir, out());
      expect(r.code).toBe(1);
      expect(r.lines[0]).toContain("oops.xlsx is not a Credit Request Items export");
    });
  });
});
