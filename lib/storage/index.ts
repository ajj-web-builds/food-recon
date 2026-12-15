// The ONLY module allowed to touch IndexedDB / localStorage (enforced by tests/unit/storage-boundary.test.ts).
import type { Session } from "../types";
import type { SessionStorage, SessionSummary } from "./types";

export type { SessionStorage, SessionSummary } from "./types";

const DB_NAME = "food-recon";
const STORE = "sessions";
const LS_PREFIX = "food-recon:session:";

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
      const open = indexedDB.open(DB_NAME, 1);
      open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: "id" });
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
      const t = await tx("readwrite");
      t.objectStore(STORE).clear();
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
