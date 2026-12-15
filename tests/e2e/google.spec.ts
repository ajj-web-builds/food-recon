import path from "node:path";
import axe from "axe-core";
import { expect, test, type Page } from "@playwright/test";

// Google is fully mocked: the GIS script and every googleapis.com call are routed, nothing real is contacted.
// These tests run against a build that has dummy NEXT_PUBLIC_GOOGLE_CLIENT_ID and NEXT_PUBLIC_SCC_FOLDER_ID (playwright.config.ts).
// Synthetic data only: stores 1001-1003, invoices MN0000101.
const FX = path.resolve(__dirname, "../fixtures/generated");
const DEFAULT_FOLDER = "folder-synthetic-1001";

const GIS_STUB = `
window.__gis = { signIns: 0, revoked: 0 };
window.google = { accounts: { oauth2: {
  initTokenClient: function (cfg) {
    return { requestAccessToken: function () { window.__gis.signIns++; cfg.callback({ access_token: "synthetic-token", expires_in: 3600 }); } };
  },
  revoke: function (t, done) { window.__gis.revoked++; if (done) done(); }
} } };`;

const ts = (d: Date) => d.toISOString().replace(/\.\d+Z$/, "Z");
function makeBundle(pulledAt: string, warnings: string[] = []) {
  const stores = ["1001", "1002", "1003"];
  return {
    version: 1,
    pulledAt,
    periodStart: "2026-01-05",
    periodEnd: "2026-01-19",
    stores,
    orders: stores.map((s, i) => ({
      orderDate: "2026-01-06",
      store: s,
      orderStatus: "Complete",
      invoice: `MN000010${i + 1}`,
      salesOrder: `SO${i + 1}`,
      stockShortage: "",
      scc: `SCC${i + 1}`,
    })),
    invoices: stores.map((s, i) => ({
      invoiceNo: `MN000010${i + 1}`,
      invoiceDate: "2026-01-06",
      store: s,
      foodSubtotal: 100 + i,
      nonFoodSubtotal: 5,
      totalTaxes: 0,
      totalDue: 105 + i,
    })),
    creditList: [],
    creditItems: [],
    warnings,
  };
}

