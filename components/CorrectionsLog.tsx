"use client";

import { FIELD_LABEL, formatValue } from "@/lib/corrections";
import type { Correction } from "@/lib/types";
import { btnPlain } from "./ui";

const targetLabel = (c: Correction) =>
  c.target.type === "worksheet-line" ? `Store ${c.target.store} worksheet line` : `SCC invoice ${c.target.invoice}`;

/** The corrections log: what changed, when, why and which other stores it affected, with Undo on each entry. */
export function CorrectionsLog({ corrections, title, skipped = [], onUndo }: { corrections: Correction[]; title: string; skipped?: string[]; onUndo: (id: string) => void }) {
  return (
    <details className="mt-3 border-2 border-black bg-white p-3 text-black">
      <summary className="min-h-11 cursor-pointer text-lg font-extrabold leading-[2.75rem]">
        {title} ({corrections.length})
      </summary>
      {corrections.length === 0 ? (
        <p className="mt-2 text-base">No corrections yet.</p>
      ) : (
        <ul className="mt-2 flex flex-col gap-2">
          {corrections.map((c) => (
            <li key={c.id} className="border-2 border-black p-2 text-base">
              <p className="font-bold">
                {targetLabel(c)}: {FIELD_LABEL[c.field]}
                {c.field !== "adjustment" && (
                  <>
                    {" "}
                    <s>{formatValue(c.field, c.original)}</s> → {formatValue(c.field, c.value)}
                  </>
                )}
              </p>
              {skipped.includes(c.id) && (
                <p className="font-bold">Not applied: the source value changed since this correction was made. Undo it or correct the line again.</p>
              )}
              <p>Reason: {c.reason}</p>
              <p className="text-sm">
                {c.at ? new Date(c.at).toLocaleString() : "Time unknown"} ·{" "}
                {c.affectedStores.length > 0 ? `Also changed store ${c.affectedStores.join(", ")}` : "No other store changed"}
              </p>
              <button type="button" className={`${btnPlain} mt-1`} onClick={() => onUndo(c.id)}>
                Undo
                <span className="sr-only">
                  {" "}
                  {FIELD_LABEL[c.field]} correction on {targetLabel(c)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
