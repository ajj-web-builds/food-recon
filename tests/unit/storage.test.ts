import "fake-indexeddb/auto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { createIndexedDbStorage, createLocalStorageStorage, type SessionStorage } from "@/lib/storage";
import { SESSION_VERSION, type Session } from "@/lib/types";

const session = (id: string, name = "Jan 2026"): Session => ({
  version: SESSION_VERSION, id, name, savedAt: `2026-01-19T00:00:0${id.length}Z`,
  data: { worksheets: [], orders: [], invoices: [], creditList: [], creditItems: [] },
  progress: { reviews: { k: { reviewed: true, note: "ok" } }, storeDone: { "1001": true } },
});

function memoryLocalStorage() {
  const m = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
      key: (i: number) => [...m.keys()][i] ?? null,
      get length() { return m.size; },
    },
  });
  // Object.keys(localStorage) needs enumerable own props; wrap with a proxy.
  const store = (globalThis as unknown as { localStorage: object }).localStorage;
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: new Proxy(store, { ownKeys: () => [...m.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) }),
  });
}

describe.each([
  ["IndexedDB", () => createIndexedDbStorage()],
  ["localStorage", () => { memoryLocalStorage(); return createLocalStorageStorage(); }],
])("AC-17: storage via %s", (_n, make) => {
  let s: SessionStorage;
  beforeEach(async () => {
    s = make();
    await s.deleteAll();
  });

  it("saves, lists, loads, deletes", async () => {
    await s.saveSession(session("a"));
    await s.saveSession(session("bb", "Second"));
    expect((await s.listSessions()).map((x) => x.id)).toEqual(["bb", "a"]);
    expect(await s.loadSession("a")).toEqual(session("a"));
    expect(await s.loadSession("missing")).toBeNull();
    await s.deleteSession("a");
    expect((await s.listSessions()).map((x) => x.id)).toEqual(["bb"]);
  });

  it("I6-AC-9: folder override saves, loads, resets and is cleared by delete-all", async () => {
    expect(await s.loadFolderOverride()).toBeNull();
    await s.saveFolderOverride("1AbC_dEf-123");
    expect(await s.loadFolderOverride()).toBe("1AbC_dEf-123");
    await s.saveFolderOverride(null);
    expect(await s.loadFolderOverride()).toBeNull();
    await s.saveFolderOverride("folderTwo");
    await s.deleteAll();
    expect(await s.loadFolderOverride()).toBeNull();
  });

  it("deletes all local data", async () => {
    await s.saveSession(session("a"));
    await s.deleteAll();
    expect(await s.listSessions()).toEqual([]);
  });
});

describe("AC-17: storage boundary", () => {
  it("no file outside lib/storage touches IndexedDB or localStorage", () => {
    const root = path.resolve(__dirname, "../..");
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir)) {
        if (["node_modules", ".next", ".git", "generated", "storage"].includes(e) && !(e === "storage" && !dir.endsWith("lib"))) continue;
        const p = path.join(dir, e);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(e) && !p.includes("tests/unit/storage.test.ts") && !p.endsWith("next-env.d.ts")) {
          if (/\b(indexedDB|localStorage|sessionStorage)\b/.test(readFileSync(p, "utf8"))) hits.push(path.relative(root, p));
        }
      }
    };
    for (const d of ["app", "lib", "components", "tests/unit"]) {
      try { walk(path.join(root, d)); } catch { /* dir may not exist */ }
    }
    expect(hits).toEqual([]);
  });
});
