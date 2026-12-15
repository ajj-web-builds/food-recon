import { describe, expect, it } from "vitest";
import { formatPulledAtCt, pullNotesTitle, staleness } from "@/lib/sources/stale";

const PULLED = "2026-01-19T12:02:00Z";
const t = Date.parse(PULLED);
const MIN = 60_000;

describe("I6-AC-13: staleness warning", () => {
  it("is fresh at 35h59m (injected clock)", () => {
    expect(staleness(PULLED, t + (35 * 60 + 59) * MIN)).toEqual({ stale: false, hours: 35 });
  });
  it("is stale at 36h01m", () => {
    expect(staleness(PULLED, t + (36 * 60 + 1) * MIN)).toEqual({ stale: true, hours: 36 });
  });
  it("is not stale for a pull time in the future, and treats junk as stale", () => {
    expect(staleness(PULLED, t - 5 * MIN).stale).toBe(false);
    expect(staleness("nope", t).stale).toBe(true);
  });
});

describe("I6-AC-12: Pulled at in Central time", () => {
  it("formats winter time as CST", () => {
    expect(formatPulledAtCt("2026-01-19T12:02:00Z")).toBe("Mon Jan 19, 6:02 AM CT");
  });
});

describe("E4: notes from the pull", () => {
  it("shows a count heading only when there are notes", () => {
    expect(pullNotesTitle([])).toBeNull();
    expect(pullNotesTitle(["a", "b"])).toBe("Notes from the pull (2)");
  });
});
