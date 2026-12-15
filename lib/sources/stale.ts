// Staleness of a Drive bundle. Pure: the clock is passed in so tests can pin it.
export const STALE_AFTER_HOURS = 36;
const HOUR_MS = 3_600_000;

export interface Staleness {
  stale: boolean;
  /** Whole hours since the pull (rounded down), never negative. */
  hours: number;
}

/** Stale means strictly older than 36 hours. An unreadable timestamp counts as stale. */
export function staleness(pulledAt: string, nowMs: number): Staleness {
  const t = Date.parse(pulledAt);
  if (!Number.isFinite(t)) return { stale: true, hours: 0 };
  const ageMs = Math.max(0, nowMs - t);
  return { stale: ageMs > STALE_AFTER_HOURS * HOUR_MS, hours: Math.floor(ageMs / HOUR_MS) };
}

/** "Mon Jan 19, 6:02 AM CT" in US Central time (CST or CDT). */
export function formatPulledAtCt(pulledAt: string): string {
  const d = new Date(pulledAt);
  if (Number.isNaN(d.getTime())) return pulledAt;
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Chicago",
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return `${p.weekday} ${p.month} ${p.day}, ${p.hour}:${p.minute} ${String(p.dayPeriod).toUpperCase()} CT`;
}

/** Heading for the expandable list of notes from the pull, or null when there are none. */
export const pullNotesTitle = (warnings: readonly string[]): string | null =>
  warnings.length === 0 ? null : `Notes from the pull (${warnings.length})`;
