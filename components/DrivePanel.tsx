"use client";

import { useEffect, useId, useState } from "react";
import type { SccBundle } from "@/lib/scc/bundle";
import { isDriveId } from "@/lib/sources/drive";
import { formatPulledAtCt, pullNotesTitle, staleness } from "@/lib/sources/stale";
import { loadFolderOverride, saveFolderOverride } from "@/lib/storage";
import { btn, btnPlain, fmtPeriod, inputCls, panel } from "./ui";

export type SccSource = "manual" | "drive";

export interface DrivePanelProps {
  /** False when this site has no Google client ID: nothing Google loads and sign-in is explained, not offered. */
  configured: boolean;
  signedIn: boolean;
  busy: boolean;
  bundle: SccBundle | null;
  /** Plain-English error from the last sign-in or refresh, "" when none. */
  error: string;
  active: SccSource;
  hasManualScc: boolean;
  /** Injectable clock (ms since epoch) for the staleness warning. */
  now: number;
  /** Whether the folder ID default is set in the build. */
  hasDefaultFolder: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  onRefresh: () => void;
  onSource: (s: SccSource) => void;
}

function FolderSettings({ hasDefault }: { hasDefault: boolean }) {
  const id = useId();
  const [value, setValue] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    let live = true;
    loadFolderOverride()
      .then((v) => {
        if (!live) return;
        setSaved(v);
        setValue(v ?? "");
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  const save = async () => {
    const v = value.trim();
    if (!v) return setMsg("Enter a folder ID, or use Reset to default.");
    if (!isDriveId(v)) return setMsg("A folder ID uses only letters, digits, - and _ (at least 10 characters).");
    try {
      await saveFolderOverride(v);
      setSaved(v);
      setMsg("Folder ID saved. Press Refresh to load from it.");
    } catch {
      setMsg("The folder ID could not be saved in this browser.");
    }
  };
  const reset = async () => {
    try {
      await saveFolderOverride(null);
      setSaved(null);
      setValue("");
      setMsg(hasDefault ? "Reset. The site default folder is used." : "Reset. No folder is set.");
    } catch {
      setMsg("The folder ID could not be reset.");
    }
  };
  return (
    <details className="mt-3 border-2 border-black p-3">
      <summary className="min-h-11 cursor-pointer text-base font-bold">Settings: Drive folder</summary>
      <label htmlFor={id} className="mt-2 block text-base font-bold">
        Drive folder ID
      </label>
      <input id={id} className={`${inputCls} mt-1`} value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" spellCheck={false} />
      <p className="mt-1 text-sm">{saved ? "Using your saved folder." : hasDefault ? "Using the site default folder." : "No default folder is set on this site."}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className={btn} onClick={save}>
          Save folder
        </button>
        <button type="button" className={btnPlain} onClick={reset}>
          Reset to default
        </button>
      </div>
      <p role="status" className="mt-2 text-base font-semibold">
        {msg}
      </p>
    </details>
  );
}

export function DrivePanel(p: DrivePanelProps) {
  const stale = p.bundle ? staleness(p.bundle.pulledAt, p.now) : null;
  const driveActive = p.active === "drive" && p.bundle !== null;
  return (
    <section className={panel} aria-labelledby="drive-h">
      <h2 id="drive-h" className="text-xl font-extrabold">
        Google Drive SCC source
      </h2>
      {!p.configured ? (
        <p className="mt-1 text-base">Google sign-in isn&apos;t set up on this site. Use manual upload of SCC files below.</p>
      ) : (
        <>
          <p className="mt-1 text-base">Reads one JSON file (the newest scc-*.json) from your Drive folder. Nothing else leaves the browser.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {p.signedIn ? (
              <>
                <button type="button" className={btnPlain} onClick={p.onSignOut}>
                  Sign out
                </button>
                <button type="button" className={btn} onClick={p.onRefresh} disabled={p.busy}>
                  Refresh
                </button>
              </>
            ) : (
              <button type="button" className={btn} onClick={p.onSignIn} disabled={p.busy}>
                Sign in with Google
              </button>
            )}
          </div>
          <p role="status" className="mt-2 text-base font-semibold">
            {p.busy ? "Loading from Google Drive…" : ""}
          </p>
          {p.error && (
            <div role="alert" className="mt-2 border-2 border-red-800 bg-red-50 p-3 text-base font-bold text-red-800">
              <p>{p.error}</p>
              <button type="button" className={`${btnPlain} mt-2`} onClick={p.signedIn ? p.onRefresh : p.onSignIn} disabled={p.busy}>
                Retry
              </button>
            </div>
          )}
          {p.bundle && (
            <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-base">
              <dt className="font-bold">Source</dt>
              <dd>Google Drive bundle</dd>
              <dt className="font-bold">Pulled at</dt>
              <dd>{formatPulledAtCt(p.bundle.pulledAt)}</dd>
              <dt className="font-bold">Period</dt>
              <dd>{fmtPeriod(p.bundle.periodStart, p.bundle.periodEnd)}</dd>
              <dt className="font-bold">Counts</dt>
              <dd>
                {p.bundle.orders.length} orders, {p.bundle.invoices.length} invoices, {p.bundle.creditList.length} credit requests
              </dd>
              <dt className="font-bold">Stores</dt>
              <dd>{p.bundle.stores.join(", ") || "none"}</dd>
            </dl>
          )}
          {p.bundle && pullNotesTitle(p.bundle.warnings) && (
            <details className="mt-3 border-2 border-black p-3">
              <summary className="min-h-11 cursor-pointer font-bold">{pullNotesTitle(p.bundle.warnings)}</summary>
              <ul className="mt-2 list-disc pl-6 text-base">
                {p.bundle.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </details>
          )}
          {p.bundle && stale?.stale && (
            <p role="status" className="mt-3 border-2 border-black bg-yellow-200 p-3 text-base font-bold">
              This data was pulled {stale.hours} hours ago (more than 36). Results still run, but the SCC data may be out of date. Press Refresh to look for a newer file.
            </p>
          )}
          <FolderSettings hasDefault={p.hasDefaultFolder} />
        </>
      )}
      <div className="mt-3 border-t-2 border-black pt-3">
        <p className="text-base font-bold" role="status">
          Active SCC source: {driveActive ? "Google Drive bundle" : "Manual files"}
        </p>
        {p.bundle && p.hasManualScc && (
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className={btnPlain} aria-pressed={driveActive} onClick={() => p.onSource("drive")}>
              Use Drive bundle
            </button>
            <button type="button" className={btnPlain} aria-pressed={!driveActive} onClick={() => p.onSource("manual")}>
              Use manual files
            </button>
          </div>
        )}
        <p className="mt-1 text-sm">Only one source is used at a time. They are never mixed.</p>
      </div>
    </section>
  );
}
