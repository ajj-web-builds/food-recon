"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { CheckResult } from "@/lib/checks";
import { money } from "@/lib/checks/util";
import type { PairItem, PairStatus, RightGroup, StorePairing } from "@/lib/pairing";
import { NOTE_MAX, type ReviewPatch } from "@/lib/review";
import type { ReviewProgress } from "@/lib/types";
import { btnPlain, fmtDate, inputCls } from "./ui";

const CHIP: Record<PairStatus, { icon: string; cls: string }> = {
  matched: { icon: "✓", cls: "bg-green-800 text-white" },
  mismatch: { icon: "≠", cls: "bg-amber-300 text-black" },
  "not-found": { icon: "✕", cls: "bg-red-700 text-white" },
  "not-on-worksheet": { icon: "✕", cls: "bg-red-700 text-white" },
  "checked-inside-worksheet": { icon: "●", cls: "bg-neutral-200 text-black" },
  "no-data": { icon: "○", cls: "bg-white text-black" },
  "needs-review": { icon: "?", cls: "bg-amber-300 text-black" },
};

function chipText(it: PairItem): string {
  switch (it.status) {
    case "matched":
      return "Matched";
    case "mismatch":
      return it.difference !== null ? "Amount differs" : "Differs";
    case "not-found":
      return it.missingFrom ?? "Not found";
    case "not-on-worksheet":
      return "Not on this store's worksheet";
    case "checked-inside-worksheet":
      return "Checked inside the worksheet";
    case "no-data":
      return it.missingFrom ?? "No SCC data loaded";
    case "needs-review":
      return "Needs review";
  }
}

const signed = (n: number) => `${n > 0 ? "+" : "-"}${money(Math.abs(n))}`;
const isIssue = (it: PairItem) => it.status !== "matched" && it.status !== "checked-inside-worksheet";
const RIGHT_GROUPS: RightGroup[] = ["SCC invoices", "Credit requests", "Other stores' worksheets"];
const safeId = (k: string) => k.replace(/[^a-zA-Z0-9]/g, "_");

function Chip({ it }: { it: PairItem }) {
  const s = CHIP[it.status];
  return (
    <span className={`inline-flex items-center gap-1 border-2 border-black px-2 py-0.5 text-sm font-bold ${s.cls}`}>
      <span aria-hidden="true">{s.icon}</span>
      {chipText(it)}
    </span>
  );
}

interface Props {
  pairing: StorePairing;
  /** The engine results for this store, to find the review state behind each line. */
  results: CheckResult[];
  progress: ReviewProgress;
  onReview: (key: string, patch: ReviewPatch) => void;
}

