"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { linkCreditItems, runChecks } from "@/lib/checks";
import { affectedStores, applyCorrections, readOriginal, skippedCorrections, undoCorrection, type TargetInfo } from "@/lib/corrections";
import { MAX_IMPORT_BYTES, flagsToCsv, parseSessionJson, sessionToJson } from "@/lib/export";
import {
  buildGroups,
  creditFileKey,
  dataFromEntries,
  indexCreditLinks,
  emptyProgress,
  entriesFromData,
  overall,
  setStoreDone,
  updateReview,
  type FileEntry,
  type ReviewPatch,
} from "@/lib/review";
import { ManualUploadSourceProvider } from "@/lib/sources/manual";
import { createDriveProvider, createSourceProvider, defaultFolderId, driveConfigured } from "@/lib/sources/config";
import { DriveError } from "@/lib/sources/drive";
import { sessionDataFromBundle } from "@/lib/scc/to-session";
import { deleteAllLocalData, deleteSession, listSessions, loadSession, saveSession, type SessionSummary } from "@/lib/storage";
import { SESSION_VERSION, type Correction, type CorrectionField, type CorrectionValue, type ReviewProgress, type Session } from "@/lib/types";
import { CorrectionsLog } from "./CorrectionsLog";
import { Dashboard, SummaryStrip } from "./Dashboard";
import { DrivePanel, type SccSource } from "./DrivePanel";
import { PrintView } from "./PrintView";
import { SessionsPanel } from "./SessionsPanel";
import { StoreDetail, type Tab as StoreTab } from "./StoreDetail";
import { UploadPanels, type CreditLinkProps } from "./UploadPanels";

const AUTOSAVE_ID = "autosave";
const MAX_FILE_BYTES = 25 * 1024 * 1024;

function download(name: string, mime: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/** Anything read back from storage goes through the same validation as an imported file. */
function sanitize(s: Session | null): Session | null {
  if (!s) return null;
  const r = parseSessionJson(JSON.stringify(s));
  return r.ok ? { ...r.session, id: s.id } : null;
}

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));

