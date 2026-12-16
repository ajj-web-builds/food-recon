import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { runChecks } from "@/lib/checks";
import { parseFile } from "@/lib/parse/detect";
import { buildSccBundle, validateSccBundle, type SccBundle } from "@/lib/scc/bundle";
import { groupCreditItems, sccDataFromBundle, sessionDataFromBundle } from "@/lib/scc/to-session";
import { MAX_BUNDLE_BYTES, DriveSourceProvider, isDriveId, resolveFolderId, type DriveErrorCode } from "@/lib/sources/drive";
import { createGis, type GoogleGlobal } from "@/lib/sources/gis";
import { saveSession, setStorage, type SessionStorage } from "@/lib/storage";
import type { SessionData } from "@/lib/types";

// Synthetic only: folder and file IDs are made up.
const FOLDER = "folder-synthetic-1001";
const TOKEN = "synthetic-access-token";

const BUNDLE: SccBundle = buildSccBundle({
  manifest: { pulledAt: "2026-01-19T12:02:00Z", periodStart: "2026-01-05", periodEnd: "2026-01-19" },
  orders: [{ orderDate: "2026-01-06", store: "1001", orderStatus: "Complete", invoice: "MN0000101", salesOrder: "SO1", stockShortage: "", scc: "SCC1" }],
  invoices: [{ invoiceNo: "MN0000101", invoiceDate: "2026-01-06", store: "1001", foodSubtotal: 100, nonFoodSubtotal: 5, totalTaxes: 0, totalDue: 105 }],
  creditList: [],
  creditItems: [],
});
const BUNDLE_BYTES = new TextEncoder().encode(JSON.stringify(BUNDLE));

interface Call { url: string; init?: RequestInit }
type Reply = { status?: number; json?: unknown; bytes?: Uint8Array; headers?: Record<string, string> } | "offline";

function fakeFetch(replies: (url: string) => Reply) {
  const calls: Call[] = [];
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const r = replies(url);
    if (r === "offline") throw new TypeError("Failed to fetch");
    const status = r.status ?? 200;
    const body = r.bytes ?? new TextEncoder().encode(JSON.stringify(r.json ?? {}));
    return new Response(status === 204 ? null : body.slice().buffer, { status, headers: r.headers });
  }) as typeof fetch;
  return { impl, calls };
}

function fakeGis(opts: { expiresInSec?: number } = {}) {
  const revoke = vi.fn((_t: string, done?: () => void) => done?.());
  const g: GoogleGlobal = {
    accounts: {
      oauth2: {
        initTokenClient: (cfg) => ({ requestAccessToken: () => cfg.callback({ access_token: TOKEN, expires_in: opts.expiresInSec ?? 3600 }) }),
        revoke,
      },
    },
  };
  return { gis: createGis({ clientId: "client.example", getGoogle: () => g }), revoke };
}

const file = (id: string, name: string, modifiedTime: string, extra: Record<string, unknown> = {}) => ({
  id, name, mimeType: "application/json", modifiedTime, ...extra,
});

function setup(replies: (url: string) => Reply, o: { folder?: string | null; expiresInSec?: number; now?: () => number } = {}) {
  const f = fakeFetch(replies);
  const g = fakeGis({ expiresInSec: o.expiresInSec });
  const p = new DriveSourceProvider({
    gis: g.gis,
    getFolderId: async () => (o.folder === undefined ? FOLDER : o.folder),
    fetchImpl: f.impl,
    now: o.now,
  });
  return { p, ...f, revoke: g.revoke };
}

const okReplies = (listed = [file("file-newest-0001", "scc-2026-01-19.json", "2026-01-19T12:05:00Z")]) => (url: string): Reply =>
  url.includes("alt=media") ? { bytes: BUNDLE_BYTES } : { json: { files: listed } };

async function code(p: Promise<unknown>): Promise<DriveErrorCode | "no error"> {
  try {
    await p;
    return "no error";
  } catch (e) {
    return (e as { code?: DriveErrorCode }).code ?? ("other" as DriveErrorCode);
  }
}

