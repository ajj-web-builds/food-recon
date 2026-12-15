// Pure export/import helpers: CSV of flags and JSON session files. No DOM, no storage.
import type { CheckResult } from "./checks";
import { NOTE_MAX } from "./review";
import type { ReviewProgress, Session, SessionData } from "./types";
import { SESSION_VERSION } from "./types";
import { round2 } from "./util";

export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

const HEADERS = [
  "Status",
  "Reason code",
  "Reason",
  "Check type",
  "Source",
  "Store",
  "Period start",
  "Period end",
  "Date",
  "Invoice",
  "Worksheet amount",
  "Source amount",
  "Difference",
  "Reviewed",
  "Resolved",
  "Note",
];

/** Text cells starting with = + - @ (or tab/CR) get a leading apostrophe so spreadsheets never run them as formulas. */
function cell(v: string): string {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
const amount = (n: number | null) => (n === null ? "" : round2(n).toFixed(2));

/** CSV (CRLF) of every result with status "Flag", including review state and notes. */
export function flagsToCsv(results: CheckResult[], progress: ReviewProgress): string {
  const rows = results
    .filter((r) => r.status === "Flag")
    .map((r) => {
      const rv = progress.reviews[r.key];
      return [
        cell(r.status),
        cell(r.code),
        cell(r.reason),
        cell(r.checkType),
        cell(r.source),
        cell(r.store),
        cell(r.periodStart),
        cell(r.periodEnd),
        cell(r.date ?? ""),
        cell(r.invoice),
        amount(r.worksheetAmount),
        amount(r.sourceAmount),
        amount(r.difference),
        rv?.reviewed ? "Yes" : "No",
        rv?.resolved ? "Yes" : "No",
        cell(rv?.note ?? ""),
      ].join(",");
    });
  return [HEADERS.join(","), ...rows].join("\r\n") + "\r\n";
}

export function sessionToJson(s: Session): string {
  return JSON.stringify(s, null, 2);
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isObjArray = (v: unknown): v is Record<string, unknown>[] => Array.isArray(v) && v.every(isObj);

export type ImportResult = { ok: true; session: Session } | { ok: false; message: string };

function cleanProgress(raw: unknown): ReviewProgress {
  const out: ReviewProgress = { reviews: {}, storeDone: {} };
  if (!isObj(raw)) return out;
  if (isObj(raw.reviews)) {
    out.reviews = Object.fromEntries(
      Object.entries(raw.reviews)
        .filter(([, v]) => isObj(v))
        .map(([k, v]): [string, ReviewProgress["reviews"][string]] => {
          const o = v as Record<string, unknown>;
          const note = typeof o.note === "string" ? o.note.slice(0, NOTE_MAX) : "";
          return [k, { reviewed: o.reviewed === true, resolved: o.resolved === true, ...(note ? { note } : {}) }];
        }),
    );
  }
  if (isObj(raw.storeDone)) {
    out.storeDone = Object.fromEntries(
      Object.entries(raw.storeDone)
        .filter(([, v]) => v === true)
        .map(([k]): [string, boolean] => [k, true]),
    );
  }
  return out;
}

/** Validate an imported session file. Never throws; unknown fields are dropped. */
export function parseSessionJson(text: string): ImportResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, message: "This file is not valid JSON." };
  }
  if (!isObj(raw)) return { ok: false, message: "This file is not a Food Recon session." };
  if (raw.version !== SESSION_VERSION) return { ok: false, message: "This session file is from a different version and cannot be opened." };
  const d = raw.data;
  if (!isObj(d)) return { ok: false, message: "The session file has no data." };
  const bad = (m: string): ImportResult => ({ ok: false, message: `The session file is damaged (${m}).` });
  const worksheets = d.worksheets;
  if (!isObjArray(worksheets)) return bad("worksheets");
  for (const w of worksheets) {
    if (typeof w.store !== "string" || typeof w.beginDate !== "string" || typeof w.endDate !== "string") return bad("worksheet header");
    if (!isObj(w.summary) || !isObjArray(w.lines)) return bad("worksheet lines");
  }
  if (!isObjArray(d.orders) || !isObjArray(d.invoices) || !isObjArray(d.creditList)) return bad("source data");
  if (!Array.isArray(d.creditItems) || !d.creditItems.every(isObjArray)) return bad("credit items");
  const data = {
    worksheets,
    orders: d.orders,
    invoices: d.invoices,
    creditList: d.creditList,
    creditItems: d.creditItems,
  } as unknown as SessionData;
  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 100) : "Imported session";
  return {
    ok: true,
    session: {
      version: SESSION_VERSION,
      id: typeof raw.id === "string" ? raw.id.slice(0, 80) : "",
      name,
      savedAt: typeof raw.savedAt === "string" ? raw.savedAt : new Date().toISOString(),
      data,
      progress: cleanProgress(raw.progress),
    },
  };
}
