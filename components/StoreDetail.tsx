"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { CheckResult, CheckStatus, CheckType } from "@/lib/checks";
import { money } from "@/lib/checks/util";
import {
  CHECK_TYPES,
  NOTE_MAX,
  defaultFilters,
  filterResults,
  groupByType,
  groupStatus,
  type Filters,
  type ReviewPatch,
  type StoreGroup,
} from "@/lib/review";
import type { ReviewProgress, WorksheetSummary } from "@/lib/types";
import { GroupStatusBadge, StatusBadge, btnPlain, fmtDate, fmtPeriod, inputCls, plural } from "./ui";

const SUMMARY_LABELS: [keyof WorksheetSummary, string][] = [
  ["beginningFoodInventory", "Beginning food inventory"],
  ["totalFoodBought", "Total food bought"],
  ["totalFoodSold", "Total food sold"],
  ["endingFoodInventory", "Ending food inventory"],
  ["totalFoodUsed", "Total food used"],
  ["totalFoodAndColaUsed", "Total food and cola used"],
  ["beginningColaInventory", "Beginning cola inventory"],
  ["totalColaBought", "Total cola bought"],
  ["totalColaSold", "Total cola sold"],
  ["endingColaInventory", "Ending cola inventory"],
  ["totalColaUsed", "Total cola used"],
];

function ResultRow({
  r,
  progress,
  open,
  onToggle,
  onReview,
}: {
  r: CheckResult;
  progress: ReviewProgress;
  open: boolean;
  onToggle: () => void;
  onReview: (key: string, patch: ReviewPatch) => void;
}) {
  const rv = progress.reviews[r.key];
  const panelId = `row-${r.key.replace(/[^a-zA-Z0-9]/g, "_")}`;
  const actionable = r.status !== "Matched";
  return (
    <li className="border-2 border-black bg-white text-black">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={onToggle}
        className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 p-3 text-left hover:bg-yellow-100"
      >
        <StatusBadge status={r.status} />
        <span className="font-mono text-sm font-bold">{r.code}</span>
        <span className="text-base font-semibold">{r.invoice || "no invoice"}</span>
        <span className="text-base">{fmtDate(r.date)}</span>
        <span className="ml-auto text-base">
          {money(r.worksheetAmount)} vs {money(r.sourceAmount)}
          {r.difference !== null && r.difference !== 0 ? <strong> (diff {money(r.difference)})</strong> : null}
        </span>
        <span aria-hidden="true" className="font-bold">
          {open ? "▲" : "▼"}
        </span>
        <span className="sr-only">{open ? "Collapse details" : "Expand details"}</span>
      </button>
      {actionable && (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 border-t-2 border-black bg-neutral-100 px-3 py-1">
          <label className="flex min-h-11 min-w-11 cursor-pointer items-center gap-2 pr-2 text-base font-bold">
            <input
              type="checkbox"
              className="h-6 w-6 shrink-0"
              checked={!!rv?.reviewed}
              onChange={(e) => onReview(r.key, { reviewed: e.target.checked })}
            />
            Reviewed
          </label>
          <label className="flex min-h-11 min-w-11 cursor-pointer items-center gap-2 pr-2 text-base font-bold">
            <input
              type="checkbox"
              className="h-6 w-6 shrink-0"
              checked={!!rv?.resolved}
              onChange={(e) => onReview(r.key, { resolved: e.target.checked })}
            />
            Resolved
          </label>
          {rv?.note ? <span className="text-sm">Note saved</span> : null}
        </div>
      )}
      {open && (
        <div id={panelId} className="border-t-2 border-black p-3">
          <p className="text-base font-semibold">{r.reason}</p>
          <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1 text-base sm:grid-cols-2">
            <div className="flex gap-2">
              <dt className="font-bold">Source:</dt>
              <dd>{r.source}</dd>
            </div>
            <div className="flex gap-2">
              <dt className="font-bold">Check:</dt>
              <dd>{r.checkType}</dd>
            </div>
            <div className="flex gap-2">
              <dt className="font-bold">Worksheet amount:</dt>
              <dd>{money(r.worksheetAmount)}</dd>
            </div>
            <div className="flex gap-2">
              <dt className="font-bold">Source amount:</dt>
              <dd>{money(r.sourceAmount)}</dd>
            </div>
            <div className="flex gap-2">
              <dt className="font-bold">Difference:</dt>
              <dd>{money(r.difference)}</dd>
            </div>
            {r.suggestion ? (
              <div className="flex gap-2">
                <dt className="font-bold">Suggested match:</dt>
                <dd>{r.suggestion}</dd>
              </div>
            ) : null}
          </dl>
          {r.details.length > 0 && (
            <ul className="mt-2 list-disc pl-6 text-base">
              {r.details.map((d, i) => (
                <li key={i}>{d}</li>
              ))}
            </ul>
          )}
          {actionable && (
            <div className="mt-3">
              <label htmlFor={`${panelId}-note`} className="block text-base font-bold">
                Note (optional)
              </label>
              <textarea
                id={`${panelId}-note`}
                className={`${inputCls} mt-1`}
                rows={3}
                maxLength={NOTE_MAX}
                value={rv?.note ?? ""}
                onChange={(e) => onReview(r.key, { note: e.target.value })}
              />
            </div>
          )}
        </div>
      )}
    </li>
  );
}

