"use client";

import { useId, useState } from "react";
import { kindLabel, type FileEntry } from "@/lib/review";
import type { CreditRequestRow } from "@/lib/types";
import { panel } from "./ui";

interface DropZoneProps {
  title: string;
  help: string;
  accept: string;
  entries: FileEntry[];
  busy: boolean;
  onFiles: (files: File[]) => void;
  onRemove: (id: string) => void;
  credit?: CreditLinkProps;
}

function DropZone({ title, help, accept, entries, busy, onFiles, onRemove, credit }: DropZoneProps) {
  const id = useId();
  const [over, setOver] = useState(false);
  return (
    <section className={panel} aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} className="text-xl font-extrabold">
        {title}
      </h2>
      <p className="mt-1 text-base">{help}</p>
      <div
        className={`mt-3 border-2 border-dashed border-black p-4 text-center ${over ? "bg-yellow-200" : "bg-neutral-100"} focus-within:outline-4 focus-within:outline-offset-2 focus-within:outline-blue-700`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          onFiles(Array.from(e.dataTransfer.files));
        }}
      >
        <label htmlFor={`${id}-in`} className="block cursor-pointer text-base font-bold">
          Drop files here or choose files
        </label>
        <input
          id={`${id}-in`}
          type="file"
          multiple
          accept={accept}
          className="mt-2 w-full text-base"
          onChange={(e) => {
            onFiles(Array.from(e.target.files ?? []));
            e.target.value = "";
          }}
        />
      </div>
      <p className="mt-2 text-sm" role="status">
        {busy ? "Reading files…" : " "}
      </p>
      {entries.length > 0 && (
        <ul className="mt-2 flex flex-col gap-2" aria-label={`${title} files`}>
          {entries.map((e) => (
            <FileChip key={e.id} entry={e} onRemove={onRemove} credit={credit} />
          ))}
        </ul>
      )}
    </section>
  );
}

export interface CreditLinkProps {
  creditList: CreditRequestRow[];
  /** Entry ids of credit items files that the automatic match could link to exactly one list row. */
  autoLinked: Set<string>;
  /** Manual choices: entry id -> CR No. */
  links: Record<string, string>;
  onLink: (entryId: string, crNo: string) => void;
}

function CreditLinkSelect({ entry, c }: { entry: FileEntry; c: CreditLinkProps }) {
  const id = useId();
  const manual = c.links[entry.id] ?? "";
  // Only offered when auto-link is ambiguous or empty (or the user already chose manually, so they can change it).
  if (entry.parsed.kind !== "credit-items" || (c.autoLinked.has(entry.id) && !manual)) return null;
  return (
    <div className="mt-2">
      <label htmlFor={id} className="block text-sm font-bold">
        Link to credit request
      </label>
      <select
        id={id}
        className="mt-1 min-h-11 w-full border-2 border-black bg-white px-2 text-base"
        value={manual}
        onChange={(e) => c.onLink(entry.id, e.target.value)}
      >
        <option value="">Automatic (no match yet)</option>
        {c.creditList.map((r) => (
          <option key={r.crNo} value={r.crNo}>
            {r.crNo} · store {r.store} · {r.status}
          </option>
        ))}
      </select>
      {c.creditList.length === 0 && <p className="mt-1 text-sm">Upload the credit list to choose a request.</p>}
    </div>
  );
}

function FileChip({ entry, onRemove, credit }: { entry: FileEntry; onRemove: (id: string) => void; credit?: CreditLinkProps }) {
  const p = entry.parsed;
  const bad = p.kind === "error" || p.kind === "unknown";
  const warnings = "warnings" in p ? p.warnings : [];
  return (
    <li className={`border-2 border-black p-2 ${bad ? "bg-red-50" : "bg-white"}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <span
            className={`inline-block border-2 border-black px-2 text-sm font-bold ${bad ? "bg-red-700 text-white" : "bg-yellow-300 text-black"}`}
          >
            <span aria-hidden="true">{bad ? "✕ " : "✓ "}</span>
            {kindLabel(p.kind)}
          </span>
          <span className="ml-2 break-all text-base font-semibold">{entry.name}</span>
        </div>
        <button
          type="button"
          className="min-h-11 min-w-11 border-2 border-black bg-white px-2 font-bold text-black hover:bg-neutral-100"
          aria-label={`Remove ${entry.name}`}
          onClick={() => onRemove(entry.id)}
        >
          <span aria-hidden="true">✕</span>
        </button>
      </div>
      {credit && <CreditLinkSelect entry={entry} c={credit} />}
      {bad && (
        <p className="mt-1 text-base font-semibold text-red-800" role="alert">
          Warning: {"message" in p ? p.message : "This file could not be read."}
        </p>
      )}
      {warnings.length > 0 && (
        <ul className="mt-1 list-disc pl-6 text-sm">
          {warnings.map((w, i) => (
            <li key={i}>{w}</li>
          ))}
        </ul>
      )}
    </li>
  );
}

interface Props {
  entries: FileEntry[];
  busy: boolean;
  onWorksheetFiles: (files: File[]) => void;
  onSccFiles: (files: File[]) => void;
  onRemove: (id: string) => void;
  credit?: CreditLinkProps;
}

export function UploadPanels({ entries, busy, onWorksheetFiles, onSccFiles, onRemove, credit }: Props) {
  // Restored chips (from a saved session) are listed by what they are, not where they were dropped.
  const isWs = (e: FileEntry) => e.origin === "worksheets" || (e.origin === "restored" && e.parsed.kind === "worksheet");
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <DropZone
        title="Worksheets"
        help="Store worksheets (.xlsx). The type is detected from the file contents."
        accept=".xlsx"
        entries={entries.filter(isWs)}
        busy={busy}
        onFiles={onWorksheetFiles}
        onRemove={onRemove}
      />
      <DropZone
        title="SCC data"
        help="My Orders, invoice PDFs, credit list and credit items (.xlsx, .pdf)."
        accept=".xlsx,.pdf"
        entries={entries.filter((e) => !isWs(e))}
        credit={credit}
        busy={busy}
        onFiles={onSccFiles}
        onRemove={onRemove}
      />
    </div>
  );
}
