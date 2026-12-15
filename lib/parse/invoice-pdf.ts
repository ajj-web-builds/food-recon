import type { InvoicePdf, ParseResult } from "../types";
import { normalizeStore, parseUsDate } from "../util";

interface TextItem {
  str: string;
  transform: number[];
}

const money = (s: string) => Number(s.replace(/,/g, ""));
const fail = (code: string, message: string): ParseResult<InvoicePdf> => ({ ok: false, error: { code, message } });

/** Group text items into lines by Y position; items on a line are joined with a wide gap. */
export function itemsToLines(items: TextItem[]): string[] {
  const sorted = items
    .filter((i) => i.str.trim() !== "")
    .map((i) => ({ s: i.str.trim(), x: i.transform[4], y: i.transform[5] }))
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: { y: number; parts: { s: string; x: number }[] }[] = [];
  for (const it of sorted) {
    const line = lines.find((l) => Math.abs(l.y - it.y) <= 2);
    if (line) line.parts.push(it);
    else lines.push({ y: it.y, parts: [it] });
  }
  return lines.map((l) => l.parts.sort((a, b) => a.x - b.x).map((p) => p.s).join("  "));
}

export async function extractPdfLines(bytes: ArrayBuffer | Uint8Array): Promise<string[]> {
  // Dynamic import: pdfjs is heavy and only needed once a PDF is dropped.
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  // In Node (the scc:bundle CLI, unit tests) there is no window: pdfjs runs its worker in-process and this block is skipped.
  if (typeof window !== "undefined" && !pdfjs.GlobalWorkerOptions.workerSrc) {
    // Worker is bundled and served from our own origin (no CDN).
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString();
  }
  const data = new Uint8Array(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)); // copy: pdfjs transfers the buffer
  const doc = await pdfjs.getDocument({ data, useWorkerFetch: false, verbosity: 0 }).promise;
  const lines: string[] = [];
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      lines.push(...itemsToLines(content.items.filter((i): i is typeof i & TextItem => "str" in i) as TextItem[]));
    }
  } finally {
    await doc.loadingTask.destroy();
  }
  return lines;
}

export async function parseInvoicePdf(bytes: ArrayBuffer | Uint8Array): Promise<ParseResult<InvoicePdf>> {
  let lines: string[];
  try {
    lines = await extractPdfLines(bytes);
  } catch {
    return fail("UNREADABLE", "This PDF could not be opened. It may be damaged or password protected.");
  }
  return parseInvoiceText(lines);
}

export function parseInvoiceText(lines: string[]): ParseResult<InvoicePdf> {
  const text = lines.join("\n");
  if (text.trim() === "") {
    return fail("NO_TEXT", "This PDF has no readable text (it may be a scanned image). Download the invoice again from the SCC hub.");
  }
  if (!/INVOICE/.test(text) || !/Invoice No:/i.test(text)) return fail("WRONG_TYPE", "This PDF does not look like an SCC invoice.");

  const invoiceNo = /Invoice No:?\s*(MN\d{7})/i.exec(text)?.[1];
  const dateRaw = /Invoice Date:?\s*(\d{1,2}\/\d{1,2}\/\d{4})/i.exec(text)?.[1];
  const invoiceDate = dateRaw ? parseUsDate(dateRaw) : null;
  if (!invoiceNo || !invoiceDate) return fail("NO_INVOICE_HEADER", "Could not find the invoice number and date in this PDF.");

  const storeRaw = /Domino.s Store\s+(\d{3,5})/i.exec(text)?.[1] ?? /Store:\s*(\d{3,5})\s+Route/i.exec(text)?.[1];
  const amt = "\\$?\\s*(-?[\\d,]+\\.\\d{2})";
  const food =
    new RegExp(`(?<!Non-)\\bFood\\s+SUBTOTAL:?\\s*${amt}`, "i").exec(text)?.[1] ??
    new RegExp(`(?<!Non-)\\bFood\\s*${amt}\\s*SUBTOTAL`, "i").exec(text)?.[1];
  if (!food) return fail("NO_FOOD_SUBTOTAL", "Could not find “Food SUBTOTAL” in this PDF.");
  // "Non-Food" may sit on the line above the amount and "SUBTOTAL:" on the line below it.
  // Real invoices can put the amount on its own text line just below the label, so fall back to the lines after it.
  const nonFood =
    new RegExp(`Non-?\\s*Food\\s*(?:SUBTOTAL:?\\s*)?${amt}`, "i").exec(text)?.[1] ?? amountBelowLabel(lines, /Non-?\s*Food\s*SUBTOTAL:?/i);
  const taxes = new RegExp(`TOTAL TAXES:?\\s*${amt}`, "i").exec(text)?.[1] ?? amountBelowLabel(lines, /TOTAL TAXES:?/i);
  const due = new RegExp(`TOTAL AMOUNT DUE:?\\s*${amt}`, "i").exec(text)?.[1] ?? amountBelowLabel(lines, /TOTAL AMOUNT DUE:?/i);

  return {
    ok: true,
    data: {
      invoiceNo,
      invoiceDate,
      store: storeRaw ? normalizeStore(storeRaw) : null,
      foodSubtotal: money(food),
      nonFoodSubtotal: nonFood ? money(nonFood) : null,
      totalTaxes: taxes ? money(taxes) : null,
      totalDue: due ? money(due) : null,
    },
    warnings: [
      ...(storeRaw ? [] : ["Store not found on invoice"]),
      ...(nonFood ? [] : ["Non-Food SUBTOTAL not found"]),
      ...(taxes ? [] : ["TOTAL TAXES not found"]),
      ...(due ? [] : ["TOTAL AMOUNT DUE not found"]),
    ],
  };
}

const MONEY = /\$?\s*(-?[\d,]+\.\d{2})/;

/** The first money value after a label: on the label's line, else on one of the next two lines (skipping other totals). */
export function amountBelowLabel(lines: string[], label: RegExp): string | undefined {
  for (let i = 0; i < lines.length; i++) {
    const m = label.exec(lines[i]);
    if (!m) continue;
    const same = MONEY.exec(lines[i].slice(m.index + m[0].length));
    if (same) return same[1];
    for (let j = i + 1; j <= i + 2 && j < lines.length; j++) {
      if (/TOTAL/i.test(lines[j])) break;
      const next = MONEY.exec(lines[j]);
      if (next) return next[1];
    }
  }
  return undefined;
}
