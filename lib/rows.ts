// Row model for the row-aligned side-by-side view (issue #8, ADR-0008). Pure: a StorePairing in, rows out.
// It only re-arranges what lib/pairing.ts already decided (pair by identifier, status from the engine). It never
// changes a status or a matching rule.
import { money } from "./checks/util";
import { AMBIGUOUS_FLAG } from "./invoice-key";
import type { ItemKind, PairItem, PairStatus, StorePairing } from "./pairing";

export type RowGroup = "Invoices" | "Credits" | "Transfers" | "Checked inside the worksheet" | "Other lines";

export const ROW_GROUPS: RowGroup[] = ["Invoices", "Credits", "Transfers", "Checked inside the worksheet", "Other lines"];

export interface PairRow {
  /** Unique within one pairing: the id of the left item, or of the right item when there is no left. */
  id: string;
  group: RowGroup;
  /** The worksheet line; null when the right item has no worksheet line (left placeholder). */
  left: PairItem | null;
  /** The counterpart; null when the worksheet line has no match (right placeholder). */
  right: PairItem | null;
  status: PairStatus;
  /** One plain-English flag per difference when both sides exist and the identifier matches but something differs. */
  flags: string[];
  /** Reason shown in the dashed placeholder on the empty side; null when both sides exist. */
  placeholderReason: string | null;
}

const NO_MATCH_RIGHT: Partial<Record<ItemKind, string>> = {
  "food-invoice": "No matching SCC invoice",
  "credit-memo": "No matching credit",
  transfer: "No matching transfer record",
  beverage: "Checked inside the worksheet",
  cash: "Checked inside the worksheet",
  other: "Nothing to compare this line with",
};

const NO_MATCH_LEFT = "Not on this store's worksheet";

function groupOf(it: PairItem): RowGroup {
  switch (it.kind) {
    case "food-invoice":
    case "scc-invoice":
      return "Invoices";
    case "credit-memo":
    case "credit-request":
      return "Credits";
    case "transfer":
    case "other-store-line":
      return "Transfers";
    case "beverage":
    case "cash":
      return "Checked inside the worksheet";
    default:
      return "Other lines";
  }
}

const signed = (n: number) => `${n > 0 ? "+" : "-"}${money(Math.abs(n))}`;

/** "2026-01-04" -> "1/4". */
function shortDate(iso: string): string {
  const [, m, d] = iso.split("-").map(Number);
  return m && d ? `${m}/${d}` : iso;
}

/** One flag per difference between a worksheet line and the counterpart it was paired with. */
export function differenceFlags(l: PairItem, r: PairItem): string[] {
  if (l.status !== "mismatch") return [...l.flags];
  const flags: string[] = [];
  if (l.difference !== null) flags.push(`Amount differs: ${money(l.amount)} vs ${money(r.amount)} (${signed(l.difference)})`);
  if (l.date && r.date && l.date !== r.date) flags.push(`Date differs: ${shortDate(l.date)} vs ${shortDate(r.date)}`);
  flags.push(...l.flags);
  if (flags.length === 0) flags.push(`Differs: ${l.reasons[0] ?? "the two sides do not agree"}`);
  return flags;
}

/** One row per pair, grouped, in the pairing's own order. Every item appears in exactly one row. */
export function buildRows(pairing: StorePairing): PairRow[] {
  const rightById = new Map(pairing.right.map((i) => [i.id, i]));
  const used = new Set<string>();
  const rows: PairRow[] = [];
  for (const l of pairing.left) {
    const r = l.partnerId ? (rightById.get(l.partnerId) ?? null) : null;
    if (r) used.add(r.id);
    rows.push({
      id: l.id,
      group: groupOf(l),
      left: l,
      right: r,
      status: l.status,
      flags: r ? differenceFlags(l, r) : [...l.flags],
      placeholderReason: r
        ? null
        : l.flags.some((f) => f.startsWith(AMBIGUOUS_FLAG))
          ? AMBIGUOUS_FLAG
          : (NO_MATCH_RIGHT[l.kind] ?? "No matching record"),
    });
  }
  for (const r of pairing.right) {
    if (used.has(r.id)) continue;
    rows.push({ id: r.id, group: groupOf(r), left: null, right: r, status: r.status, flags: [], placeholderReason: NO_MATCH_LEFT });
  }
  // Stable sort by group so the groups read in a fixed order.
  const order = (g: RowGroup) => ROW_GROUPS.indexOf(g);
  return rows
    .map((row, i) => ({ row, i }))
    .sort((a, b) => order(a.row.group) - order(b.row.group) || a.i - b.i)
    .map((x) => x.row);
}

/** Issues only: every row that is not Matched or Checked inside the worksheet. */
export const isIssueRow = (row: PairRow) => row.status !== "matched" && row.status !== "checked-inside-worksheet";
