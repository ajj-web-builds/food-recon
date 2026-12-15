import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseFile } from "@/lib/parse/detect";

const dir = path.resolve(__dirname, "../fixtures/generated");

describe("AC-2: fixtures contain only synthetic data", () => {
  it("only stores 1001-1003 and synthetic invoice patterns", async () => {
    const files = readdirSync(dir);
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const p = await parseFile(readFileSync(path.join(dir, f)));
      const stores: string[] = [];
      const invoices: string[] = [];
      if (p.kind === "worksheet") {
        stores.push(p.data.store);
        invoices.push(...p.data.lines.filter((l) => /^MN/.test(l.invoice)).map((l) => l.invoice));
      } else if (p.kind === "orders") {
        stores.push(...p.data.map((r) => r.store));
        invoices.push(...p.data.map((r) => r.invoice));
      } else if (p.kind === "invoice-pdf") {
        if (p.data.store) stores.push(p.data.store);
        invoices.push(p.data.invoiceNo);
      } else if (p.kind === "credit-list") {
        stores.push(...p.data.map((r) => r.store));
        invoices.push(...p.data.map((r) => r.invoice));
      } else if (p.kind === "credit-items") {
        invoices.push(...p.data.map((r) => r.creditInvoiceNo));
      } else throw new Error(`${f} was not recognized`);
      for (const s of stores) expect(["1001", "1002", "1003"], f).toContain(s);
      for (const i of invoices) expect(i, f).toMatch(/^MN0000\d{3}$/);
    }
  });
});
