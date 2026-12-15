import type { Session } from "../types";

export interface SessionSummary {
  id: string;
  name: string;
  savedAt: string;
}

/** Async so a network backend can drop in later. */
export interface SessionStorage {
  saveSession(session: Session): Promise<void>;
  loadSession(id: string): Promise<Session | null>;
  listSessions(): Promise<SessionSummary[]>;
  deleteSession(id: string): Promise<void>;
  deleteAll(): Promise<void>;
  /** User override of the Drive folder ID (a plain Drive ID), or null to use the default. */
  loadFolderOverride(): Promise<string | null>;
  /** Save the override; null resets to the default. */
  saveFolderOverride(folderId: string | null): Promise<void>;
}
