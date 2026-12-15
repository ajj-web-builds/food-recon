import type { ParseResult, ParsedFile } from "../types";
import { parseCreditItemsFromWorkbook, parseCreditListFromWorkbook } from "./credit";
import { loadWorkbook } from "./excel";
import { parseInvoicePdf } from "./invoice-pdf";
import { parseOrdersFromWorkbook } from "./orders";
import { parseWorksheetFromWorkbook } from "./worksheet";

function isPdf(b: Uint8Array) {
  return b.length > 4 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46; // %PDF
}
function isZip(b: Uint8Array) {
  return b.length > 4 && b[0] === 0x50 && b[1] === 0x4b; // PK
}

/** Detect file type from content (never the file name) and parse. Never throws. */
export async function parseFile(bytes: ArrayBuffer | Uint8Array): Promise<ParsedFile> {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  try {
    if (isPdf(b)) {
      const r = await parseInvoicePdf(b);
      return r.ok ? { kind: "invoice-pdf", data: r.data, warnings: r.warnings } : { kind: "error", message: r.error.message };
    }
    if (!isZip(b)) return { kind: "unknown", message: "This file type is not recognized. Use .xlsx or .pdf files." };
    let wb;
    try {
      wb = await loadWorkbook(b);
    } catch {
      return { kind: "error", message: "This file could not be read as an Excel workbook." };
    }
    const attempts: [ParsedFile["kind"], () => ParseResult<unknown>][] = [
      ["worksheet", () => parseWorksheetFromWorkbook(wb)],
      ["orders", () => parseOrdersFromWorkbook(wb)],
      ["credit-list", () => parseCreditListFromWorkbook(wb)],
      ["credit-items", () => parseCreditItemsFromWorkbook(wb)],
    ];
    for (const [kind, run] of attempts) {
      const r = run();
      if (r.ok) return { kind, data: r.data, warnings: r.warnings } as ParsedFile;
      if (r.error.code !== "WRONG_TYPE") return { kind: "error", message: r.error.message };
    }
    return { kind: "unknown", message: "This Excel file is not a worksheet or a known SCC export." };
  } catch {
    return { kind: "error", message: "This file could not be read." };
  }
}
