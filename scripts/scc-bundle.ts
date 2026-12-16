// Builds one SCC bundle JSON from a directory of raw SCC exports. Usage: npm run scc:bundle -- <rawDir> <out.json>
// Reuses the app's parsers (lib/parse) and the bundle contract (lib/scc/bundle). Prints counts and file names only, never contents.
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseFile } from "../lib/parse/detect";
import { buildSccBundle, validateManifest, validateSccBundle } from "../lib/scc/bundle";
import { normalizeStore } from "../lib/util";
import type { CreditItemRow, CreditRequestRow, InvoicePdf, OrderRow, ParsedFile } from "../lib/types";

export interface CliResult {
  /** 0 on success, 1 on any failure. */
  code: 0 | 1;
  /** Plain-English lines to print (counts and file names only). */
  lines: string[];
}

const failure = (message: string): CliResult => ({ code: 1, lines: [`Error: ${message}`] });

async function isDir(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isDirectory();
  } catch {
    return false;
  }
}

async function isFile(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isFile();
  } catch {
    return false;
  }
}

/** Store number from a file name like My_Order_01001.xlsx or "Store Credit Request Details_1002.xlsx" (last 3-5 digit run). */
function storeFromName(name: string): string {
  const m = [...name.replace(/\.[^.]+$/, "").matchAll(/(\d{3,5})(?!\d)/g)].pop();
  return m ? normalizeStore(m[1]) : "";
}

/** File names (not paths) with the given extension, sorted so runs are repeatable. A missing folder gives []. */
async function listFiles(dir: string, ext: string): Promise<string[]> {
  if (!(await isDir(dir))) return [];
  const entries = await readdir(dir, { withFileTypes: true });
  return entries
    .filter((e) => e.isFile() && e.name.toLowerCase().endsWith(ext))
    .map((e) => e.name)
    .sort();
}

type Loaded = { ok: true; file: ParsedFile } | { ok: false; message: string };

async function load(dir: string, name: string): Promise<Loaded> {
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await readFile(path.join(dir, name)));
  } catch {
    return { ok: false, message: `The file ${name} could not be read.` };
  }
  const file = await parseFile(bytes);
  if (file.kind === "error" || file.kind === "unknown") return { ok: false, message: `The file ${name} could not be used: ${file.message}` };
  return { ok: true, file };
}

