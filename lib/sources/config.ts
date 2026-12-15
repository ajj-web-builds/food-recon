import { loadFolderOverride } from "../storage";
import { DriveSourceProvider, resolveFolderId } from "./drive";
import { createGis } from "./gis";
import { ManualUploadSourceProvider } from "./manual";
import type { SourceProvider } from "./types";

// Next.js only inlines NEXT_PUBLIC_* variables when they are written out like this.
const GOOGLE_CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
const DEFAULT_FOLDER_ID = process.env.NEXT_PUBLIC_SCC_FOLDER_ID;

/**
 * The ONE place the SCC source providers are chosen.
 * Manual upload is always available and is the fallback.
 */
export function createSourceProvider(): SourceProvider {
  return new ManualUploadSourceProvider();
}

/** True when this site has a Google client ID. Without it, nothing Google-related loads or is shown. */
export const driveConfigured = (): boolean => !!GOOGLE_CLIENT_ID?.trim();

/** The folder ID from the build environment, or null when unset or not a plain Drive ID. */
export const defaultFolderId = (): string | null => resolveFolderId(null, DEFAULT_FOLDER_ID);

/** The Drive provider, or null when no client ID is configured (no script load, no network call). */
export function createDriveProvider(): DriveSourceProvider | null {
  if (!driveConfigured()) return null;
  return new DriveSourceProvider({
    gis: createGis({ clientId: GOOGLE_CLIENT_ID }),
    getFolderId: async () => resolveFolderId(await loadFolderOverride().catch(() => null), DEFAULT_FOLDER_ID),
  });
}
