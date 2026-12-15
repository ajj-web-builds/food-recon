import type { SourceFileDescriptor, SourceProvider } from "./types";

export interface UploadedFile {
  name: string;
  size: number;
  lastModified: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

function hintFromName(name: string): SourceFileDescriptor["typeHint"] {
  const n = name.toLowerCase();
  if (n.endsWith(".pdf")) return "invoice-pdf";
  return "unknown";
}

/** First provider: drag-and-drop / file picker, files held in memory only. */
export class ManualUploadSourceProvider implements SourceProvider {
  readonly name = "Manual upload";
  private files = new Map<string, { desc: SourceFileDescriptor; bytes: Uint8Array }>();
  private listeners = new Set<() => void>();
  private seq = 0;

  async addFiles(files: UploadedFile[]): Promise<SourceFileDescriptor[]> {
    const added: SourceFileDescriptor[] = [];
    for (const f of files) {
      const bytes = new Uint8Array(await f.arrayBuffer());
      const desc: SourceFileDescriptor = {
        id: `manual-${++this.seq}`,
        name: f.name,
        typeHint: hintFromName(f.name),
        modifiedAt: new Date(f.lastModified || Date.now()).toISOString(),
        size: f.size,
      };
      this.files.set(desc.id, { desc, bytes });
      added.push(desc);
    }
    if (added.length) this.emit();
    return added;
  }

  removeFile(id: string): void {
    if (this.files.delete(id)) this.emit();
  }

  async listFiles(): Promise<SourceFileDescriptor[]> {
    return [...this.files.values()].map((f) => f.desc);
  }

  async getFile(id: string): Promise<Uint8Array> {
    const f = this.files.get(id);
    if (!f) throw new Error(`Unknown file: ${id}`);
    return f.bytes;
  }

  async refresh(): Promise<void> {
    this.emit();
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit() {
    for (const l of this.listeners) l();
  }
}