describe("I6-AC-9: folder ID", () => {
  it("accepts plain Drive IDs only", () => {
    expect(isDriveId("1AbC_dEf-1234567")).toBe(true);
    for (const bad of ["", "short", "has space 123456", "a'b' or '1'='1xx", "../etc/passwd1", "https://drive.google.com/x", 42, null]) {
      expect(isDriveId(bad)).toBe(false);
    }
  });
  it("override wins over the default; invalid override is rejected; reset falls back to the default", () => {
    expect(resolveFolderId("overrideFolder01", "defaultFolder001")).toBe("overrideFolder01");
    expect(resolveFolderId(null, "defaultFolder001")).toBe("defaultFolder001");
    expect(resolveFolderId("bad id!", "defaultFolder001")).toBeNull();
    expect(resolveFolderId(null, undefined)).toBeNull();
    expect(resolveFolderId("", "not a valid id")).toBeNull();
  });
});

describe("I6-AC-10 / AC-22: Drive provider loading", () => {
  it("lists newest first and loads the newest scc-*.json, ignoring other names", async () => {
    const listed = [
      file("file-other-00001", "notes.json", "2026-01-20T00:00:00Z"),
      file("file-older-00001", "scc-2026-01-18.json", "2026-01-18T12:00:00Z"),
      file("file-newest-0001", "scc-2026-01-19.json", "2026-01-19T12:05:00Z"),
    ];
    const s = setup(okReplies(listed));
    await s.p.signIn();
    await s.p.refresh();
    const list = new URL(s.calls[0].url);
    expect(list.pathname).toBe("/drive/v3/files");
    expect(list.searchParams.get("orderBy")).toBe("modifiedTime desc");
    expect(list.searchParams.get("q")).toBe(`'${FOLDER}' in parents and name contains 'scc' and trashed = false`);
    expect(list.searchParams.get("supportsAllDrives")).toBe("true");
    expect(list.searchParams.get("includeItemsFromAllDrives")).toBe("true");
    expect(s.calls[1].url).toBe("https://www.googleapis.com/drive/v3/files/file-newest-0001?alt=media&supportsAllDrives=true");
    expect(s.p.bundle).toEqual(BUNDLE);
    const files = await s.p.listFiles();
    expect(files.map((f) => f.name)).toEqual(["scc-2026-01-19.json"]);
    expect(await s.p.getFile(files[0].id)).toEqual(BUNDLE_BYTES);
  });

  it("picks the newest by modifiedTime even if the list comes back unordered", async () => {
    const listed = [
      file("file-older-00001", "scc-2026-01-18.json", "2026-01-18T12:00:00Z"),
      file("file-newest-0001", "scc-2026-01-19.json", "2026-01-19T12:05:00Z"),
    ];
    const s = setup(okReplies(listed));
    await s.p.signIn();
    await s.p.refresh();
    expect(s.calls[1].url).toContain("file-newest-0001");
  });

  it("notifies listeners when a bundle loads", async () => {
    const s = setup(okReplies());
    const l = vi.fn();
    s.p.onChange(l);
    await s.p.signIn();
    const afterSignIn = l.mock.calls.length;
    await s.p.refresh();
    expect(l.mock.calls.length).toBeGreaterThan(afterSignIn);
  });

  it("D3: signing out while the download is pending leaves the bundle null", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const f = fakeFetch(() => ({ json: { files: [file("file-newest-0001", "scc-2026-01-19.json", "2026-01-19T12:05:00Z")] } }));
    const g = fakeGis();
    const slow = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("alt=media")) await gate;
      return f.impl(input, init);
    }) as typeof fetch;
    const media = (async (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).includes("alt=media") ? (await gate, new Response(BUNDLE_BYTES.slice().buffer)) : slow(input, init)) as typeof fetch;
    const p = new DriveSourceProvider({ gis: g.gis, getFolderId: async () => FOLDER, fetchImpl: media });
    await p.signIn();
    const pending = p.refresh();
    await new Promise((r) => setTimeout(r, 0));
    expect(p.isRefreshing).toBe(true);
    await p.signOut();
    release();
    await pending;
    expect(p.bundle).toBeNull();
    expect(await p.listFiles()).toEqual([]);
    expect(p.isRefreshing).toBe(false);
  });

  it("D4: follows nextPageToken past non-bundle files, and stops after 10 pages", async () => {
    const s = setup((url) => {
      if (url.includes("alt=media")) return { bytes: BUNDLE_BYTES };
      const tok = new URL(url).searchParams.get("pageToken");
      if (!tok) return { json: { files: [file("file-xlsx-00001", "scc-2026-01-20.xlsx", "2026-01-20T00:00:00Z")], nextPageToken: "p2" } };
      return { json: { files: [file("file-newest-0001", "scc-2026-01-19.json", "2026-01-19T12:05:00Z")] } };
    });
    await s.p.signIn();
    await s.p.refresh();
    expect(s.calls.length).toBe(3);
    expect(new URL(s.calls[1].url).searchParams.get("pageToken")).toBe("p2");
    expect(s.calls[2].url).toContain("file-newest-0001");

    const endless = setup(() => ({ json: { files: [file("file-xlsx-00001", "scc-x.xlsx", "2026-01-20T00:00:00Z")], nextPageToken: "more" } }));
    await endless.p.signIn();
    expect(await code(endless.p.refresh())).toBe("EMPTY_FOLDER");
    expect(endless.calls.length).toBe(10);
  });

  it("validation failure: plain reason, nothing loaded, previous data kept", async () => {
    let bad = false;
    const s = setup((url) => (url.includes("alt=media") ? { bytes: new TextEncoder().encode(JSON.stringify(bad ? { ...BUNDLE, version: 2 } : BUNDLE)) } : { json: { files: [file("file-newest-0001", "scc-2026-01-19.json", "2026-01-19T12:05:00Z")] } }));
    await s.p.signIn();
    await s.p.refresh();
    bad = true;
    const err = await s.p.refresh().catch((e: unknown) => e as { code: string; message: string });
    expect(err).toMatchObject({ code: "INVALID_BUNDLE" });
    expect((err as { message: string }).message).toMatch(/previous data was kept/);
    expect(s.p.bundle).toEqual(BUNDLE);
  });

  it("invalid JSON is an invalid bundle", async () => {
    const s = setup((url) => (url.includes("alt=media") ? { bytes: new TextEncoder().encode("{not json") } : { json: { files: [file("file-newest-0001", "scc-2026-01-19.json", "2026-01-19T12:05:00Z")] } }));
    await s.p.signIn();
    expect(await code(s.p.refresh())).toBe("INVALID_BUNDLE");
    expect(s.p.bundle).toBeNull();
  });

  it("size limit: refuses by listed size and by content-length, before reading", async () => {
    const big = setup(okReplies([file("file-newest-0001", "scc-2026-01-19.json", "2026-01-19T12:05:00Z", { size: String(MAX_BUNDLE_BYTES + 1) })]));
    await big.p.signIn();
    expect(await code(big.p.refresh())).toBe("TOO_LARGE");
    expect(big.calls).toHaveLength(1); // never downloaded

    const header = setup((url) => (url.includes("alt=media") ? { bytes: BUNDLE_BYTES, headers: { "content-length": String(MAX_BUNDLE_BYTES + 1) } } : { json: { files: [file("file-newest-0001", "scc-2026-01-19.json", "2026-01-19T12:05:00Z")] } }));
    await header.p.signIn();
    expect(await code(header.p.refresh())).toBe("TOO_LARGE");
  });

  it.each<[string, Reply, DriveErrorCode]>([
    ["empty folder", { json: { files: [] } }, "EMPTY_FOLDER"],
    ["only non-bundle files", { json: { files: [file("file-other-00001", "notes.json", "2026-01-20T00:00:00Z")] } }, "EMPTY_FOLDER"],
    ["401", { status: 401 }, "UNAUTHORIZED"],
    ["403", { status: 403 }, "FORBIDDEN"],
    ["404", { status: 404 }, "FOLDER_NOT_FOUND"],
    ["500", { status: 500 }, "HTTP_ERROR"],
    ["offline", "offline", "OFFLINE"],
  ])("error mapping: %s", async (_n, reply, expected) => {
    const s = setup(() => reply);
    await s.p.signIn();
    expect(await code(s.p.refresh())).toBe(expected);
  });

  it("each error has its own plain-English message", async () => {
    const messages = new Set<string>();
    for (const reply of [{ json: { files: [] } }, { status: 401 }, { status: 403 }, { status: 404 }, "offline"] as Reply[]) {
      const s = setup(() => reply);
      await s.p.signIn();
      const e = await s.p.refresh().catch((x: unknown) => x as Error);
      messages.add((e as Error).message);
    }
    expect(messages.size).toBe(5);
  });

  it("missing folder and not signed in are distinct errors and make no request", async () => {
    const none = setup(okReplies(), { folder: null });
    await none.p.signIn();
    expect(await code(none.p.refresh())).toBe("NO_FOLDER");
    const out = setup(okReplies());
    expect(await code(out.p.refresh())).toBe("NOT_SIGNED_IN");
    expect(none.calls).toHaveLength(0);
    expect(out.calls).toHaveLength(0);
  });

  it("a failed refresh keeps the previous bundle (offline after a good load)", async () => {
    let offline = false;
    const s = setup((url) => (offline ? "offline" : okReplies()(url)));
    await s.p.signIn();
    await s.p.refresh();
    offline = true;
    expect(await code(s.p.refresh())).toBe("OFFLINE");
    expect(s.p.bundle).toEqual(BUNDLE);
  });
});

