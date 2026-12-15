// Google Drive SCC source: signs in with Google Identity Services and reads ONE file, the newest scc-*.json bundle,
// from one folder. Read-only. The access token lives in memory only: it is never written anywhere.
import { validateSccBundle, type SccBundle } from "../scc/bundle";
import type { Gis } from "./gis";
import type { SourceFileDescriptor, SourceProvider } from "./types";

export const DRIVE_API = "https://www.googleapis.com/";
export const MAX_BUNDLE_BYTES = 25 * 1024 * 1024;
/** Treat a token as expired a little early so a request never starts with one about to lapse. */
const EXPIRY_SKEW_MS = 30_000;

/** A plain Drive ID: letters, digits, - and _. Anything else is never put in a request. */
export const isDriveId = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{10,200}$/.test(v);

/** Override wins, then the default; null when neither is a valid Drive ID. */
export function resolveFolderId(override: string | null | undefined, defaultId: string | undefined): string | null {
  const o = override?.trim();
  if (o) return isDriveId(o) ? o : null;
  const d = defaultId?.trim();
  return d && isDriveId(d) ? d : null;
}

export type DriveErrorCode =
  | "NOT_SIGNED_IN"
  | "TOKEN_EXPIRED"
  | "NO_FOLDER"
  | "FOLDER_NOT_FOUND"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "EMPTY_FOLDER"
  | "OFFLINE"
  | "TOO_LARGE"
  | "INVALID_BUNDLE"
  | "HTTP_ERROR";

export class DriveError extends Error {
  constructor(
    readonly code: DriveErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "DriveError";
  }
}

const MESSAGES = {
  NOT_SIGNED_IN: "Sign in with Google to load the SCC data.",
  TOKEN_EXPIRED: "Your Google sign-in has expired. Sign in again.",
  NO_FOLDER: "No Drive folder is set. Add the folder ID in Settings.",
  FOLDER_NOT_FOUND: "That Drive folder or file was not found. Check the folder ID in Settings.",
  UNAUTHORIZED: "Google rejected the sign-in. Sign in again.",
  FORBIDDEN: "Your Google account doesn't have access to that folder. Ask for access, then retry.",
  EMPTY_FOLDER: "The folder has no SCC bundle yet (a file named scc-YYYY-MM-DD.json).",
  OFFLINE: "You appear to be offline, or Google could not be reached. Check your connection and retry.",
  TOO_LARGE: "The newest SCC bundle is larger than 25 MB, so it was not loaded.",
  HTTP_ERROR: "Google Drive returned an unexpected error. Retry in a moment.",
} satisfies Record<Exclude<DriveErrorCode, "INVALID_BUNDLE">, string>;

const fail = (code: Exclude<DriveErrorCode, "INVALID_BUNDLE">) => new DriveError(code, MESSAGES[code]);

interface DriveFile {
  id: string;
  name: string;
  mimeType?: string;
  modifiedTime: string;
  size?: string;
}

const isBundleName = (f: DriveFile) =>
  /^scc-.*\.json$/i.test(f.name) && (f.mimeType === undefined || f.mimeType === "application/json" || f.mimeType === "text/plain" || f.mimeType === "application/octet-stream");

