import { money } from "@/lib/checks/util";
import type { StoreGroup } from "@/lib/review";
import type { ReviewProgress } from "@/lib/types";
import { fmtDate, fmtPeriod } from "./ui";

/** Shown only when printing: every flag, per store, with review state and notes. */
export function PrintView({ groups, progress }: { groups: StoreGroup[]; progress: ReviewProgress }) {
  return (
    <div className="hidden print:block">
      <h2 className="text-2xl font-bold">Food reconciliation: flags</h2>
      {groups.map((g) => {
        const flags = g.results.filter((r) => r.status === "Flag");
        return (
          <section key={g.id} className="mt-4 break-inside-avoid">
            <h3 className="text-lg font-bold">
              Store {g.store}: {fmtPeriod(g.periodStart, g.periodEnd)}
              {progress.storeDone[g.id] ? " (done)" : ""}
            </h3>
            {flags.length === 0 ? (
              <p>No flags.</p>
            ) : (
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className="text-left">
                    <th className="border border-black p-1">Code</th>
                    <th className="border border-black p-1">Invoice</th>
                    <th className="border border-black p-1">Date</th>
                    <th className="border border-black p-1">Worksheet</th>
                    <th className="border border-black p-1">Source</th>
                    <th className="border border-black p-1">Diff</th>
                    <th className="border border-black p-1">Handled</th>
                    <th className="border border-black p-1">Note</th>
                  </tr>
                </thead>
                <tbody>
                  {flags.map((r) => {
                    const rv = progress.reviews[r.key];
                    return (
                      <tr key={r.key}>
                        <td className="border border-black p-1">{r.code}</td>
                        <td className="border border-black p-1">{r.invoice}</td>
                        <td className="border border-black p-1">{fmtDate(r.date)}</td>
                        <td className="border border-black p-1">{money(r.worksheetAmount)}</td>
                        <td className="border border-black p-1">{money(r.sourceAmount)}</td>
                        <td className="border border-black p-1">{money(r.difference)}</td>
                        <td className="border border-black p-1">
                          {rv?.resolved ? "Resolved" : rv?.reviewed ? "Reviewed" : "No"}
                        </td>
                        <td className="border border-black p-1">{rv?.note ?? ""}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </section>
        );
      })}
    </div>
  );
}