interface Props {
  groups: StoreGroup[];
  index: number;
  progress: ReviewProgress;
  onReview: (key: string, patch: ReviewPatch) => void;
  onDone: (id: string, done: boolean) => void;
  onSelect: (index: number) => void;
  onBack: () => void;
  onExportCsv: () => void;
}

export function StoreDetail({ groups, index, progress, onReview, onDone, onSelect, onBack, onExportCsv }: Props) {
  const group = groups[index];
  const [filters, setFilters] = useState<Filters>(defaultFilters);
  const [openKeys, setOpenKeys] = useState<Set<string>>(() => new Set());
  const heading = useRef<HTMLHeadingElement>(null);

  // Move focus to the store heading when the store changes, so keyboard and screen reader users land in the right place.
  useEffect(() => {
    heading.current?.focus();
  }, [group.id]);

  const shown = useMemo(() => filterResults(group.results, filters, progress), [group.results, filters, progress]);
  const sections = useMemo(() => groupByType(shown), [shown]);
  const status = groupStatus(group, progress);
  const prev = groups[index - 1];
  const next = groups[index + 1];
  const set = (p: Partial<Filters>) => setFilters((f) => ({ ...f, ...p }));
  const toggle = (key: string) =>
    setOpenKeys((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });

  return (
    <div className="pb-28 md:pb-0">
      <button type="button" className={btnPlain} onClick={onBack}>
        <span aria-hidden="true">←</span> All stores
      </button>

      <div className="mt-3 border-2 border-black bg-white p-3 text-black">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 ref={heading} tabIndex={-1} className="text-2xl font-extrabold md:text-3xl">
            Store {group.store}
          </h2>
          <GroupStatusBadge status={status} />
        </div>
        <p className="text-base">{fmtPeriod(group.periodStart, group.periodEnd)}</p>
        <p className="mt-1 text-base font-bold">
          {plural(group.flags, "flag")}, {group.needsReview} to review, {group.matched} matched, {group.handled} of {group.actionable}{" "}
          handled
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
          <label className="flex min-h-11 min-w-11 cursor-pointer items-center gap-2 pr-2 text-base font-bold">
            <input
              type="checkbox"
              className="h-6 w-6 shrink-0"
              checked={!!progress.storeDone[group.id]}
              onChange={(e) => onDone(group.id, e.target.checked)}
            />
            Done with this store
          </label>
          <button type="button" className={btnPlain} onClick={onExportCsv}>
            Export this store (CSV)
          </button>
        </div>
      </div>

      <div className="mt-3 border-2 border-black bg-white p-3 text-black">
        <label htmlFor="store-switch" className="block text-base font-bold">
          Switch store
        </label>
        <select
          id="store-switch"
          className={`${inputCls} mt-1`}
          value={group.id}
          onChange={(e) => onSelect(groups.findIndex((g) => g.id === e.target.value))}
        >
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {`${g.store}${groups.filter((o) => o.store === g.store).length > 1 ? ` (${fmtDate(g.periodStart)})` : ""} · ${groupStatus(g, progress)} · ${plural(g.flags, "flag")}`}
            </option>
          ))}
        </select>
        <p className="mt-1 text-sm">Shortcuts: [ for the previous store, ] for the next store.</p>
      </div>

      <details className="mt-3 border-2 border-black bg-white p-3 text-black">
        <summary className="min-h-11 cursor-pointer text-lg font-extrabold leading-[2.75rem]">Worksheet summary</summary>
        <dl className="mt-2 grid grid-cols-1 gap-x-8 gap-y-1 text-base sm:grid-cols-2 xl:grid-cols-3">
          {SUMMARY_LABELS.map(([k, label]) => (
            <div key={k} className="flex justify-between gap-2 border-b border-neutral-400 py-1">
              <dt className="font-bold">{label}</dt>
              <dd>{money(group.worksheet.summary[k] ?? null)}</dd>
            </div>
          ))}
        </dl>
      </details>

      <form className="mt-3 grid items-end gap-2 border-2 border-black bg-white p-3 text-black md:grid-cols-6" onSubmit={(e) => e.preventDefault()} role="search">
        <div className="md:col-span-2">
          <label htmlFor="q" className="block text-base font-bold">
            Search results
          </label>
          <input
            id="q"
            type="search"
            className={`${inputCls} mt-1`}
            placeholder="Invoice, code or text"
            value={filters.query}
            onChange={(e) => set({ query: e.target.value })}
          />
        </div>
        <div>
          <label htmlFor="f-status" className="block text-base font-bold">
            Status
          </label>
          <select
            id="f-status"
            className={`${inputCls} mt-1`}
            value={filters.status}
            onChange={(e) => set({ status: e.target.value as CheckStatus | "All" })}
          >
            <option value="All">All statuses</option>
            <option value="Flag">Flag</option>
            <option value="Needs review">Needs review</option>
            <option value="Matched">Matched</option>
          </select>
        </div>
        <div>
          <label htmlFor="f-type" className="block text-base font-bold">
            Check type
          </label>
          <select
            id="f-type"
            className={`${inputCls} mt-1`}
            value={filters.type}
            onChange={(e) => set({ type: e.target.value as CheckType | "All" })}
          >
            <option value="All">All check types</option>
            {CHECK_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>
        <label className="flex min-h-11 min-w-11 cursor-pointer items-center gap-2 text-base font-bold md:col-span-2">
          <input
            type="checkbox"
            className="h-6 w-6 shrink-0"
            checked={filters.hideHandled}
            onChange={(e) => set({ hideHandled: e.target.checked })}
          />
          Hide reviewed and resolved
        </label>
      </form>

      <p className="mt-3 text-base font-bold" role="status">
        Showing {shown.length} of {group.results.length} results
      </p>
      {sections.length === 0 && <p className="mt-2 text-base">No results match these filters.</p>}
      {sections.map((s) => (
        <section key={s.type} className="mt-4" aria-labelledby={`sec-${s.type.replace(/\s/g, "-")}`}>
          <h3 id={`sec-${s.type.replace(/\s/g, "-")}`} className="mb-2 text-xl font-extrabold">
            {s.type} ({s.results.length})
          </h3>
          <ul className="flex flex-col gap-2">
            {s.results.map((r) => (
              <ResultRow key={r.key} r={r} progress={progress} open={openKeys.has(r.key)} onToggle={() => toggle(r.key)} onReview={onReview} />
            ))}
          </ul>
        </section>
      ))}

      <nav
        aria-label="Store navigation"
        className="fixed inset-x-0 bottom-0 z-10 flex items-center justify-between gap-2 border-t-4 border-black bg-white p-2 md:static md:mt-6 md:border-t-0 md:p-0 print:hidden"
      >
        <button type="button" className={btnPlain} disabled={!prev} onClick={() => onSelect(index - 1)}>
          <span aria-hidden="true">←</span> Prev{prev ? ` ${prev.store}` : ""}
        </button>
        <span className="text-sm font-bold text-black">
          {index + 1} of {groups.length}
        </span>
        <button type="button" className={btnPlain} disabled={!next} onClick={() => onSelect(index + 1)}>
          Next{next ? ` ${next.store}` : ""} <span aria-hidden="true">→</span>
        </button>
      </nav>
    </div>
  );
}