export function ReconApp() {
  const [provider] = useState(() => {
    const p = createSourceProvider();
    if (!(p instanceof ManualUploadSourceProvider)) throw new Error("The manual upload provider is required.");
    return p;
  });
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [progress, setProgress] = useState<ReviewProgress>(emptyProgress);
  const [selected, setSelected] = useState<string | null>(null);
  const [tab, setTab] = useState<StoreTab>("side");
  const [hydrated, setHydrated] = useState(false);
  // Count of upload batches still being read, so "Reading files…" stays up until all of them finish.
  const [pending, setPending] = useState(0);
  const busy = pending > 0;
  const [notice, setNotice] = useState("");
  const [sessions, setSessions] = useState<SessionSummary[]>([]);

  const [links, setLinks] = useState<Record<string, string>>({});
  // Corrections (AC-11): overrides on top of the parsed data, saved with the session. Source files are never changed.
  const [corrections, setCorrections] = useState<Correction[]>([]);

  // Google Drive SCC source (null when this site has no client ID: nothing Google loads).
  const [drive] = useState(() => createDriveProvider());
  const [source, setSource] = useState<SccSource>("manual");
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveError, setDriveError] = useState("");
  const [rev, setRev] = useState(0); // bumps when the provider's token or bundle changes
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => (drive ? drive.onChange(() => setRev((n) => n + 1)) : undefined), [drive]);
  const bundle = drive?.bundle ?? null;
  const signedIn = drive?.isSignedIn() ?? false;
  void rev;
  void now;

  const manualData = useMemo(() => dataFromEntries(entries), [entries]);
  const driveActive = source === "drive" && bundle !== null;
  // One source at a time: worksheets are always manual; SCC data is either the Drive bundle or the manual files.
  const rawData = useMemo(
    () => (driveActive && bundle ? sessionDataFromBundle(bundle, manualData.worksheets) : manualData),
    [driveActive, bundle, manualData],
  );
  // Everything downstream (checks, pairing, counts, every store's view) runs on the corrected data, so a correction
  // re-matches everywhere at once (AC-12).
  const data = useMemo(() => applyCorrections(rawData, corrections), [rawData, corrections]);
  // Corrections whose original value no longer matches the source (stale): not applied, shown in the log as such.
  const skipped = useMemo(() => skippedCorrections(rawData, corrections), [rawData, corrections]);
  const hasManualScc = useMemo(() => entries.some((e) => e.origin !== "worksheets" && e.parsed.kind !== "worksheet"), [entries]);

  const driveLoad = async (signIn: boolean) => {
    if (!drive || drive.isRefreshing) return;
    setDriveBusy(true);
    setDriveError("");
    try {
      if (signIn || !drive.isSignedIn()) await drive.signIn();
      await drive.refresh();
      setSource("drive");
    } catch (e) {
      setDriveError(e instanceof DriveError || (e instanceof Error && e.message) ? (e as Error).message : "Google Drive could not be reached. Try again.");
    } finally {
      setDriveBusy(false);
      setRev((n) => n + 1);
    }
  };
  const driveSignOut = async () => {
    if (!drive) return;
    setDriveBusy(true);
    try {
      await drive.signOut();
    } catch {
      // The token and bundle are cleared even when revoking fails.
    }
    setDriveError("");
    setSource("manual");
    setDriveBusy(false);
  };
  // Credit items files in the same order as data.creditItems, so a file's index lines up with creditLinks.
  const creditFiles = useMemo(() => entries.filter((e) => e.parsed.kind === "credit-items"), [entries]);
  // Manual links are stored by credit items file key (its credit invoice numbers), so they survive reload and import.
  const creditLinks = useMemo(() => indexCreditLinks(data.creditItems, links), [data.creditItems, links]);
  const activeLinks = useMemo(() => {
    const keys = new Set(data.creditItems.map(creditFileKey));
    return Object.fromEntries(Object.entries(links).filter(([k]) => keys.has(k)));
  }, [data.creditItems, links]);
  const creditProps: CreditLinkProps = useMemo(() => {
    const auto = linkCreditItems(data.creditList, data.creditItems);
    const keyOf = (e: FileEntry) => (e.parsed.kind === "credit-items" ? creditFileKey(e.parsed.data) : "");
    return {
      creditList: data.creditList,
      autoLinked: new Set(creditFiles.filter((_, i) => auto[i] !== null).map((e) => e.id)),
      links: Object.fromEntries(creditFiles.filter((e) => links[keyOf(e)]).map((e) => [e.id, links[keyOf(e)]])),
      onLink: (id, crNo) => {
        const entry = creditFiles.find((e) => e.id === id);
        if (!entry) return;
        const key = keyOf(entry);
        setLinks((cur) => (crNo ? { ...cur, [key]: crNo } : Object.fromEntries(Object.entries(cur).filter(([k]) => k !== key))));
      },
    };
  }, [data, creditFiles, links]);
  const checked = useMemo(() => {
    try {
      return { results: runChecks(data, { creditLinks }), error: "" };
    } catch {
      return { results: [], error: "The checks could not run on this data. Remove the last file you added and try again." };
    }
  }, [data, creditLinks]);
  const groups = useMemo(() => buildGroups(data, checked.results, progress), [data, checked.results, progress]);
  const totals = useMemo(() => overall(groups, progress), [groups, progress]);
  const index = selected === null ? -1 : groups.findIndex((g) => g.id === selected);
  // Polite live region text: "Reading files…" while parsing, then the new flag count when the results change.
  const announce = busy
    ? "Reading files…"
    : totals.checks > 0
      ? `Files loaded. Checks updated: ${totals.flags} ${totals.flags === 1 ? "flag" : "flags"}`
      : "";

  const refreshSessions = useCallback(async () => {
    try {
      setSessions((await listSessions()).filter((s) => s.id !== AUTOSAVE_ID));
    } catch {
      setNotice("Saved sessions could not be listed in this browser.");
    }
  }, []);

  const clearProvider = useCallback(async () => {
    for (const f of await provider.listFiles()) provider.removeFile(f.id);
  }, [provider]);

  const apply = useCallback(
    async (s: Session) => {
      await clearProvider();
      setEntries(entriesFromData(s.data));
      setProgress(s.progress);
      setLinks(s.creditLinks ?? {});
      setCorrections(s.corrections ?? []);
      setSelected(null);
      // The session carries its own SCC data, so it must not be checked against a loaded Drive bundle.
      setSource("manual");
    },
    [clearProvider],
  );
  const SOURCE_NOTE = " Switched to manual files: the session's own SCC data is used, not the Drive bundle.";

  // Restore the autosaved work on load (covers reload and reopening the browser).
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const s = sanitize(await loadSession(AUTOSAVE_ID));
        if (s && live) {
          setEntries(entriesFromData(s.data));
          setProgress(s.progress);
          setLinks(s.creditLinks ?? {});
          setCorrections(s.corrections ?? []);
        }
      } catch {
        if (live) setNotice("Earlier work could not be restored from this browser.");
      }
      if (live) setHydrated(true);
      void refreshSessions();
    })();
    return () => {
      live = false;
    };
  }, [refreshSessions]);

  // Autosave on every change to the data or the review progress.
  useEffect(() => {
    if (!hydrated) return;
    const empty = rawData.worksheets.length === 0 && entries.length === 0 && Object.keys(progress.reviews).length === 0 && corrections.length === 0;
    const job = empty
      ? deleteSession(AUTOSAVE_ID)
      : saveSession({ version: SESSION_VERSION, id: AUTOSAVE_ID, name: "Autosave", savedAt: new Date().toISOString(), data: rawData, progress, creditLinks: activeLinks, corrections });
    job.catch(() => setNotice("Autosave failed. Export the session as JSON to keep your work."));
  }, [hydrated, rawData, entries.length, progress, activeLinks, corrections]);

  // [ and ] move between stores while a store is open.
  useEffect(() => {
    if (index < 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      if (e.key === "[" && index > 0) setSelected(groups[index - 1].id);
      if (e.key === "]" && index < groups.length - 1) setSelected(groups[index + 1].id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, groups]);

  const addEntries = (added: FileEntry[]) => setEntries((cur) => [...cur, ...added]);

  const onWorksheetFiles = async (files: File[]) => {
    if (!files.length) return;
    setPending((n) => n + 1);
    const added: FileEntry[] = [];
    try {
      const { parseFile } = await import("@/lib/parse/detect"); // pdfjs and exceljs load only now
      for (const f of files) {
        const id = `ws-${Date.now()}-${added.length}-${f.name}`;
        if (f.size > MAX_FILE_BYTES) {
          added.push({ id, name: f.name, size: f.size, origin: "worksheets", parsed: { kind: "error", message: "This file is too large (25 MB limit)." } });
          continue;
        }
        try {
          let parsed = await parseFile(await f.arrayBuffer());
          if (parsed.kind !== "worksheet" && parsed.kind !== "error" && parsed.kind !== "unknown") {
            parsed = { kind: "error", message: "This is an SCC file, not a worksheet. Drop it in the SCC data panel." };
          }
          added.push({ id, name: f.name, size: f.size, origin: "worksheets", parsed });
        } catch {
          added.push({ id, name: f.name, size: f.size, origin: "worksheets", parsed: { kind: "error", message: "This file could not be read." } });
        }
      }
    } catch {
      for (const [i, f] of files.entries()) {
        if (!added.some((a) => a.name === f.name)) {
          added.push({ id: `ws-err-${Date.now()}-${i}`, name: f.name, size: f.size, origin: "worksheets", parsed: { kind: "error", message: "This file could not be read." } });
        }
      }
    } finally {
      addEntries(added);
      setPending((n) => n - 1);
    }
  };

  const onSccFiles = async (files: File[]) => {
    if (!files.length) return;
    if (source === "drive") {
      setSource("manual");
      setNotice("Switched to your manual SCC files. The Drive bundle is not used while they are active.");
    }
    setPending((n) => n + 1);
    const tooBig = files.filter((f) => f.size > MAX_FILE_BYTES);
    const added: FileEntry[] = tooBig.map((f, i) => ({
      id: `big-${Date.now()}-${i}`,
      name: f.name,
      size: f.size,
      origin: "scc",
      parsed: { kind: "error", message: "This file is too large (25 MB limit)." },
    }));
    try {
      const { parseFile } = await import("@/lib/parse/detect");
      const descs = await provider.addFiles(files.filter((f) => f.size <= MAX_FILE_BYTES));
      for (const d of descs) {
        try {
          let parsed = await parseFile(await provider.getFile(d.id));
          if (parsed.kind === "worksheet") {
            provider.removeFile(d.id);
            parsed = { kind: "error", message: "This is a worksheet. Drop it in the Worksheets panel." };
          }
          added.push({ id: d.id, name: d.name, size: d.size, origin: "scc", parsed });
        } catch {
          added.push({ id: d.id, name: d.name, size: d.size, origin: "scc", parsed: { kind: "error", message: "This file could not be read." } });
        }
      }
    } catch {
      if (!added.length) {
        files.forEach((f, i) =>
          added.push({ id: `scc-err-${Date.now()}-${i}`, name: f.name, size: f.size, origin: "scc", parsed: { kind: "error", message: "This file could not be read." } }),
        );
      }
    } finally {
      addEntries(added);
      setPending((n) => n - 1);
    }
  };

  const onRemove = (id: string) => {
    provider.removeFile(id);
    setEntries((cur) => cur.filter((e) => e.id !== id));
  };

  const onReview = (key: string, patch: ReviewPatch) => setProgress((p) => updateReview(p, key, patch));
  const onCorrect = (info: TargetInfo, field: CorrectionField, value: CorrectionValue, reason: string) => {
    const original = readOriginal(data, info.target, field);
    if (original === undefined) return setNotice("That line is no longer there, so it could not be corrected.");
    const base: Correction = {
      id: crypto.randomUUID(),
      target: info.target,
      field,
      original: field === "adjustment" ? null : original,
      value: field === "adjustment" ? null : value,
      reason,
      at: new Date().toISOString(),
      affectedStores: [],
      resultKeys: field === "adjustment" ? info.resultKeys : [],
      ...(info.store ? { store: info.store } : {}),
    };
    const next = [...corrections, base];
    // Which stores changed besides the corrected line's own (its own store is the one the DM is looking at).
    const own = info.target.type === "worksheet-line" ? info.target.store : undefined;
    base.affectedStores = affectedStores(data, applyCorrections(rawData, next), { creditLinks }, own);
    setCorrections(next);
    if (field === "adjustment") base.resultKeys.forEach((k) => onReview(k, { resolved: true }));
    setNotice(
      base.affectedStores.length > 0 ? `Correction saved. It also changed store ${base.affectedStores.join(", ")}.` : "Correction saved.",
    );
  };
  const onUndo = (id: string) => {
    const c = corrections.find((x) => x.id === id);
    if (!c) return;
    setCorrections((cur) => undoCorrection(cur, id));
    c.resultKeys.forEach((k) => onReview(k, { resolved: false }));
    setNotice("Correction undone. Everything was re-matched.");
  };
  const onDone = (id: string, done: boolean) => setProgress((p) => setStoreDone(p, id, done));

  const current = (name: string): Session => ({
    version: SESSION_VERSION,
    id: crypto.randomUUID(),
    name,
    savedAt: new Date().toISOString(),
    data: rawData,
    progress,
    creditLinks: activeLinks,
    corrections,
  });

  const onSave = async (name: string) => {
    try {
      await saveSession(current(name));
      setNotice(`Saved session "${name}".`);
      await refreshSessions();
    } catch {
      setNotice("The session could not be saved in this browser.");
    }
  };
  const onLoad = async (id: string) => {
    try {
      const s = sanitize(await loadSession(id));
      if (!s) return setNotice("That session could not be opened.");
      await apply(s);
      setNotice(`Loaded session "${s.name}".${driveActive ? SOURCE_NOTE : ""}`);
    } catch {
      setNotice("That session could not be opened.");
    }
  };
  const onDelete = async (id: string) => {
    try {
      await deleteSession(id);
      await refreshSessions();
      setNotice("Session deleted.");
    } catch {
      setNotice("That session could not be deleted.");
    }
  };
  const onImportJson = async (file: File) => {
    if (file.size > MAX_IMPORT_BYTES) return setNotice("That file is too large to import (10 MB limit).");
    const r = parseSessionJson(await file.text());
    if (!r.ok) return setNotice(r.message);
    await apply(r.session);
    setNotice(`Imported session "${r.session.name}".${driveActive ? SOURCE_NOTE : ""}`);
  };
  const onDeleteAll = async () => {
    if (!window.confirm("Delete all saved sessions and the autosave from this browser? This cannot be undone.")) return;
    try {
      await deleteAllLocalData();
      await clearProvider();
      setEntries([]);
      setProgress(emptyProgress());
      setLinks({});
      setCorrections([]);
      setSelected(null);
      setSessions([]);
      setNotice("All local data was deleted.");
    } catch {
      setNotice("Local data could not be deleted. Clear this site's data in your browser settings.");
    }
  };

  return (
    <>
      <div className="print:hidden">
        <header className="border-b-4 border-black bg-black text-white">
          <div className="mx-auto max-w-6xl px-4 py-4">
            <h1 className="text-2xl font-extrabold md:text-3xl">Food reconciliation</h1>
            <p className="text-base">Check store worksheets against SCC data. Worksheets never leave this browser. SCC data comes from your own Drive folder (read-only) or from files you upload.</p>
          </div>
        </header>
        <main className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-4 text-black">
          <p aria-live="polite" aria-atomic="true" className="sr-only">
            {announce}
          </p>
          <p role="status" className={notice ? "border-2 border-black bg-yellow-200 p-3 text-base font-bold" : "sr-only"}>
            {notice}
          </p>
          {checked.error && (
            <p role="alert" className="border-2 border-red-800 bg-red-50 p-3 text-base font-bold text-red-800">
              {checked.error}
            </p>
          )}
          {index >= 0 ? (
            <StoreDetail
              key={groups[index].id}
              data={data}
              allResults={checked.results}
              groups={groups}
              index={index}
              progress={progress}
              tab={tab}
              onTab={setTab}
              onReview={onReview}
              corrections={corrections}
              skipped={skipped}
              onCorrect={onCorrect}
              onUndo={onUndo}
              onDone={onDone}
              onSelect={(i) => setSelected(groups[i]?.id ?? null)}
              onBack={() => setSelected(null)}
              onExportCsv={() => download(`flags-${groups[index].store}.csv`, "text/csv;charset=utf-8", flagsToCsv(checked.results, progress, groups[index].id))}
            />
          ) : (
            <>
              <DrivePanel
                configured={driveConfigured()}
                signedIn={signedIn}
                busy={driveBusy}
                bundle={bundle}
                error={driveError}
                active={source}
                hasManualScc={hasManualScc}
                now={now}
                hasDefaultFolder={defaultFolderId() !== null}
                onSignIn={() => void driveLoad(true)}
                onSignOut={() => void driveSignOut()}
                onRefresh={() => void driveLoad(false)}
                onSource={setSource}
              />
              <UploadPanels entries={entries} busy={busy} onWorksheetFiles={onWorksheetFiles} onSccFiles={onSccFiles} onRemove={onRemove} credit={creditProps} />
              <SummaryStrip o={totals} />
              <CorrectionsLog title="Corrections log (whole session)" corrections={corrections} skipped={skipped} onUndo={onUndo} />
              <Dashboard groups={groups} progress={progress} onOpen={setSelected} />
              <SessionsPanel
                sessions={sessions}
                hasData={groups.length > 0}
                onSave={onSave}
                onLoad={onLoad}
                onDelete={onDelete}
                onExportCsv={() => download("flags.csv", "text/csv;charset=utf-8", flagsToCsv(checked.results, progress))}
                onExportJson={() => download("food-recon-session.json", "application/json", sessionToJson(current("Exported session")))}
                onImportJson={onImportJson}
                onPrint={() => window.print()}
                onDeleteAll={onDeleteAll}
              />
            </>
          )}
        </main>
      </div>
      <PrintView groups={groups} progress={progress} />
    </>
  );
}
