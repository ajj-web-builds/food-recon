import { describe, expect, it } from "vitest";
import type { CheckResult } from "@/lib/checks";
import { flagsToCsv, parseSessionJson, sessionToJson } from "@/lib/export";
import {
  defaultFilters,
  emptyData,
  emptyProgress,
  filterResults,
  groupByType,
  isHandled,
  overall,
  buildGroups,
  groupStatus,
  setStoreDone,
  updateReview,
} from "@/lib/review";
import { SESSION_VERSION, type Session, type Worksheet } from "@/lib/types";

const ws = (store: string): Worksheet => ({
  store,
  beginDate: "2026-01-04",
  endDate: "2026-01-10",
  summary: {} as Worksheet["summary"],
  lines: [],
});

const res = (over: Partial<CheckResult>): CheckResult => ({
  key: "k1",
  status: "Flag",
  code: "AMOUNT_DIFFERS",
  reason: "Amounts differ",
  checkType: "Food invoices",
  source: "SCC invoice PDF",
  store: "1001",
  periodStart: "2026-01-04",
  periodEnd: "2026-01-10",
  date: "2026-01-05",
  invoice: "MN0000101",
  worksheetAmount: 10,
  sourceAmount: 12.5,
  difference: -2.5,
  details: [],
  ...over,
});

describe("AC-33: review progress", () => {
  it("AC-33: reviewed, resolved and note are stored per result key and cleared when empty", () => {
    let p = updateReview(emptyProgress(), "k1", { reviewed: true });
    p = updateReview(p, "k1", { note: "Called the store" });
    expect(p.reviews.k1).toEqual({ reviewed: true, resolved: false, note: "Called the store" });
    expect(isHandled(p, "k1")).toBe(true);
    p = updateReview(p, "k1", { reviewed: false, note: "" });
    expect(p.reviews.k1).toBeUndefined();
    expect(isHandled(p, "k1")).toBe(false);
  });

  it("AC-33: resolved alone counts as handled and does not mutate the old progress", () => {
    const before = emptyProgress();
    const after = updateReview(before, "k2", { resolved: true });
    expect(before.reviews).toEqual({});
    expect(isHandled(after, "k2")).toBe(true);
  });

  it("AC-33: Done flag per store is set and cleared", () => {
    let p = setStoreDone(emptyProgress(), "1001|2026-01-04", true);
    expect(p.storeDone["1001|2026-01-04"]).toBe(true);
    p = setStoreDone(p, "1001|2026-01-04", false);
    expect(p.storeDone).toEqual({});
  });

  it("AC-33: store status moves Not started -> In progress -> Done", () => {
    const data = { ...emptyData(), worksheets: [ws("1001")] };
    const results = [res({ key: "a" }), res({ key: "b", status: "Needs review" }), res({ key: "c", status: "Matched" })];
    let p = emptyProgress();
    let g = buildGroups(data, results, p)[0];
    expect([g.flags, g.needsReview, g.matched, g.actionable]).toEqual([1, 1, 1, 2]);
    expect(groupStatus(g, p)).toBe("Not started");
    p = updateReview(p, "a", { reviewed: true });
    g = buildGroups(data, results, p)[0];
    expect(groupStatus(g, p)).toBe("In progress");
    expect(overall([g], p).handled).toBe(1);
    p = setStoreDone(p, g.id, true);
    expect(groupStatus(g, p)).toBe("Done");
  });
});

describe("AC-32: store list helpers", () => {
  it("AC-32: stores sort numerically so 1002 comes before 1010", () => {
    const data = { ...emptyData(), worksheets: [ws("1010"), ws("1002")] };
    expect(buildGroups(data, [], emptyProgress()).map((g) => g.store)).toEqual(["1002", "1010"]);
  });
});

describe("AC-31: filters and grouping", () => {
  const all = [
    res({ key: "a" }),
    res({ key: "b", status: "Matched", invoice: "MN0000102" }),
    res({ key: "c", checkType: "Transfers", code: "TRANSFER_NO_MIRROR", invoice: "", reason: "No mirror" }),
  ];
  it("filters by status, type and text, and can hide handled items", () => {
    const p = updateReview(emptyProgress(), "a", { reviewed: true });
    expect(filterResults(all, { ...defaultFilters(), status: "Flag" }, p).map((r) => r.key)).toEqual(["a", "c"]);
    expect(filterResults(all, { ...defaultFilters(), type: "Transfers" }, p).map((r) => r.key)).toEqual(["c"]);
    expect(filterResults(all, { ...defaultFilters(), query: "mn0000102" }, p).map((r) => r.key)).toEqual(["b"]);
    expect(filterResults(all, { ...defaultFilters(), hideHandled: true }, p).map((r) => r.key)).toEqual(["b", "c"]);
  });
  it("groups by check type in a fixed order", () => {
    expect(groupByType(all).map((g) => g.type)).toEqual(["Food invoices", "Transfers"]);
  });
});

describe("CSV export of flags", () => {
  it("includes only flags, with review state, and neutralises formulas", () => {
    const p = updateReview(emptyProgress(), "a", { reviewed: true, note: '=HYPERLINK("x"), "quoted"' });
    const csv = flagsToCsv([res({ key: "a", reason: "+bad" }), res({ key: "b", status: "Matched" })], p);
    const lines = csv.trim().split("\r\n");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain("'+bad");
    expect(lines[1]).toContain('"\'=HYPERLINK(""x""), ""quoted"""');
    expect(lines[1]).toContain(",10.00,12.50,-2.50,Yes,No,");
  });
});

describe("JSON session export/import", () => {
  const session: Session = {
    version: SESSION_VERSION,
    id: "s1",
    name: "Week 1",
    savedAt: "2026-01-11T00:00:00.000Z",
    data: { ...emptyData(), worksheets: [ws("1001")] },
    progress: { reviews: { k1: { reviewed: true, note: "ok" } }, storeDone: { "1001|2026-01-04": true } },
  };
  it("round-trips", () => {
    const r = parseSessionJson(sessionToJson(session));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.session.data.worksheets[0].store).toBe("1001");
      expect(r.session.progress.reviews.k1.reviewed).toBe(true);
      expect(r.session.progress.storeDone["1001|2026-01-04"]).toBe(true);
    }
  });
  it("rejects bad JSON, wrong version and damaged data without throwing", () => {
    expect(parseSessionJson("{nope").ok).toBe(false);
    expect(parseSessionJson(JSON.stringify({ ...session, version: 99 })).ok).toBe(false);
    expect(parseSessionJson(JSON.stringify({ ...session, data: { worksheets: [{ store: 1 }] } })).ok).toBe(false);
    expect(parseSessionJson("[]").ok).toBe(false);
  });
  it("does not let a __proto__ key pollute progress", () => {
    const text = sessionToJson(session).replace('"k1"', '"__proto__"');
    const r = parseSessionJson(text);
    expect(r.ok).toBe(true);
    expect(({} as Record<string, unknown>).reviewed).toBeUndefined();
  });
});
