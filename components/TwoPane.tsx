"use client";

import { useMemo, useState } from "react";
import type { CheckResult } from "@/lib/checks";
import { money } from "@/lib/checks/util";
import { correctionsForItem, correctionTarget, formatValue, type TargetInfo } from "@/lib/corrections";
import { PULSE_CHIP, PULSE_TEXT } from "@/lib/invoice-key";
import type { PairItem, PairStatus, StorePairing } from "@/lib/pairing";
import { buildRows, isIssueRow, ROW_GROUPS, type PairRow } from "@/lib/rows";
import { NOTE_MAX, type ReviewPatch } from "@/lib/review";
import type { Correction, CorrectionField, CorrectionValue, ReviewProgress, SessionData } from "@/lib/types";
import { CorrectionForm } from "./CorrectionForm";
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

// Row band and tint: a thick left band plus a tint; the chip in each cell carries the icon and text, so colour is never alone.
const BAND: Record<PairStatus, string> = {
  matched: "border-l-green-800 bg-green-50",
  mismatch: "border-l-amber-500 bg-amber-50",
  "not-found": "border-l-red-700 bg-red-50",
  "not-on-worksheet": "border-l-red-700 bg-red-50",
  "checked-inside-worksheet": "border-l-neutral-500 bg-neutral-100",
  "no-data": "border-l-neutral-500 bg-white",
  "needs-review": "border-l-amber-500 bg-amber-50",
};
// A corrected row has its own thick blue border all round, so it never looks like an original match.
const CORRECTED_BAND = "border-4 border-blue-800 bg-blue-50";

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
  /** The data the pairing was built from (corrections already applied). */
  data: SessionData;
  corrections: Correction[];
  onCorrect: (info: TargetInfo, field: CorrectionField, value: CorrectionValue, reason: string) => void;
}