describe("I6-AC-17: token handling", () => {
  it("tracks expiry: an expired token gives a sign-in-again error and no request", async () => {
    let t = 1_000_000;
    const s = setup(okReplies(), { expiresInSec: 3600, now: () => t });
    await s.p.signIn();
    expect(s.p.isSignedIn()).toBe(true);
    t += 3600 * 1000;
    expect(s.p.isSignedIn()).toBe(false);
    expect(s.p.expired).toBe(true);
    expect(await code(s.p.refresh())).toBe("TOKEN_EXPIRED");
    expect(s.calls).toHaveLength(0);
  });

  it("a 401 clears the token", async () => {
    const s = setup(() => ({ status: 401 }));
    await s.p.signIn();
    await code(s.p.refresh());
    expect(s.p.isSignedIn()).toBe(false);
  });

  it("sign out revokes the token, clears it and drops the loaded bundle", async () => {
    const s = setup(okReplies());
    await s.p.signIn();
    await s.p.refresh();
    await s.p.signOut();
    expect(s.revoke).toHaveBeenCalledWith(TOKEN, expect.any(Function));
    expect(s.p.isSignedIn()).toBe(false);
    expect(s.p.bundle).toBeNull();
    expect(await s.p.listFiles()).toEqual([]);
    expect(await code(s.p.refresh())).toBe("NOT_SIGNED_IN");
  });

  it("never persists the token: storage sees no token text", async () => {
    const seen: string[] = [];
    const rec: SessionStorage = {
      saveSession: async (s) => void seen.push(JSON.stringify(s)),
      loadSession: async () => null,
      listSessions: async () => [],
      deleteSession: async () => {},
      deleteAll: async () => {},
      loadFolderOverride: async () => null,
      saveFolderOverride: async (id) => void seen.push(String(id)),
    };
    setStorage(rec);
    try {
      const s = setup(okReplies());
      await s.p.signIn();
      await s.p.refresh();
      // The bundle goes through the same session path the app autosaves with.
      await saveSession({ version: 1, id: "autosave", name: "Autosave", savedAt: "2026-01-19T12:10:00Z", data: sessionDataFromBundle(s.p.bundle as SccBundle, []), progress: { reviews: {}, storeDone: {} } });
      expect(seen.join("\n")).not.toContain(TOKEN);
    } finally {
      setStorage(null);
    }
  });
});

