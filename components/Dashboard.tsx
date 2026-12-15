"use client";

import { groupStatus, type Overall, type StoreGroup } from "@/lib/review";
import type { ReviewProgress } from "@/lib/types";
import { GroupStatusBadge, fmtPeriod, plural } from "./ui";

function Tile({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className={`border-2 border-black p-3 ${tone ?? "bg-white text-black"}`}>
      <dt className="text-sm font-bold uppercase tracking-wide">{label}</dt>
      <dd className="text-3xl font-extrabold">{value}</dd>
    </div>
  );
}

export function SummaryStrip({ o }: { o: Overall }) {
  return (
    <section aria-labelledby="summary-h">
      <h2 id="summary-h" className="sr-only">
        Overall summary
      </h2>
      <dl className="grid grid-cols-2 gap-2 md:grid-cols-6">
        <Tile label="Stores" value={String(o.stores)} />
        <Tile label="Flags" value={String(o.flags)} tone="bg-red-700 text-white" />
        <Tile label="Needs review" value={String(o.needsReview)} tone="bg-amber-300 text-black" />
        <Tile label="Matched" value={String(o.matched)} tone="bg-green-800 text-white" />
        <Tile label="Handled" value={`${o.handled} / ${o.actionable}`} />
        <Tile label="Stores done" value={`${o.done} / ${o.stores}`} />
      </dl>
    </section>
  );
}

export function Dashboard({
  groups,
  progress,
  onOpen,
}: {
  groups: StoreGroup[];
  progress: ReviewProgress;
  onOpen: (id: string) => void;
}) {
  if (groups.length === 0) {
    return (
      <section className="border-2 border-black bg-white p-4 text-black" aria-labelledby="stores-h">
        <h2 id="stores-h" className="text-xl font-extrabold">
          Stores
        </h2>
        <p className="mt-1 text-base">No stores yet. Add at least one worksheet above to see results.</p>
      </section>
    );
  }
  return (
    <section aria-labelledby="stores-h">
      <h2 id="stores-h" className="mb-2 text-xl font-extrabold">
        Stores
      </h2>
      <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {groups.map((g) => {
          const st = groupStatus(g, progress);
          const pct = g.actionable === 0 ? 100 : Math.round((g.handled / g.actionable) * 100);
          return (
            <li key={g.id}>
              <button
                type="button"
                onClick={() => onOpen(g.id)}
                className="block w-full border-2 border-black bg-white p-4 text-left text-black hover:bg-yellow-100"
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="text-2xl font-extrabold">Store {g.store}</span>
                  <GroupStatusBadge status={st} />
                </span>
                <span className="mt-1 block text-base">{fmtPeriod(g.periodStart, g.periodEnd)}</span>
                <span className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-base font-bold">
                  <span>{plural(g.flags, "flag")}</span>
                  <span>{g.needsReview} to review</span>
                  <span>{g.matched} matched</span>
                </span>
                <span className="mt-2 block text-sm">
                  {g.handled} of {g.actionable} handled
                </span>
                <span className="mt-1 block h-3 border-2 border-black bg-white" aria-hidden="true">
                  <span className="block h-full bg-black" style={{ width: `${pct}%` }} />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
