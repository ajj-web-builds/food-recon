import type { FileKind } from "../types";

export interface SourceFileDescriptor {
  id: string;
  name: string;
  /** Hint only (from file name); real type is always detected from content. */
  typeHint: FileKind | "unknown";
  modifiedAt: string;
  size: number;
}

/** Supplies the SCC file set. Parsers and checks never import a provider. */
export interface SourceProvider {
  readonly name: string;
  listFiles(): Promise<SourceFileDescriptor[]>;
  getFile(id: string): Promise<Uint8Array>;
  /** Re-pull the file set (manual provider: re-read what it holds). */
  refresh(): Promise<void>;
  /** Called after the file set changes. Returns an unsubscribe function. */
  onChange(listener: () => void): () => void;
}
