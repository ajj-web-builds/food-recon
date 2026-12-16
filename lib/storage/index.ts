// The ONLY module allowed to touch IndexedDB / localStorage (enforced by tests/unit/storage-boundary.test.ts).
import type { Session } from "../types";
import type { SessionStorage, SessionSummary } from "./types";

export type { SessionStorage, SessionSummary } from "./types";

const DB_NAME = "food-recon";
const STORE = "sessions";
const SETTINGS = "settings";
const FOLDER_KEY = "sccFolderOverride";
const LS_PREFIX = "food-recon:session:";
const LS_FOLDER = "food-recon:setting:sccFolderOverride";

function summary(s: Session): SessionSummary {
  return { id: s.id, name: s.name, savedAt: s.savedAt };
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export function createIndexedDbStorage(): SessionStorage {
  let dbPromise: Promise<IDBDatabase> | null = null;
  const db = () =>
    (dbPromise ??= new Promise((resolve, reject) => {
      const open = indexedDB.open(DB_NAME, 2);
      open.onupgradeneeded = () => {
        const names = open.result.objectStoreNames;
        if (!names.contains(STORE)) open.result.createObjectStore(STORE, { keyPath: "id" });
        if (!names.contains(SETTINGS)) open.result.createObjectStore(SETTINGS, { keyPath: "key" });
      };
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    }));
  const tx = async (mode: IDBTransactionMode) => (await db()).transaction(STORE, mode);
  return {
    async saveSession(session) {
      const t = await tx("readwrite");
      t.objectStore(STORE).put(session);
      await done(t);
    },
    async loadSession(id) {
      const t = await tx("readonly");
      return ((await req(t.objectStore(STORE).get(id))) as Session | undefined) ?? null;
    },
    async listSessions() {
      const t = await tx("readonly");
      const all = (await req(t.objectStore(STORE).getAll())) as Session[];
      return all.map(summary).sort((a, b) => b.savedAt.localeCompare(a.savedAt));
    },
    async deleteSession(id) {
      const t = await tx("readwrite");
      t.objectStore(STORE).delete(id);
      await done(t);
    },
    async deleteAll() {
      const t = (await db()).transaction([STORE, SETTINGS], "readwrite");
      t.objectStore(STORE).clear();
      t.objectStore(SETTINGS).clear();
      await done(t);
    },
    async loadFolderOverride() {
      const t = (await db()).transaction(SETTINGS, "readonly");
      const row = (await req(t.objectStore(SETTINGS).get(FOLDER_KEY))) as { key: string; value: string } | undefined;
      return typeof row?.value === "string" && row.value ? row.value : null;
    },
    async saveFolderOverride(folderId) {
      const t = (await db()).transaction(SETTINGS, "readwrite");
      if (folderId) t.objectStore(SETTINGS).put({ key: FOLDER_KEY, value: folderId });
      else t.objectStore(SETTINGS).delete(FOLDER_KEY);
      await done(t);
    },
  };
}

export function createLocalStorageStorage(): SessionStorage {
  const keys = () => Object.keys(localStorage).filter((k) => k.startsWith(LS_PREFIX));
  return {
    async saveSession(session) {
      localStorage.setItem(LS_PREFIX + session.id, JSON.stringify(session));
    },
    async loadSession(id) {
      const raw = localStorage.getItem(LS_PREFIX + id);
      return raw ? (JSON.parse(raw) as Session) : null;
    },
    async listSessions() {
      return keys()
        .map((k) => summary(JSON.parse(localStorage.getItem(k) ?? "null") as Session))
        .filter((s) => s.id)
        .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
    },
    async deleteSession(id) {
      localStorage.removeItem(LS_PREFIX + id);
    },
    async deleteAll() {
      for (const k of keys()) localStorage.removeItem(k);
      localStorage.removeItem(LS_FOLDER);
    },
    async loadFolderOverride() {
      return localStorage.getItem(LS_FOLDER) || null;
    },
    async saveFolderOverride(folderId) {
      if (folderId) localStorage.setItem(LS_FOLDER, folderId);
      else localStorage.removeItem(LS_FOLDER);
    },
  };
}

/** IndexedDB by default, localStorage when IndexedDB is unavailable. */
export function createDefaultStorage(): SessionStorage {
  if (typeof indexedDB !== "undefined") return createIndexedDbStorage();
  return createLocalStorageStorage();
}

let instance: SessionStorage | null = null;
const current = () => (instance ??= createDefaultStorage());

/** Replace the backend (tests, or a future online implementation). */
export function setStorage(s: SessionStorage | null): void {
  instance = s;
}

export const saveSession = (s: Session) => current().saveSession(s);
export const loadSession = (id: string) => current().loadSession(id);
export const listSessions = () => current().listSessions();
export const deleteSession = (id: string) => current().deleteSession(id);
export const deleteAllLocalData = () => current().deleteAll();
export const loadFolderOverride = () => current().loadFolderOverride();
export const saveFolderOverride = (folderId: string | null) => current().saveFolderOverride(folderId);