type Mode = "ok" | "401" | "empty" | "invalid";
async function mockGoogle(page: Page, opts: { mode?: Mode; pulledAt?: string; warnings?: string[] } = {}) {
  const log: string[] = [];
  const state = { mode: opts.mode ?? "ok", pulledAt: opts.pulledAt ?? ts(new Date()), warnings: opts.warnings ?? [] };
  // Anything else on a Google origin is blocked, so a stray call fails the test instead of reaching the network.
  await page.route(/^https:\/\/(accounts\.google\.com|www\.googleapis\.com)\//, (r) => r.abort());
  await page.route("https://accounts.google.com/gsi/client", (r) => r.fulfill({ contentType: "text/javascript", body: GIS_STUB }));
  await page.route("https://www.googleapis.com/**", async (r) => {
    const parsed = new URL(r.request().url());
    // Parsed with URLSearchParams so + and %20 both read as spaces.
    const url = `${parsed.pathname}?${[...parsed.searchParams].map(([k, v]) => `${k}=${v}`).join("&")}`;
    log.push(url);
    if (state.mode === "401") return r.fulfill({ status: 401, json: { error: { code: 401 } } });
    if (url.includes("alt=media")) {
      const b = state.mode === "invalid" ? { ...makeBundle(state.pulledAt, state.warnings), version: 2 } : makeBundle(state.pulledAt, state.warnings);
      return r.fulfill({ contentType: "application/json", json: b });
    }
    if (state.mode === "empty") return r.fulfill({ json: { files: [] } });
    return r.fulfill({
      json: { files: [{ id: "file-synthetic-0001", name: "scc-2026-01-19.json", mimeType: "application/json", modifiedTime: state.pulledAt, size: "2000" }] },
    });
  });
  return { log, state };
}

async function runAxe(page: Page, label: string) {
  await page.addScriptTag({ content: axe.source });
  const res = await page.evaluate(async () => {
    const a = (window as unknown as { axe: typeof axe }).axe;
    const r = await a.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"] } });
    return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`);
  });
  expect(res, `axe violations on ${label}`).toEqual([]);
}

const signIn = (page: Page) => page.getByRole("button", { name: "Sign in with Google" });
const panel = (page: Page) => page.getByRole("region", { name: "Google Drive SCC source" });

test("I6-AC-16/21/23: signed out shows the sign-in button and makes no Google call", async ({ page }) => {
  const { log } = await mockGoogle(page);
  const scripts: string[] = [];
  page.on("request", (r) => new URL(r.url()).hostname === "accounts.google.com" && scripts.push(r.url()));
  await page.goto("/");
  await expect(signIn(page)).toBeVisible();
  await expect(panel(page).getByText(/Reads one JSON file/)).toBeVisible();
  await expect(panel(page).getByText("Active SCC source: Manual files")).toBeVisible();
  expect(log).toEqual([]);
  expect(scripts).toEqual([]); // the GIS script loads only on click
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  expect(overflow).toBe(false);
  await runAxe(page, "signed out");
});

test("I6-AC-12/21/23: sign-in loads the bundle and shows Pulled at, Period, counts and stores", async ({ page }) => {
  const { log } = await mockGoogle(page, { pulledAt: "2026-01-19T12:02:00Z" });
  // Pin the page clock one hour after the pull, so the data is fresh whatever day the test runs.
  await page.clock.install({ time: new Date("2026-01-19T13:02:00Z") });
  await page.goto("/");
  await signIn(page).click();
  await expect(panel(page).getByText("Mon Jan 19, 6:02 AM CT")).toBeVisible();
  await expect(panel(page).getByText("Jan 5, 2026 to Jan 19, 2026")).toBeVisible();
  await expect(panel(page).getByText("3 orders, 3 invoices, 0 credit requests")).toBeVisible();
  await expect(panel(page).getByText("1001, 1002, 1003")).toBeVisible();
  await expect(panel(page).getByText("Active SCC source: Google Drive bundle")).toBeVisible();
  await expect(panel(page).getByRole("button", { name: "Sign out" })).toBeVisible();
  await expect(panel(page).getByRole("button", { name: "Refresh" })).toBeVisible();
  await expect(page.getByText(/hours ago/)).toHaveCount(0);
  // AC-18: only GET list + media download, in the configured folder.
  expect(log.length).toBe(2);
  expect(log[0]).toContain(`'${DEFAULT_FOLDER}' in parents`);
  expect(log[0]).toContain("modifiedTime desc");
  expect(log[1]).toContain("alt=media");
  await runAxe(page, "signed in");
});

test("I6-AC-13/23: a bundle older than 36 hours shows a status warning and checks still run", async ({ page }) => {
  await mockGoogle(page, { pulledAt: "2026-01-01T12:02:00Z" });
  await page.goto("/");
  await signIn(page).click();
  const warn = panel(page).getByRole("status").filter({ hasText: "hours ago" });
  await expect(warn).toBeVisible();
  await expect(warn).toContainText("more than 36");
  await runAxe(page, "stale warning");
});

test("I6-AC-10/21/23: 401, empty folder and invalid bundle each show their own message", async ({ page }) => {
  const m = await mockGoogle(page, { mode: "401" });
  await page.goto("/");
  await signIn(page).click();
  await expect(panel(page).getByRole("alert")).toContainText("Google rejected the sign-in");
  await runAxe(page, "401 error");

  m.state.mode = "empty";
  await panel(page).getByRole("button", { name: "Retry" }).click();
  await expect(panel(page).getByRole("alert")).toContainText("no SCC bundle yet");

  m.state.mode = "invalid";
  await panel(page).getByRole("button", { name: "Refresh" }).click();
  await expect(panel(page).getByRole("alert")).toContainText("was not loaded");
  await expect(panel(page).getByText("Pulled at")).toHaveCount(0);
});

test("I6-AC-17/21: sign out revokes, clears the bundle and stores no token", async ({ page }) => {
  await mockGoogle(page);
  await page.goto("/");
  await signIn(page).click();
  await expect(panel(page).getByText("Pulled at")).toBeVisible();
  await panel(page).getByRole("button", { name: "Sign out" }).click();
  await expect(signIn(page)).toBeVisible();
  await expect(panel(page).getByText("Pulled at")).toHaveCount(0);
  await expect(panel(page).getByText("Active SCC source: Manual files")).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __gis: { revoked: number } }).__gis.revoked)).toBe(1);
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + document.cookie);
  expect(stored).not.toContain("synthetic-token");
});

test("I6-AC-9/21/23: folder override is validated, used for loading, and can be reset", async ({ page }) => {
  const { log } = await mockGoogle(page);
  await page.goto("/");
  await panel(page).getByText("Settings: Drive folder").click();
  const field = panel(page).getByLabel("Drive folder ID");
  await field.fill("bad id!");
  await panel(page).getByRole("button", { name: "Save folder" }).click();
  await expect(panel(page).getByText(/only letters, digits/)).toBeVisible();
  await field.fill("other-folder-synthetic-2");
  await panel(page).getByRole("button", { name: "Save folder" }).click();
  await expect(panel(page).getByText(/Folder ID saved/)).toBeVisible();
  await runAxe(page, "settings open");
  await signIn(page).click();
  await expect(panel(page).getByText("Pulled at")).toBeVisible();
  expect(log[0]).toContain("'other-folder-synthetic-2' in parents");

  await panel(page).getByRole("button", { name: "Reset to default" }).click();
  await expect(panel(page).getByText(/site default folder is used/)).toBeVisible();
  await panel(page).getByRole("button", { name: "Refresh" }).click();
  await expect.poll(() => log.filter((u) => u.includes(`'${DEFAULT_FOLDER}' in parents`)).length).toBe(1);
});

test("I6-AC-14/21: manual upload still works, and the active source is always clear", async ({ page }) => {
  await mockGoogle(page);
  await page.goto("/");
  await signIn(page).click();
  await expect(panel(page).getByText("Active SCC source: Google Drive bundle")).toBeVisible();
  await page.getByRole("region", { name: "Worksheets" }).locator('input[type="file"]').setInputFiles(path.join(FX, "worksheet-1001.xlsx"));
  await expect(page.getByRole("button", { name: /Store 1001/ })).toBeVisible({ timeout: 60_000 });
  // Uploading SCC files switches to them, visibly, and the Drive bundle can be switched back on.
  await page.getByRole("region", { name: "SCC data" }).locator('input[type="file"]').setInputFiles(path.join(FX, "orders.xlsx"));
  await expect(panel(page).getByText("Active SCC source: Manual files")).toBeVisible({ timeout: 60_000 });
  await panel(page).getByRole("button", { name: "Use Drive bundle" }).click();
  await expect(panel(page).getByText("Active SCC source: Google Drive bundle")).toBeVisible();
});

test("I6-D5: loading a saved session while the Drive bundle is active switches to manual files", async ({ page }) => {
  await mockGoogle(page);
  await page.goto("/");
  await page.getByRole("region", { name: "Worksheets" }).locator('input[type="file"]').setInputFiles(path.join(FX, "worksheet-1001.xlsx"));
  await expect(page.getByRole("button", { name: /Store 1001/ })).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Save session" }).click();
  const load = page.getByRole("button", { name: "Load session Saved session" });
  await expect(load).toBeVisible();
  await signIn(page).click();
  await expect(panel(page).getByText("Active SCC source: Google Drive bundle")).toBeVisible();
  await load.click();
  await expect(panel(page).getByText("Active SCC source: Manual files")).toBeVisible();
  await expect(page.getByText(/Switched to manual files: the session's own SCC data/)).toBeVisible();
});

test("E4: the Drive panel lists the notes from the pull behind an expandable heading", async ({ page }) => {
  await mockGoogle(page, { warnings: ["a.pdf: skipped, it is not an SCC invoice.", "and 3 more"] });
  await page.goto("/");
  await signIn(page).click();
  const summary = panel(page).getByText("Notes from the pull (2)");
  await expect(summary).toBeVisible();
  await expect(panel(page).getByText("a.pdf: skipped, it is not an SCC invoice.")).toBeHidden();
  await summary.click();
  await expect(panel(page).getByText("a.pdf: skipped, it is not an SCC invoice.")).toBeVisible();
  await runAxe(page, "pull notes open");
});
