export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/** Strip leading zeros from a pure-digit store id ("01001" -> "1001"). Other values are only trimmed. */
export function normalizeStore(v: unknown): string {
  const s = String(v ?? "").trim();
  return /^\d+$/.test(s) ? s.replace(/^0+(?=\d)/, "") : s;
}

export function toNumber(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") {
    const t = v.replace(/[$,\s]/g, "");
    if (t === "" || !/^[+-]?\d*\.?\d+$/.test(t)) return null;
    return Number(t);
  }
  return null;
}

const pad = (n: number) => String(n).padStart(2, "0");

export function isoFromParts(y: number, m: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** Parse M/D/YYYY or MM/DD/YYYY (zero-padding optional). */
export function parseUsDate(s: string): string | null {
  const m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*$/.exec(s);
  return m ? isoFromParts(Number(m[3]), Number(m[1]), Number(m[2])) : null;
}

/** Excel dates arrive as UTC Date objects; text dates as MM/DD/YYYY. */
export function toIsoDate(v: unknown): string | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  if (typeof v === "string") {
    const us = parseUsDate(v);
    if (us) return us;
    const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(v.trim());
    return iso ? isoFromParts(Number(iso[1]), Number(iso[2]), Number(iso[3])) : null;
  }
  return null;
}