describe("I6-AC-18: read-only, one file, token only in the Authorization header", () => {
  it("only GETs to googleapis.com, bearer header only, no token in URLs, no body", async () => {
    const s = setup(okReplies());
    await s.p.signIn();
    await s.p.refresh();
    expect(s.calls).toHaveLength(2);
    for (const c of s.calls) {
      const u = new URL(c.url);
      expect(u.protocol).toBe("https:");
      expect(u.hostname).toBe("www.googleapis.com");
      expect(c.url).not.toContain(TOKEN);
      expect(c.init?.method).toBe("GET");
      expect(c.init?.body).toBeUndefined();
      expect(c.init?.headers).toEqual({ Authorization: `Bearer ${TOKEN}` });
      expect(c.init?.credentials).toBe("omit");
    }
  });
});

describe("I6-AC-11: a bundle gives the same check results as manual upload", () => {
  const dir = path.resolve(__dirname, "../fixtures/generated");
  async function manual(): Promise<SessionData> {
    const d: SessionData = { worksheets: [], orders: [], invoices: [], creditList: [], creditItems: [] };
    for (const f of readdirSync(dir).sort()) {
      const p = await parseFile(readFileSync(path.join(dir, f)));
      if (p.kind === "worksheet") d.worksheets.push(p.data);
      else if (p.kind === "orders") d.orders.push(...p.data);
      else if (p.kind === "invoice-pdf") d.invoices.push(p.data);
      else if (p.kind === "credit-list") d.creditList.push(...p.data);
      else if (p.kind === "credit-items") d.creditItems.push(p.data);
    }
    return d;
  }
  const byKey = <T extends { key: string }>(rs: T[]) => [...rs].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  it("serves the bundle through the fake Drive fetch and produces identical results", async () => {
    const m = await manual();
    const bundle = buildSccBundle({
      manifest: { pulledAt: "2026-01-19T12:02:00Z", periodStart: "2026-01-05", periodEnd: "2026-01-19" },
      orders: m.orders,
      invoices: m.invoices,
      creditList: m.creditList,
      creditItems: m.creditItems.flat(),
    });
    const bytes = new TextEncoder().encode(JSON.stringify(bundle));
    expect(validateSccBundle(JSON.parse(new TextDecoder().decode(bytes))).ok).toBe(true);

    const s = setup((url) => (url.includes("alt=media") ? { bytes } : { json: { files: [file("file-newest-0001", "scc-2026-01-19.json", "2026-01-19T12:05:00Z")] } }));
    await s.p.signIn();
    await s.p.refresh();
    const loaded = s.p.bundle as SccBundle;

    const fromDrive = sessionDataFromBundle(loaded, m.worksheets);
    expect(fromDrive.creditItems.map((g) => g.length).sort()).toEqual(m.creditItems.map((g) => g.length).sort());
    const a = byKey(runChecks(m));
    const b = byKey(runChecks(fromDrive));
    expect(a.length).toBeGreaterThan(0);
    expect(b).toEqual(a);
  });

  it("maps all four lists, grouping credit items by credit invoice, without sharing row objects", () => {
    const d = sccDataFromBundle({
      ...BUNDLE,
      creditItems: [
        { status: "Approved", approvedQty: 1, crQty: 1, approvedAmt: 80, creditInvoiceNo: "MN0000201", itemDescription: "x", item: "A", uom: "CS", creditType: "", estCrAmt: 80, totalQty: 1, estTax: null, unitPrice: 80, openQty: null },
        { status: "Approved", approvedQty: 1, crQty: 1, approvedAmt: 80, creditInvoiceNo: "MN0000202", itemDescription: "x", item: "B", uom: "CS", creditType: "", estCrAmt: 80, totalQty: 1, estTax: null, unitPrice: 80, openQty: null },
        { status: "Approved", approvedQty: 1, crQty: 1, approvedAmt: 80, creditInvoiceNo: "MN0000201", itemDescription: "x", item: "C", uom: "CS", creditType: "", estCrAmt: 80, totalQty: 1, estTax: null, unitPrice: 80, openQty: null },
      ],
    });
    expect(d.orders).toEqual(BUNDLE.orders);
    expect(d.invoices).toEqual(BUNDLE.invoices);
    expect(d.orders[0]).not.toBe(BUNDLE.orders[0]);
    expect(d.creditItems.map((g) => g.map((r) => r.item))).toEqual([["A", "C"], ["B"]]);
    expect(groupCreditItems([])).toEqual([]);
  });
});