export async function runSccBundle(rawDir: string | undefined, outFile: string | undefined): Promise<CliResult> {
  if (!rawDir || !outFile) return failure("Usage: npm run scc:bundle -- <rawDir> <out.json>");
  if (!(await isDir(rawDir))) return failure(`The raw folder was not found: ${rawDir}`);

  let manifestText: string;
  try {
    manifestText = await readFile(path.join(rawDir, "manifest.json"), "utf8");
  } catch {
    return failure("manifest.json is missing from the raw folder.");
  }
  let manifestRaw: unknown;
  try {
    manifestRaw = JSON.parse(manifestText);
  } catch {
    return failure("manifest.json is not valid JSON.");
  }
  const manifest = validateManifest(manifestRaw);
  if (!manifest.ok) return failure(manifest.error.message);

  const orders: OrderRow[] = [];
  const invoices: InvoicePdf[] = [];
  const creditList: CreditRequestRow[] = [];
  const creditItems: CreditItemRow[] = [];
  const warnings: string[] = [];
  const notes: string[] = [];
  let skipped = 0;
  // One unusable file never aborts the pull: it is skipped and noted in the bundle warnings.
  const skip = (name: string, reason: string) => {
    skipped++;
    warnings.push(`${name}: skipped, ${reason.replace(/^The file \S+ could not be used: /, "")}`);
  };
  const counts = { orderFiles: 0, pdfs: 0, creditListFiles: 0, creditItemFiles: 0 };
  const addWarnings = (name: string, ws: string[]) => warnings.push(...ws.map((w) => `${name}: ${w}`));

  for (const name of await listFiles(rawDir, ".xlsx")) {
    const r = await load(rawDir, name);
    if (!r.ok) {
      skip(name, r.message);
      continue;
    }
    const f = r.file;
    if (f.kind === "orders") {
      orders.push(...f.data);
      counts.orderFiles++;
    } else if (f.kind === "credit-list") {
      creditList.push(...f.data);
      counts.creditListFiles++;
    } else if (f.kind === "credit-items") {
      creditItems.push(...f.data);
      counts.creditItemFiles++;
    } else {
      notes.push(`Skipped ${name}: it is not an SCC export.`);
      continue;
    }
    addWarnings(name, "warnings" in f ? f.warnings : []);
  }

  // Real layout: my_orders/ (one xlsx per store) and credit_requests/ (one xlsx per store). The store comes from the
  // file content; the file name is only a fallback for rows that have none.
  for (const name of await listFiles(path.join(rawDir, "my_orders"), ".xlsx")) {
    const r = await load(path.join(rawDir, "my_orders"), name);
    if (!r.ok) {
      skip(name, r.message);
      continue;
    }
    if (r.file.kind !== "orders") {
      skip(name, "it is not a My Orders export");
      continue;
    }
    const fallback = storeFromName(name);
    orders.push(...r.file.data.map((o) => (o.store || !fallback ? o : { ...o, store: fallback })));
    counts.orderFiles++;
    addWarnings(name, r.file.warnings);
  }
  for (const name of await listFiles(path.join(rawDir, "credit_requests"), ".xlsx")) {
    const r = await load(path.join(rawDir, "credit_requests"), name);
    if (!r.ok) {
      skip(name, r.message);
      continue;
    }
    if (r.file.kind !== "credit-list") {
      skip(name, "it is not a Credit Request list export");
      continue;
    }
    const fallback = storeFromName(name);
    creditList.push(...r.file.data.map((c) => (c.store || !fallback ? c : { ...c, store: fallback })));
    counts.creditListFiles++;
    addWarnings(name, r.file.warnings);
  }
  if (counts.orderFiles === 0) return failure("No My Orders export was found in the raw folder (a top-level .xlsx file or my_orders/).");

  for (const name of await listFiles(path.join(rawDir, "invoices"), ".pdf")) {
    const r = await load(path.join(rawDir, "invoices"), name);
    if (!r.ok) {
      skip(name, r.message);
      continue;
    }
    if (r.file.kind !== "invoice-pdf") {
      skip(name, "it is not an SCC invoice");
      continue;
    }
    invoices.push(r.file.data);
    counts.pdfs++;
    addWarnings(name, r.file.warnings);
  }

  // Total $ per order (the export omits it). Matched by store + invoice, else store + sales order.
  const totalsPath = path.join(rawDir, "my_orders_totals.json");
  if (await isFile(totalsPath)) {
    let totals: unknown;
    try {
      totals = JSON.parse(await readFile(totalsPath, "utf8"));
    } catch {
      return failure("my_orders_totals.json is not valid JSON.");
    }
    if (!Array.isArray(totals)) return failure("my_orders_totals.json must be a list.");
    const byInvoice = new Map<string, number | null>();
    const bySales = new Map<string, number | null>();
    for (const t of totals) {
      if (typeof t !== "object" || t === null) continue;
      const row = t as Record<string, unknown>;
      const store = normalizeStore(row.store);
      const amount = typeof row.totalDollars === "number" && Number.isFinite(row.totalDollars) ? row.totalDollars : null;
      if (typeof row.invoice === "string" && row.invoice.trim()) byInvoice.set(`${store}|${row.invoice.trim()}`, amount);
      if (typeof row.salesOrder === "string" && row.salesOrder.trim()) bySales.set(`${store}|${row.salesOrder.trim()}`, amount);
    }
    for (let i = 0; i < orders.length; i++) {
      const o = orders[i];
      const hit = o.invoice ? byInvoice.get(`${o.store}|${o.invoice}`) : undefined;
      const viaSales = hit === undefined && o.salesOrder ? bySales.get(`${o.store}|${o.salesOrder}`) : undefined;
      orders[i] = { ...o, totalDollars: hit ?? viaSales ?? null };
    }
  }

  // An order with no invoice yet is normal. A PDF with no order, and a Total $ that disagrees with the PDF, are warnings only.
  const orderInvoices = new Set(orders.map((o) => o.invoice).filter(Boolean));
  for (const inv of invoices) {
    if (!orderInvoices.has(inv.invoiceNo)) warnings.push(`Invoice ${inv.invoiceNo} has no matching order in the My Orders exports.`);
  }
  for (const o of orders) {
    const inv = o.invoice ? invoices.find((i) => i.invoiceNo === o.invoice) : undefined;
    if (inv && typeof o.totalDollars === "number" && inv.totalDue !== null && Math.abs(o.totalDollars - inv.totalDue) > 0.01) {
      warnings.push(`Invoice ${inv.invoiceNo}: Total $ ${o.totalDollars.toFixed(2)} differs from the PDF TOTAL AMOUNT DUE ${inv.totalDue.toFixed(2)}. The PDF amounts are used.`);
    }
  }

  for (const name of await listFiles(path.join(rawDir, "credit-items"), ".xlsx")) {
    const r = await load(path.join(rawDir, "credit-items"), name);
    if (!r.ok) {
      skip(name, r.message);
      continue;
    }
    if (r.file.kind !== "credit-items") {
      skip(name, "it is not a Credit Request Items export");
      continue;
    }
    creditItems.push(...r.file.data);
    counts.creditItemFiles++;
    addWarnings(name, r.file.warnings);
  }

  const bundle = buildSccBundle({ manifest: manifest.data, orders, invoices, creditList, creditItems, warnings });
  const valid = validateSccBundle(bundle);
  if (!valid.ok) return failure(valid.error.message);

  try {
    await mkdir(path.dirname(path.resolve(outFile)), { recursive: true });
    await writeFile(outFile, JSON.stringify(valid.data), "utf8");
  } catch {
    return failure(`The bundle could not be written to ${outFile}.`);
  }

  const b = valid.data;
  return {
    code: 0,
    lines: [
      ...notes,
      `Wrote ${outFile}`,
      `Stores: ${b.stores.join(", ") || "none"}`,
      `Orders: ${b.orders.length}, invoices: ${b.invoices.length}, credit requests: ${b.creditList.length}, credit items: ${b.creditItems.length}`,
      `Files read: ${counts.orderFiles} orders, ${counts.creditListFiles} credit list, ${counts.creditItemFiles} credit items, ${counts.pdfs} PDFs`,
      `Skipped files: ${skipped}`,
      `Warnings: ${b.warnings.length}`,
    ],
  };
}

async function main() {
  const [rawDir, outFile] = process.argv.slice(2);
  const r = await runSccBundle(rawDir, outFile);
  for (const l of r.lines) (r.code === 0 ? console.log : console.error)(l);
  process.exitCode = r.code;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) void main();
