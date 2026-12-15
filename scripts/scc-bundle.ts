// Builds one SCC bundle JSON from a directory of raw SCC exports. Usage: npm run scc:bundle -- <rawDir> <out.json>
// Reuses the app's parsers (lib/parse) and the bundle contract (lib/scc/bundle). Prints counts and file names only, never contents.
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseFile } from "../lib/parse/detect";
import { buildSccBundle, validateManifest, validateSccBundle } from "../lib/scc/bundle";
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
  const counts = { orderFiles: 0, pdfs: 0, creditListFiles: 0, creditItemFiles: 0 };
  const addWarnings = (name: string, ws: string[]) => warnings.push(...ws.map((w) => `${name}: ${w}`));

  for (const name of await listFiles(rawDir, ".xlsx")) {
    const r = await load(rawDir, name);
    if (!r.ok) return failure(r.message);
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
  if (counts.orderFiles === 0) return failure("No My Orders export was found in the raw folder (a top-level .xlsx file).");

  for (const name of await listFiles(path.join(rawDir, "invoices"), ".pdf")) {
    const r = await load(path.join(rawDir, "invoices"), name);
    if (!r.ok) return failure(r.message);
    if (r.file.kind !== "invoice-pdf") return failure(`The file ${name} is not an SCC invoice.`);
    invoices.push(r.file.data);
    counts.pdfs++;
    addWarnings(name, r.file.warnings);
  }

  for (const name of await listFiles(path.join(rawDir, "credit-items"), ".xlsx")) {
    const r = await load(path.join(rawDir, "credit-items"), name);
    if (!r.ok) return failure(r.message);
    if (r.file.kind !== "credit-items") return failure(`The file ${name} is not a Credit Request Items export.`);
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