export function TwoPane({ pairing, results, progress, onReview, data, corrections, onCorrect }: Props) {
  const [editing, setEditing] = useState<string | null>(null);
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);

  const rows = useMemo(() => buildRows(pairing), [pairing]);
  const byId = useMemo(() => new Map([...pairing.left, ...pairing.right].map((i) => [i.id, i])), [pairing]);
  const byKey = useMemo(() => new Map(results.map((r) => [r.key, r])), [results]);
  const active = hover ?? selected;
  const partnerOfActive = active ? (byId.get(active)?.partnerId ?? null) : null;

  // Issues only: not Matched or Checked inside, and not already Reviewed or Resolved, nor marked a known adjustment.
  const cellOf = (r: PairRow) => r.left ?? r.right;
  const isHandled = (r: PairRow) => {
    const it = cellOf(r);
    if (!it) return false;
    const adjusted = [r.left, r.right].some((c) => c && correctionsForItem(c, corrections, data).some((x) => x.field === "adjustment"));
    const open = it.resultKeys.map((k) => byKey.get(k)).filter((x): x is CheckResult => !!x && x.status !== "Matched");
    return adjusted || (open.length > 0 && open.every((x) => !!progress.reviews[x.key]?.reviewed || !!progress.reviews[x.key]?.resolved));
  };
  const shown = issuesOnly ? rows.filter((r) => isIssueRow(r) && !isHandled(r)) : rows;
  const s = pairing.summary;

  function renderCell(it: PairItem) {
    const highlighted = it.id === active || it.id === partnerOfActive;
    const chosen = it.id === selected;
    const isLeft = it.side === "left";
    const fixes = correctionsForItem(it, corrections, data);
    const isAdjusted = fixes.some((c) => c.field === "adjustment");
    // Original struck through next to the corrected value; the screen reader hears both.
    const withFix = (f: "date" | "invoice" | "amount", text: string) => {
      const fx = fixes.filter((c) => c.field === f || (f === "invoice" && c.field === "store"));
      if (fx.length === 0) return text;
      const c = fx[0];
      return (
        <>
          <s>
            <span className="sr-only">Original: </span>
            {f === "date" ? fmtDate(c.original === null ? null : String(c.original)) : formatValue(f, c.original)}
          </s>{" "}
          <span className="sr-only">Corrected to: </span>
          {text}
        </>
      );
    };
    const partnerItem = it.partnerId ? byId.get(it.partnerId) : null;
    const info = correctionTarget(it, data, partnerItem);
    const acts = isLeft ? it.resultKeys.map((k) => byKey.get(k)).filter((r): r is CheckResult => !!r && r.status !== "Matched") : [];
    return (
      <div className={`flex min-w-0 flex-1 flex-col border-2 border-black text-black ${highlighted ? "bg-yellow-100 ring-4 ring-blue-700" : "bg-white"}`}>
        <button
          type="button"
          aria-pressed={chosen}
          onClick={() => setSelected(chosen ? null : it.id)}
          onMouseEnter={() => setHover(it.id)}
          onMouseLeave={() => setHover(null)}
          onFocus={() => setHover(it.id)}
          onBlur={() => setHover(null)}
          className="flex min-h-11 w-full flex-1 flex-col gap-1 p-3 text-left hover:bg-yellow-100"
        >
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Chip it={it} />
            {fixes.some((c) => c.field !== "adjustment") && (
              <span className="inline-flex items-center gap-1 border-2 border-black bg-blue-800 px-2 py-0.5 text-sm font-bold text-white">
                <span aria-hidden="true">✎</span>
                <span>Corrected</span>
              </span>
            )}
            {it.chips.includes(PULSE_CHIP) && (
              <span
                className="inline-flex items-center border-2 border-neutral-600 bg-neutral-200 px-2 py-0.5 text-sm font-bold text-neutral-900"
                title={PULSE_TEXT}
              >
                {PULSE_CHIP}
                <span className="sr-only">. {PULSE_TEXT}</span>
              </span>
            )}
            <span className="break-words text-base font-bold">{it.label}</span>
          </span>
          <span className="text-base">
            {it.kind === "beverage" ? (
              // The week range is in the label; show the amount when there is one.
              <>{it.amount !== null ? <strong>{money(it.amount)}</strong> : <span>No amount</span>}</>
            ) : (
              <>
                {withFix("date", fmtDate(it.date))} · {withFix("invoice", it.invoice || "no invoice")} · <strong>{withFix("amount", money(it.amount))}</strong>
              </>
            )}
          </span>
          {isAdjusted && <span className="text-base font-bold">Known adjustment</span>}
        </button>
        {info && editing !== it.id && (
          <div className="flex justify-end border-t border-neutral-400 px-2">
            <button
              type="button"
              className="inline-flex min-h-11 items-center gap-1 px-2 text-sm font-semibold text-blue-900 underline decoration-1 underline-offset-2 hover:bg-yellow-100"
              onClick={() => setEditing(it.id)}
            >
              Correct<span className="sr-only"> {it.label}</span>
            </button>
          </div>
        )}
        {info && editing === it.id && (
          <CorrectionForm
            fields={info.fields}
            current={{
              amount: it.amount === null ? "" : String(it.amount),
              date: it.date ?? "",
              invoice: it.invoice,
              store: /^\d+/.exec(it.invoice)?.[0] ?? "",
            }}
            onCancel={() => setEditing(null)}
            onSubmit={(f, v, why) => {
              setEditing(null);
              onCorrect({ ...info, store: pairing.store }, f, v, why);
            }}
          />
        )}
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
      </div>
    );
  }

  // Dashed box for the side that has no record. Plain text, not focusable, so it is never a keyboard trap.
  // Beverage and cash rows are not a missing match: a neutral box says only that they are checked inside the worksheet.
  const placeholder = (row: PairRow) =>
    row.status === "checked-inside-worksheet" ? (
      <div className="flex min-h-11 min-w-0 flex-1 flex-col justify-center border-2 border-black bg-neutral-100 p-3 text-black">
        <span className="text-base font-bold">{row.placeholderReason ?? "Checked inside the worksheet"}</span>
      </div>
    ) : (
      <div className="flex min-h-11 min-w-0 flex-1 flex-col justify-center gap-1 border-2 border-dashed border-black bg-white p-3 text-black">
        <span className="text-base font-bold">No matching record</span>
        {row.placeholderReason && <span className="text-base">{row.placeholderReason}</span>}
      </div>
    );

  const isCorrected = (r: PairRow) => [r.left, r.right].some((c) => c && correctionsForItem(c, corrections, data).some((x) => x.field !== "adjustment"));

  const rowName = (r: PairRow) => `${(r.left ?? r.right)?.label ?? "Line"}: worksheet line and its counterpart`;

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

      {/* Column headings sit above the rows on desktop; on mobile each row is a stacked card. */}
      <div className="sr-only md:not-sr-only md:mt-3 md:grid md:grid-cols-2 md:gap-2">
        <h3 className="text-xl font-extrabold">Store {pairing.store} worksheet</h3>
        <h3 className="text-xl font-extrabold">Everything else for this store</h3>
      </div>

      {shown.length === 0 && <p className="mt-3 text-base">Nothing to show.</p>}
      {ROW_GROUPS.map((g) => {
        const items = shown.filter((r) => r.group === g);
        if (items.length === 0) return null;
        return (
          <section key={g} className="mt-3" aria-labelledby={`tp-${safeId(g)}`}>
            <h4 id={`tp-${safeId(g)}`} className="mb-1 text-lg font-extrabold">
              {g} ({items.length})
            </h4>
            <ul className="flex flex-col gap-3">
              {items.map((r) => (
                <li key={r.id}>
                  <div
                    role="group"
                    aria-label={rowName(r)}
                    data-row-status={r.status}
                    data-corrected={isCorrected(r) ? "true" : "false"}
                    className={`grid grid-cols-1 gap-1 p-2 md:grid-cols-2 md:gap-2 ${isCorrected(r) ? CORRECTED_BAND : `border-2 border-l-[12px] border-black ${BAND[r.status]}`}`}
                  >
                    <div className="flex min-w-0 flex-col">{r.left ? renderCell(r.left) : placeholder(r)}</div>
                    <div className="flex min-w-0 flex-col">{r.right ? renderCell(r.right) : placeholder(r)}</div>
                    {r.flags.length > 0 && (
                      <ul className="flex flex-col gap-1 border-2 border-black bg-amber-300 p-2 text-base font-bold text-black md:col-span-2">
                        {r.flags.map((f) => (
                          <li key={f}>
                            <span aria-hidden="true">≠ </span>
                            {f}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
