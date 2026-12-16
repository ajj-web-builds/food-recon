import { describe, expect, it, vi } from "vitest";
import { ManualUploadSourceProvider } from "@/lib/sources/manual";
import { createSourceProvider } from "@/lib/sources/config";
import { parseFile } from "@/lib/parse/detect";
import type { SourceProvider } from "@/lib/sources/types";
import { buildOrders } from "../fixtures/build-fixtures";

const upload = (name: string, bytes: Uint8Array) => ({
  name, size: bytes.length, lastModified: Date.UTC(2026, 0, 19),
  arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
});

describe("AC-30: SourceProvider seam", () => {
  it("manual provider lists, returns bytes, removes, refreshes and notifies", async () => {
    const p = new ManualUploadSourceProvider();
    const onChange = vi.fn();
    p.onChange(onChange);
    const [d] = await p.addFiles([upload("INV_MN_MN0000101.pdf", new Uint8Array([1, 2, 3]))]);
    expect(d).toMatchObject({ name: "INV_MN_MN0000101.pdf", typeHint: "invoice-pdf", size: 3 });
    expect(await p.listFiles()).toHaveLength(1);
    expect(Array.from(await p.getFile(d.id))).toEqual([1, 2, 3]);
    await p.refresh();
    p.removeFile(d.id);
    expect(await p.listFiles()).toEqual([]);
    expect(onChange).toHaveBeenCalledTimes(3);
    await expect(p.getFile(d.id)).rejects.toThrow();
  });

  it("any provider yields identical parsed data (fake in-memory provider)", async () => {
    const bytes = await buildOrders([{ date: "2026-01-06", store: "1001", invoice: "MN0000101" }]);
    const fake: SourceProvider = {
      name: "Fake",
      listFiles: async () => [{ id: "f1", name: "x.bin", typeHint: "unknown", modifiedAt: "2026-01-19T00:00:00Z", size: bytes.length }],
      getFile: async () => bytes,
      refresh: async () => {},
      onChange: () => () => {},
    };
    const manual = new ManualUploadSourceProvider();
    await manual.addFiles([upload("y.xlsx", bytes)]);
    const run = async (p: SourceProvider) => parseFile(await p.getFile((await p.listFiles())[0].id));
    expect(await run(fake)).toEqual(await run(manual));
  });

  it("is chosen in one config module", () => {
    expect(createSourceProvider().name).toBe("Manual upload");
  });
});