export function TwoPane({ pairing, results, progress, onReview }: Props) {
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const refs = useRef(new Map<string, HTMLLIElement>());

  const byId = useMemo(() => new Map([...pairing.left, ...pairing.right].map((i) => [i.id, i])), [pairing]);
  const byKey = useMemo(() => new Map(results.map((r) => [r.key, r])), [results]);
  const active = hover ?? selected;
  const partnerOfActive = active ? (byId.get(active)?.partnerId ?? null) : null;

  // Bring the partner into view inside its own scrolling pane (never scrolls the page).
  useEffect(() => {
    if (!partnerOfActive) return;
    const el = refs.current.get(partnerOfActive);
    const pane = el?.closest<HTMLElement>("[data-pane]");
    if (!el || !pane || pane.scrollHeight <= pane.clientHeight) return;
    const e = el.getBoundingClientRect();
    const p = pane.getBoundingClientRect();
    if (e.top < p.top) pane.scrollTop -= p.top - e.top;
    else if (e.bottom > p.bottom) pane.scrollTop += e.bottom - p.bottom;
  }, [partnerOfActive]);

  const left = issuesOnly ? pairing.left.filter(isIssue) : pairing.left;
  const right = issuesOnly ? pairing.right.filter(isIssue) : pairing.right;
  const s = pairing.summary;

  function renderItem(it: PairItem) {
    const highlighted = it.id === active || it.id === partnerOfActive;
    const chosen = it.id === selected;
    const c = it.counterpart;
    const isLeft = it.side === "left";
    const detail =
      it.difference !== null && c
        ? isLeft
          ? `Worksheet ${money(it.amount)} vs ${c.source} ${money(c.amount)}, difference ${signed(it.difference)}`
          : `Worksheet ${money(c.amount)} vs ${it.group ?? "source"} ${money(it.amount)}, difference ${signed(it.difference)}`
        : null;
    const cText = c ? `${c.source} ${c.id}${c.date ? ` · ${fmtDate(c.date)}` : ""} · ${money(c.amount)}` : null;
    const acts = isLeft ? it.resultKeys.map((k) => byKey.get(k)).filter((r): r is CheckResult => !!r && r.status !== "Matched") : [];
    return (
      <li
        key={it.id}
        ref={(el) => {
          if (el) refs.current.set(it.id, el);
          else refs.current.delete(it.id);
        }}
        className={`border-2 border-black text-black ${highlighted ? "bg-yellow-100 ring-4 ring-blue-700" : "bg-white"}`}
      >
        <button
          type="button"
          aria-pressed={chosen}
          onClick={() => setSelected(chosen ? null : it.id)}
          onMouseEnter={() => setHover(it.id)}
          onMouseLeave={() => setHover(null)}
          onFocus={() => setHover(it.id)}
          onBlur={() => setHover(null)}
          className="flex min-h-11 w-full flex-col gap-1 p-3 text-left hover:bg-yellow-100"
        >
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Chip it={it} />
            <span className="text-base font-bold">{it.label}</span>
          </span>
          <span className="text-base">
            {it.kind === "beverage" ? (
              // The week range is in the label; show the date only when it is a delivery date, and the amount when there is one.
              <>{it.amount !== null ? <strong>{money(it.amount)}</strong> : <span>No amount</span>}</>
            ) : (
              <>
                {fmtDate(it.date)} · {it.invoice || "no invoice"} · <strong>{money(it.amount)}</strong>
              </>
            )}
          </span>
          {detail && <span className="text-base font-bold">{detail}</span>}
          {isLeft && cText && <span className="text-base md:hidden">Compared with: {cText}</span>}
          {!isLeft && cText && <span className="text-base">Compared with: {cText}</span>}
        </button>
        {acts.map((r) => (
          <div key={r.key} className="border-t-2 border-black bg-neutral-100 px-3 py-1">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
              {(["reviewed", "resolved"] as const).map((f) => (
                <label key={f} className="flex min-h-11 min-w-11 cursor-pointer items-center gap-2 pr-2 text-base font-bold">
                  <input
                    type="checkbox"
                    className="h-6 w-6 shrink-0"
                    checked={!!progress.reviews[r.key]?.[f]}
                    onChange={(e) => onReview(r.key, f === "reviewed" ? { reviewed: e.target.checked } : { resolved: e.target.checked })}
                  />
                  {f === "reviewed" ? "Reviewed" : "Resolved"}
                  {acts.length > 1 && <span className="sr-only"> {r.code}</span>}
                </label>
              ))}
            </div>
            <details className="pb-1">
              <summary className="min-h-11 cursor-pointer text-base font-bold leading-[2.75rem]">
                {progress.reviews[r.key]?.note ? "Note saved" : "Add a note"}
                {acts.length > 1 ? ` (${r.code})` : ""}
              </summary>
              <label htmlFor={`tp-note-${safeId(r.key)}`} className="block text-base font-bold">
                Note (optional)
              </label>
              <textarea
                id={`tp-note-${safeId(r.key)}`}
                className={`${inputCls} mt-1`}
                rows={3}
                maxLength={NOTE_MAX}
                value={progress.reviews[r.key]?.note ?? ""}
                onChange={(e) => onReview(r.key, { note: e.target.value })}
              />
            </details>
          </div>
        ))}
      </li>
    );
  }

  const stat = (n: number, label: string) => (
    <li className="border-2 border-black bg-white px-3 py-1 text-base font-bold text-black">
      {n} {label}
    </li>
  );

  return (
    <div
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          setSelected(null);
          setHover(null);
        }
      }}
    >
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Side by side summary">
        <ul className="flex flex-wrap gap-2">
          {stat(s.matched, "Matched")}
          {stat(s.mismatch, "Amount differs")}
          {stat(s.notFound, "Not found")}
          {stat(s.notOnWorksheet, "Not on worksheet")}
          {stat(s.needsReview, "Needs review")}
        </ul>
        <div className="ml-auto flex gap-2" role="group" aria-label="Show">
          {[false, true].map((v) => (
            <button
              key={String(v)}
              type="button"
              aria-pressed={issuesOnly === v}
              onClick={() => setIssuesOnly(v)}
              className={`${btnPlain} ${issuesOnly === v ? "!bg-yellow-300" : ""}`}
            >
              {v ? "Issues only" : "All"}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-1 text-sm text-black">Select a line to highlight its partner on the other side. Esc clears.</p>

      <div className="mt-3 flex flex-col gap-4 md:grid md:grid-cols-2 md:items-start">
        <div
          role="region"
          aria-label={`Store ${pairing.store} worksheet`}
          data-pane
          tabIndex={0}
          className="md:max-h-[70vh] md:overflow-y-auto"
        >
          <h3 className="mb-2 text-xl font-extrabold">Store {pairing.store} worksheet</h3>
          {left.length === 0 ? <p className="text-base">Nothing to show.</p> : <ul className="flex flex-col gap-2">{left.map(renderItem)}</ul>}
        </div>
        <div
          role="region"
          aria-label="Everything else for this store"
          data-pane
          tabIndex={0}
          className="md:max-h-[70vh] md:overflow-y-auto"
        >
          <h3 className="mb-2 text-xl font-extrabold">Everything else for this store</h3>
          {RIGHT_GROUPS.map((g) => {
            const items = right.filter((i) => i.group === g);
            return (
              <section key={g} className="mb-3" aria-labelledby={`tp-${safeId(g)}`}>
                <h4 id={`tp-${safeId(g)}`} className="mb-1 text-lg font-extrabold">
                  {g} ({items.length})
                </h4>
                {items.length === 0 ? <p className="text-base">None.</p> : <ul className="flex flex-col gap-2">{items.map(renderItem)}</ul>}
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
