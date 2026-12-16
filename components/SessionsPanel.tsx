"use client";

import { useId, useState } from "react";
import type { SessionSummary } from "@/lib/storage";
import { btn, btnDanger, btnPlain, fmtDate, inputCls, panel } from "./ui";

interface Props {
  sessions: SessionSummary[];
  hasData: boolean;
  onSave: (name: string) => void;
  onLoad: (id: string) => void;
  onDelete: (id: string) => void;
  onExportCsv: () => void;
  onExportJson: () => void;
  onImportJson: (file: File) => void;
  onPrint: () => void;
  onDeleteAll: () => void;
}

export function SessionsPanel(p: Props) {
  const id = useId();
  const [name, setName] = useState("");
  return (
    <section className={panel} aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} className="text-xl font-extrabold">
        Sessions and export
      </h2>
      <p className="mt-1 text-base">
        Your work is autosaved in this browser only. Nothing is uploaded. Saved sessions hold parsed results, not the original files.
      </p>
      <p className="mt-1 text-base font-bold">
        Warning: an exported JSON session file contains your real store data. Keep it somewhere private.
      </p>

      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Export">
        <button type="button" className={btn} disabled={!p.hasData} onClick={p.onExportCsv}>
          Export all stores (CSV)
        </button>
        <button type="button" className={btnPlain} disabled={!p.hasData} onClick={p.onPrint}>
          Print view
        </button>
        <button type="button" className={btnPlain} disabled={!p.hasData} onClick={p.onExportJson}>
          Export session (JSON)
        </button>
        <label className={`${btnPlain} cursor-pointer focus-within:outline-4 focus-within:outline-blue-700`}>
          Import session (JSON)
          <input
            type="file"
            accept="application/json,.json"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) p.onImportJson(f);
              e.target.value = "";
            }}
          />
        </label>
      </div>

      <form
        className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          p.onSave(name.trim() || "Saved session");
          setName("");
        }}
      >
        <div className="flex-1">
          <label htmlFor={`${id}-name`} className="block text-base font-bold">
            Session name
          </label>
          <input
            id={`${id}-name`}
            className={`${inputCls} mt-1`}
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="For example: Week of Jan 4"
          />
        </div>
        <button type="submit" className={btn} disabled={!p.hasData}>
          Save session
        </button>
      </form>

      <h3 className="mt-4 text-lg font-extrabold">Saved sessions</h3>
      {p.sessions.length === 0 ? (
        <p className="text-base">No saved sessions yet.</p>
      ) : (
        <ul className="mt-2 flex flex-col gap-2">
          {p.sessions.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 border-2 border-black p-2">
              <span className="text-base">
                <strong>{s.name}</strong> <span className="text-sm">saved {fmtDate(s.savedAt.slice(0, 10))}</span>
              </span>
              <span className="flex gap-2">
                <button type="button" className={btnPlain} onClick={() => p.onLoad(s.id)} aria-label={`Load session ${s.name}`}>
                  Load
                </button>
                <button type="button" className={btnDanger} onClick={() => p.onDelete(s.id)} aria-label={`Delete session ${s.name}`}>
                  Delete
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-4 border-t-2 border-black pt-3">
        <button type="button" className={btnDanger} onClick={p.onDeleteAll}>
          Delete all local data
        </button>
      </div>
    </section>
  );
}
