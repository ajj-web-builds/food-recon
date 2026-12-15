import { ManualUploadSourceProvider } from "./manual";
import type { SourceProvider } from "./types";

/**
 * The ONE place the SCC source provider is chosen. A future remote provider
 * (planned: private Google Drive folder via Google sign-in) swaps in here.
 * Not built now: nothing may leave the browser.
 */
export function createSourceProvider(): SourceProvider {
  return new ManualUploadSourceProvider();
}
