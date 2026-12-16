// Invoice number matching (issue #10, ADR-0009). Pure helpers. One system does not allow letters in the worksheet
// entry, so invoice IDs pair on their numeric part: a leading 2-letter prefix is dropped and so are leading zeros.
const FITS = /^([A-Za-z]{2})?(\d+)$/;

/** The pairing key: digits without leading zeros. An id that does not fit the pattern falls back to trimmed upper case. */
export function invoiceKey(id: string): string {
  const t = (id ?? "").trim();
  const m = FITS.exec(t);
  if (!m) return t.toUpperCase();
  return m[2].replace(/^0+(?=\d)/, "");
}

/** The upper-cased 2-letter prefix, or null when there is none (or the id does not fit the pattern). */
export function invoicePrefix(id: string): string | null {
  const m = FITS.exec((id ?? "").trim());
  return m?.[1] ? m[1].toUpperCase() : null;
}

/** True when the entry has no letters at all, for example "0473528" (entered without letters, PULSE 4.0). */
export const hasNoLetters = (id: string): boolean => /^\s*\d+\s*$/.test(id ?? "");

export const PULSE_CHIP = "PULSE 4.0";
export const PULSE_TEXT = "Entered without letters (PULSE 4.0)";
export const prefixFlag = (ws: string, scc: string) => `Prefix differs: ${ws} vs ${scc}`;
export const AMBIGUOUS_FLAG = "Ambiguous invoice number";
