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

/** Amounts found by position, used when the same-line text match misses. */
export interface AmountHints {
  nonFood?: string;
  taxes?: string;
  due?: string;
}

const MONEY_ONLY = /^\$?\s*-?[\d,]+\.\d{2}$/;
const MAX_DY = 12;
const GEO_LABELS = {
  nonFood: /Non-?\s*Food\s*SUBTOTAL:?/i,
  taxes: /TOTAL TAXES:?/i,
  due: /TOTAL AMOUNT DUE:?/i,
  food: /(?<!Non-)\bFood\s+SUBTOTAL:?/i,
} as const;

/**
 * Find each label's amount by geometry, not line order: the money-only item in the label's column (at or right of the
 * label's left edge) with the smallest vertical distance (at most 12 units) that no other label is closer to.
 */
export function amountsByPosition(items: TextItem[]): AmountHints {
  const all = items.filter((i) => i.str.trim() !== "").map((i) => ({ s: i.str.trim(), x: i.transform[4], y: i.transform[5] }));
  const labels = (Object.keys(GEO_LABELS) as (keyof typeof GEO_LABELS)[]).flatMap((k) =>
    all.filter((i) => GEO_LABELS[k].test(i.s)).map((i) => ({ k, x: i.x, y: i.y })),
  );
  const out: AmountHints = {};
  const amounts = all.filter((i) => MONEY_ONLY.test(i.s));
  for (const l of labels) {
    if (l.k === "food") continue;
    const mine = amounts
      .filter((a) => a.x + 1 >= l.x && Math.abs(a.y - l.y) <= MAX_DY)
      // Not claimed: no other label is strictly closer vertically to this amount (and to its left).
      .filter((a) => !labels.some((o) => o !== l && o.x <= a.x + 1 && Math.abs(a.y - o.y) < Math.abs(a.y - l.y)))
      .sort((a, b) => Math.abs(a.y - l.y) - Math.abs(b.y - l.y) || a.x - b.x);
    const hit = mine[0] && MONEY.exec(mine[0].s)?.[1];
    if (hit && out[l.k] === undefined) out[l.k] = hit;
  }
  return out;
}

export async function extractPdfLines(bytes: ArrayBuffer | Uint8Array): Promise<string[]> {
  return (await extractPdf(bytes)).lines;
}

async function extractPdf(bytes: ArrayBuffer | Uint8Array): Promise<{ lines: string[]; hints: AmountHints }> {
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
  const hints: AmountHints = {};
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const items = content.items.filter((i): i is typeof i & TextItem => "str" in i) as TextItem[];
      lines.push(...itemsToLines(items));
      const h = amountsByPosition(items);
      hints.nonFood ??= h.nonFood;
      hints.taxes ??= h.taxes;
      hints.due ??= h.due;
    }
  } finally {
    await doc.loadingTask.destroy();
  }
  return { lines, hints };
}

export async function parseInvoicePdf(bytes: ArrayBuffer | Uint8Array): Promise<ParseResult<InvoicePdf>> {
  let lines: string[];
  let hints: AmountHints;
  try {
    ({ lines, hints } = await extractPdf(bytes));
  } catch {
    return fail("UNREADABLE", "This PDF could not be opened. It may be damaged or password protected.");
  }
  return parseInvoiceText(lines, hints);
}

export function parseInvoiceText(lines: string[], hints: AmountHints = {}): ParseResult<InvoicePdf> {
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
  // "Non-Food" may sit on the line above the amount and "SUBTOTAL:" on the line below it. Order of tries: same line,
  // then position (the amount can sit just above or below the label), then the lines after the label.
  const nonFood =
    new RegExp(`Non-?\\s*Food\\s*(?:SUBTOTAL:?\\s*)?${amt}`, "i").exec(text)?.[1] ?? hints.nonFood ?? amountBelowLabel(lines, /Non-?\s*Food\s*SUBTOTAL:?/i);
  const taxes = new RegExp(`TOTAL TAXES:?\\s*${amt}`, "i").exec(text)?.[1] ?? hints.taxes ?? amountBelowLabel(lines, /TOTAL TAXES:?/i);
  const due = new RegExp(`TOTAL AMOUNT DUE:?\\s*${amt}`, "i").exec(text)?.[1] ?? hints.due ?? amountBelowLabel(lines, /TOTAL AMOUNT DUE:?/i);
  // An invoice with no Food section is valid (Non-Food only): food is 0. Only fail when nothing else identifies it as an invoice with totals.
  if (!food && !nonFood && !due) return fail("NO_FOOD_SUBTOTAL", "Could not find “Food SUBTOTAL” in this PDF.");
  const foodHeader = /(?<!Non-)\bFood\s+SUBTOTAL/i.test(text);

  return {
    ok: true,
    data: {
      invoiceNo,
      invoiceDate,
      store: storeRaw ? normalizeStore(storeRaw) : null,
      foodSubtotal: food ? money(food) : 0,
      nonFoodSubtotal: nonFood ? money(nonFood) : null,
      totalTaxes: taxes ? money(taxes) : null,
      totalDue: due ? money(due) : null,
    },
    warnings: [
      ...(storeRaw ? [] : ["Store not found on invoice"]),
      ...(food ? [] : [foodHeader ? "Food SUBTOTAL not found" : "No food on this invoice"]),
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
