// Thin wrapper around Google Identity Services (token client). Framework-free.
// The script is loaded on demand, only when signIn() is called. No tokens are stored here or anywhere on disk.

export const GIS_SRC = "https://accounts.google.com/gsi/client";
/** The one and only scope the app requests: read-only Drive access. */
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.readonly";

export interface GisTokenResponse {
  access_token?: string;
  expires_in?: number | string;
  error?: string;
  error_description?: string;
}
interface GisTokenClient {
  requestAccessToken(overrides?: { prompt?: string }): void;
}
interface GisTokenConfig {
  client_id: string;
  scope: string;
  callback: (r: GisTokenResponse) => void;
  error_callback?: (e: { type?: string; message?: string }) => void;
}
export interface GoogleGlobal {
  accounts: {
    oauth2: {
      initTokenClient(cfg: GisTokenConfig): GisTokenClient;
      revoke(token: string, done?: () => void): void;
    };
  };
}

export type GisErrorCode = "NOT_CONFIGURED" | "SCRIPT_FAILED" | "DENIED" | "POPUP_CLOSED" | "NO_TOKEN";

export class GisError extends Error {
  constructor(
    readonly code: GisErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "GisError";
  }
}

export interface GisToken {
  accessToken: string;
  /** Seconds the token is valid for, from the moment it was issued. */
  expiresInSec: number;
}

export interface GisOptions {
  clientId: string | undefined;
  /** Where to find the google global (tests pass a fake). */
  getGoogle?: () => GoogleGlobal | undefined;
  /** How to load the GIS script (tests pass a fake). Must resolve once the global exists. */
  loadScript?: (src: string) => Promise<void>;
}

const defaultGetGoogle = () => (globalThis as { google?: GoogleGlobal }).google;

function defaultLoadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof document === "undefined") return reject(new Error("no document"));
    const s = document.createElement("script");
    s.src = src;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("script failed"));
    document.head.appendChild(s);
  });
}

export interface Gis {
  readonly configured: boolean;
  /** Ask the user to sign in and return a short-lived access token. */
  signIn(opts?: { prompt?: string }): Promise<GisToken>;
  /** Revoke a token with Google. Resolves when Google confirms (or if there is no GIS to call). */
  revoke(token: string): Promise<void>;
}

export function createGis(opts: GisOptions): Gis {
  const getGoogle = opts.getGoogle ?? defaultGetGoogle;
  const loadScript = opts.loadScript ?? defaultLoadScript;
  const clientId = opts.clientId?.trim() || undefined;

  async function ensure(): Promise<GoogleGlobal> {
    const have = getGoogle();
    if (have) return have;
    try {
      await loadScript(GIS_SRC);
    } catch {
      throw new GisError("SCRIPT_FAILED", "Google sign-in could not be loaded. Check your connection and try again.");
    }
    const g = getGoogle();
    if (!g) throw new GisError("SCRIPT_FAILED", "Google sign-in could not be loaded. Check your connection and try again.");
    return g;
  }

  return {
    configured: !!clientId,
    async signIn(o) {
      if (!clientId) throw new GisError("NOT_CONFIGURED", "Google sign-in isn't set up on this site.");
      const g = await ensure();
      return new Promise<GisToken>((resolve, reject) => {
        const client = g.accounts.oauth2.initTokenClient({
          client_id: clientId,
          scope: DRIVE_SCOPE,
          callback: (r) => {
            if (r.error || !r.access_token) {
              reject(new GisError(r.error === "access_denied" ? "DENIED" : "NO_TOKEN", "Google did not give access. Sign in again and allow read-only access to the folder."));
              return;
            }
            const n = Number(r.expires_in);
            resolve({ accessToken: r.access_token, expiresInSec: Number.isFinite(n) && n > 0 ? n : 3600 });
          },
          error_callback: () => reject(new GisError("POPUP_CLOSED", "The Google sign-in window was closed before it finished.")),
        });
        client.requestAccessToken(o?.prompt === undefined ? undefined : { prompt: o.prompt });
      });
    },
    async revoke(token) {
      const g = getGoogle();
      if (!g) return;
      await new Promise<void>((resolve) => g.accounts.oauth2.revoke(token, () => resolve()));
    },
  };
}
