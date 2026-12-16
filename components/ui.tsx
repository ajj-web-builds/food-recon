import type { CheckStatus } from "@/lib/checks";
import type { GroupStatus } from "@/lib/review";

export const btn =
  "inline-flex min-h-11 items-center justify-center gap-2 border-2 border-black bg-yellow-300 px-4 py-2 text-base font-bold text-black hover:bg-yellow-200 disabled:cursor-not-allowed disabled:opacity-50";
export const btnPlain =
  "inline-flex min-h-11 items-center justify-center gap-2 border-2 border-black bg-white px-4 py-2 text-base font-bold text-black hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-50";
export const btnDanger =
  "inline-flex min-h-11 items-center justify-center gap-2 border-2 border-red-800 bg-white px-4 py-2 text-base font-bold text-red-800 hover:bg-red-50";
export const inputCls = "min-h-11 w-full border-2 border-black bg-white px-3 py-2 text-base text-black";
export const panel = "border-2 border-black bg-white p-4 text-black";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-01-04" -> "Jan 4, 2026" without time-zone surprises. */
export function fmtDate(iso: string | null): string {
  if (!iso) return "no date";
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}

export function fmtPeriod(start: string, end: string): string {
  return `${fmtDate(start)} to ${fmtDate(end)}`;
}

const STATUS_STYLE: Record<CheckStatus, { icon: string; cls: string }> = {
  Flag: { icon: "⚑", cls: "bg-red-700 text-white" },
  "Needs review": { icon: "?", cls: "bg-amber-300 text-black" },
  Matched: { icon: "✓", cls: "bg-green-800 text-white" },
};

/** Status is always shown as icon + text, never color alone. */
export function StatusBadge({ status }: { status: CheckStatus }) {
  const s = STATUS_STYLE[status];
  return (
    <span className={`inline-flex items-center gap-1 border-2 border-black px-2 py-0.5 text-sm font-bold ${s.cls}`}>
      <span aria-hidden="true">{s.icon}</span>
      {status}
    </span>
  );
}

const GROUP_STYLE: Record<GroupStatus, { icon: string; cls: string }> = {
  Done: { icon: "✓", cls: "bg-green-800 text-white" },
  "In progress": { icon: "◐", cls: "bg-blue-800 text-white" },
  "Not started": { icon: "○", cls: "bg-white text-black" },
  Clean: { icon: "✓", cls: "bg-neutral-200 text-black" },
};

export function GroupStatusBadge({ status }: { status: GroupStatus }) {
  const s = GROUP_STYLE[status];
  return (
    <span className={`inline-flex items-center gap-1 border-2 border-black px-2 py-0.5 text-sm font-bold ${s.cls}`}>
      <span aria-hidden="true">{s.icon}</span>
      {status}
    </span>
  );
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Issues left as text plus a bar (role="progressbar"). Handled = Reviewed, Resolved or fixed by a correction. */
export function ProgressMeter({ label, handled, actionable }: { label: string; handled: number; actionable: number }) {
  const left = Math.max(0, actionable - handled);
  const pct = actionable === 0 ? 100 : Math.round((handled / actionable) * 100);
  return (
    <div data-testid="progress-meter">
      <p className="text-base font-bold">
        {label}: {left} {left === 1 ? "issue" : "issues"} left of {actionable}
      </p>
      <div
        role="progressbar"
        aria-label={`${label}: issues handled`}
        aria-valuemin={0}
        aria-valuemax={actionable}
        aria-valuenow={Math.min(handled, actionable)}
        aria-valuetext={`${handled} of ${actionable} handled, ${left} left`}
        className="mt-1 h-4 border-2 border-black bg-white"
      >
        <div className="h-full bg-green-800" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