export interface DriveOptions {
  gis: Gis;
  /** Resolve the folder ID at load time (override from storage, else the default). */
  getFolderId: () => Promise<string | null>;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export class DriveSourceProvider implements SourceProvider {
  readonly name = "Google Drive";
  private readonly gis: Gis;
  private readonly getFolderId: DriveOptions["getFolderId"];
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private token: string | null = null;
  private expiresAt = 0;
  private current: { bundle: SccBundle; desc: SourceFileDescriptor; bytes: Uint8Array } | null = null;
  private listeners = new Set<() => void>();

  constructor(opts: DriveOptions) {
    this.gis = opts.gis;
    this.getFolderId = opts.getFolderId;
    this.fetchImpl = opts.fetchImpl ?? ((...a) => globalThis.fetch(...a));
    this.now = opts.now ?? Date.now;
  }

  get configured(): boolean {
    return this.gis.configured;
  }

  /** True while a token exists and has not expired. */
  isSignedIn(): boolean {
    return this.token !== null && this.now() < this.expiresAt;
  }

  /** True when the user signed in earlier in this page but the token has now lapsed. */
  get expired(): boolean {
    return this.token !== null && this.now() >= this.expiresAt;
  }

  /** The last validated bundle, or null. A failed refresh never changes it. */
  get bundle(): SccBundle | null {
    return this.current?.bundle ?? null;
  }

  async signIn(): Promise<void> {
    const t = await this.gis.signIn();
    this.token = t.accessToken;
    this.expiresAt = this.now() + t.expiresInSec * 1000 - EXPIRY_SKEW_MS;
    this.emit();
  }

  /** Revoke with Google, then clear the token and the loaded bundle even if revoking fails. */
  async signOut(): Promise<void> {
    const t = this.token;
    this.token = null;
    this.expiresAt = 0;
    this.current = null;
    try {
      if (t) await this.gis.revoke(t);
    } finally {
      this.emit();
    }
  }

  async listFiles(): Promise<SourceFileDescriptor[]> {
    return this.current ? [this.current.desc] : [];
  }

  async getFile(id: string): Promise<Uint8Array> {
    if (!this.current || this.current.desc.id !== id) throw new Error(`Unknown file: ${id}`);
    return this.current.bytes;
  }

  /** Find, download and validate the newest bundle. Throws DriveError; on failure the previous bundle stays. */
  async refresh(): Promise<void> {
    const token = this.liveToken();
    const folder = await this.getFolderId();
    if (!folder) throw fail("NO_FOLDER");
    const file = await this.newestFile(token, folder);
    if (file.size !== undefined && Number(file.size) > MAX_BUNDLE_BYTES) throw fail("TOO_LARGE");
    const buf = await this.download(token, file.id);
    if (buf.byteLength > MAX_BUNDLE_BYTES) throw fail("TOO_LARGE");
    const bundle = this.parse(buf);
    this.current = {
      bundle,
      bytes: buf,
      desc: { id: file.id, name: file.name, typeHint: "unknown", modifiedAt: file.modifiedTime, size: buf.byteLength },
    };
    this.emit();
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit() {
    for (const l of this.listeners) l();
  }

  private liveToken(): string {
    if (!this.token) throw fail("NOT_SIGNED_IN");
    if (this.now() >= this.expiresAt) {
      this.token = null;
      this.expiresAt = 0;
      throw fail("TOKEN_EXPIRED");
    }
    return this.token;
  }

  /** The only network call site. GET only, only to googleapis.com, token only in the Authorization header. */
  private async get(url: string, token: string): Promise<Response> {
    if (!url.startsWith(DRIVE_API)) throw new Error("Blocked request outside Google APIs.");
    let res: Response;
    try {
      res = await this.fetchImpl(url, { method: "GET", headers: { Authorization: `Bearer ${token}` }, credentials: "omit" });
    } catch {
      throw fail("OFFLINE");
    }
    if (res.ok) return res;
    if (res.status === 401) {
      this.token = null;
      this.expiresAt = 0;
      throw fail("UNAUTHORIZED");
    }
    if (res.status === 403) throw fail("FORBIDDEN");
    if (res.status === 404) throw fail("FOLDER_NOT_FOUND");
    throw fail("HTTP_ERROR");
  }

  private async newestFile(token: string, folder: string): Promise<DriveFile> {
    // The folder ID was validated as a plain Drive ID, so it is safe inside the query.
    const q = `'${folder}' in parents and name contains 'scc-' and trashed = false`;
    const params = new URLSearchParams({
      q,
      orderBy: "modifiedTime desc",
      pageSize: "20",
      fields: "files(id,name,mimeType,modifiedTime,size)",
    });
    const res = await this.get(`${DRIVE_API}drive/v3/files?${params.toString()}`, token);
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      throw fail("HTTP_ERROR");
    }
    const list = (body as { files?: unknown })?.files;
    const files = (Array.isArray(list) ? list : []).filter(
      (f): f is DriveFile =>
        typeof f === "object" && f !== null && typeof (f as DriveFile).id === "string" && typeof (f as DriveFile).name === "string" && typeof (f as DriveFile).modifiedTime === "string",
    );
    const best = files.filter(isBundleName).sort((a, b) => (a.modifiedTime < b.modifiedTime ? 1 : a.modifiedTime > b.modifiedTime ? -1 : 0))[0];
    if (!best) throw fail("EMPTY_FOLDER");
    if (!isDriveId(best.id)) throw fail("HTTP_ERROR");
    return best;
  }

  private async download(token: string, fileId: string): Promise<Uint8Array> {
    const res = await this.get(`${DRIVE_API}drive/v3/files/${encodeURIComponent(fileId)}?alt=media`, token);
    const len = Number(res.headers.get("content-length"));
    if (Number.isFinite(len) && len > MAX_BUNDLE_BYTES) throw fail("TOO_LARGE");
    try {
      return new Uint8Array(await res.arrayBuffer());
    } catch {
      throw fail("OFFLINE");
    }
  }

  private parse(buf: Uint8Array): SccBundle {
    let json: unknown;
    try {
      json = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buf));
    } catch {
      throw new DriveError("INVALID_BUNDLE", "The SCC bundle file is not valid JSON, so it was not loaded. The previous data was kept.");
    }
    const r = validateSccBundle(json);
    if (!r.ok) throw new DriveError("INVALID_BUNDLE", `The SCC bundle was not loaded and the previous data was kept. ${r.error.message}`);
    return r.data;
  }
}
