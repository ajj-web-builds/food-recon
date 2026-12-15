import { readFileSync } from "node:fs";
import path from "node:path";
import axe from "axe-core";
import { expect, test, type Page } from "@playwright/test";

// SYNTHETIC fixtures only (stores 1001-1003). Regenerate with: npm run fixtures
const FX = path.resolve(__dirname, "../fixtures/generated");
const WORKSHEETS = ["worksheet-1001.xlsx", "worksheet-1002.xlsx"].map((f) => path.join(FX, f));
const SCC = [
  "orders.xlsx",
  "credit-list.xlsx",
  "credit-items-MN0000201.xlsx",
  "credit-items-MN0000202.xlsx",
  "INV_MN_MN0000101.pdf",
  "INV_MN_MN0000102.pdf",
  "INV_MN_MN0000103.pdf",
  "INV_MN_MN0000105.pdf",
  "INV_MN_MN0000106.pdf",
  "INV_MN_MN0000301.pdf",
].map((f) => path.join(FX, f));

async function uploadAll(page: Page) {
  await page.goto("/");
  await page.getByRole("region", { name: "Worksheets" }).locator('input[type="file"]').setInputFiles(WORKSHEETS);
  await page.getByRole("region", { name: "SCC data" }).locator('input[type="file"]').setInputFiles(SCC);
  // Wait for every SCC file to be read, or the first results would have no SCC data.
  await expect(page.getByRole("region", { name: "SCC data" }).getByRole("listitem")).toHaveCount(10, { timeout: 60_000 });
  await expect(page.getByRole("button", { name: /Store 1001/ })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("button", { name: /Store 1002/ })).toBeVisible();
  await expect(page.getByText("Reading files…")).toHaveCount(0, { timeout: 60_000 });
}

// Opens a store and switches to the "By check" tab (the default tab is "Side by side"; full e2e for it comes later).
async function openStore(page: Page, name: RegExp = /Store 1001/) {
  await page.getByRole("button", { name }).click();
  await page.getByRole("tab", { name: "By check" }).click();
}

const row = (page: Page, code: string) => page.getByRole("listitem").filter({ hasText: code });

async function runAxe(page: Page, label: string) {
  await page.addScriptTag({ content: axe.source });
  const res = await page.evaluate(async () => {
    const a = (window as unknown as { axe: typeof axe }).axe;
    const r = await a.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"] } });
    return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`);
  });
  expect(res, `axe violations on ${label}`).toEqual([]);
}

for (const width of [390, 1280]) {
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height: 844 } });
    test.beforeEach(({}, info) => {
      test.skip(info.project.name === "mobile" ? width !== 390 : width !== 1280, "one width per project");
    });

    test("AC-24: full synthetic upload shows the reference scenario; AC-20: no cross-origin or write requests", async ({ page, baseURL }) => {
      const requests: { url: string; method: string }[] = [];
      page.on("request", (r) => requests.push({ url: r.url(), method: r.method() }));
      await uploadAll(page);

      await openStore(page);
      const expected = [
        "NOT_IN_SCC", // wrong invoice number
        "DATE_DIFFERS",
        "DUPLICATE_INVOICE",
        "AMOUNT_DIFFERS", // PDF subtotal mismatch
        "CREDIT_AMOUNT_DIFFERS",
        "TRANSFER_NO_MIRROR", // one-sided transfer
        "TRANSFER_WRONG_SIGN",
        "BEV_MISSING", // week with no beverage delivery
      ];
      for (const code of expected) await expect(row(page, code).first(), code).toBeVisible();

      // The wrong invoice number comes with a suggested match.
      await row(page, "NOT_IN_SCC").first().getByRole("button", { expanded: false }).click();
      await expect(page.getByText("Suggested match:")).toBeVisible();

      // AC-20: only same-origin GET/HEAD requests, and the pdfjs worker came from this origin.
      const origin = new URL(baseURL ?? "http://localhost:3000").origin;
      const bad = requests.filter((r) => (!r.url.startsWith("data:") && !r.url.startsWith("blob:") && new URL(r.url).origin !== origin) || !["GET", "HEAD"].includes(r.method));
      expect(bad).toEqual([]);
      expect(requests.some((r) => /pdf\.worker/.test(r.url))).toBe(true);

      // no horizontal scroll
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
      expect(overflow).toBe(false);
    });

    test("AC-8: the credit link dropdown shows while auto-link is empty and goes away once it matches", async ({ page }) => {
      await page.goto("/");
      const scc = page.getByRole("region", { name: "SCC data" }).locator('input[type="file"]');
      await scc.setInputFiles(path.join(FX, "credit-items-MN0000201.xlsx"));
      await expect(page.getByLabel("Link to credit request")).toBeVisible({ timeout: 30_000 });
      await scc.setInputFiles(path.join(FX, "credit-list.xlsx"));
      // 95.00 over 2 items matches exactly one list row (700001), so no manual link is needed.
      await expect(page.getByLabel("Link to credit request")).toHaveCount(0);
    });

    test("filter, CSV export, print view", async ({ page }) => {
      await uploadAll(page);
      await openStore(page);
      await page.getByLabel("Status", { exact: true }).selectOption("Matched");
      await expect(page.getByRole("listitem").filter({ hasText: "NOT_IN_SCC" })).toHaveCount(0);
      await page.getByLabel("Status", { exact: true }).selectOption("All");
      await page.getByRole("searchbox").fill("MN0000106");
      await expect(row(page, "DATE_DIFFERS")).toHaveCount(1);
      await expect(row(page, "NOT_IN_SCC")).toHaveCount(0);
      await page.getByRole("searchbox").fill("");
      await page.getByRole("button", { name: /All stores/ }).click();

      const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export all stores (CSV)" }).click()]);
      const csv = readFileSync((await dl.path())!, "utf8");
      for (const code of ["NOT_IN_SCC", "DATE_DIFFERS", "CREDIT_AMOUNT_DIFFERS", "TRANSFER_WRONG_SIGN", "BEV_MISSING"]) expect(csv).toContain(code);
      expect(csv).not.toContain("MATCHED");

      await page.emulateMedia({ media: "print" });
      await expect(page.getByRole("heading", { name: "Food reconciliation: flags" })).toBeVisible();
      await expect(page.getByRole("heading", { level: 1 })).toBeHidden();
      await page.emulateMedia({ media: "screen" });
    });

    test("save, load and delete a session; JSON export and import keep progress", async ({ page }) => {
      page.on("dialog", (d) => void d.accept());
      await uploadAll(page);
      await openStore(page);
      const r = row(page, "NOT_IN_SCC").first();
      await r.getByLabel("Reviewed").check();
      await page.getByRole("button", { name: /All stores/ }).click();

      await page.getByLabel("Session name").fill("Round trip");
      await page.getByRole("button", { name: "Save session" }).click();
      await expect(page.getByRole("button", { name: "Load session Round trip" })).toBeVisible();

      const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export session (JSON)" }).click()]);
      const jsonPath = (await dl.path())!;

      await page.getByRole("button", { name: "Delete all local data" }).click();
      await expect(page.getByText("No stores yet")).toBeVisible();
      await page.getByLabel("Import session (JSON)").setInputFiles(jsonPath);
      await openStore(page);
      await expect(row(page, "NOT_IN_SCC").first().getByLabel("Reviewed")).toBeChecked();

      await page.getByRole("button", { name: /All stores/ }).click();
      await page.getByLabel("Session name").fill("Second");
      await page.getByRole("button", { name: "Save session" }).click();
      await expect(page.getByRole("button", { name: "Delete session Second" })).toBeVisible();
      await page.getByRole("button", { name: "Delete session Second" }).click();
      await expect(page.getByRole("button", { name: "Load session Second" })).toHaveCount(0);
      await page.getByRole("button", { name: "Delete all local data" }).click();
      // Delete is async; importing before the empty state shows lets the late clear wipe the import.
      await expect(page.getByText("No stores yet")).toBeVisible();
      await expect(page.getByRole("button", { name: /Store 1001/ })).toHaveCount(0);
      await page.getByLabel("Import session (JSON)").setInputFiles(jsonPath);
      await expect(page.getByRole("button", { name: /Store 1001/ })).toBeVisible();
      await expect(page.getByRole("button", { name: "Save session" })).toBeEnabled();
      await page.getByRole("button", { name: "Save session" }).click();
      await expect(page.getByRole("button", { name: "Load session Saved session" })).toBeVisible();
      await page.getByRole("button", { name: "Load session Saved session" }).click();
      await expect(page.getByRole("button", { name: /Store 1001/ })).toBeVisible();
    });

    test("AC-34: review state, notes and Done persist across store switches and reload", async ({ page }) => {
      await uploadAll(page);
      await openStore(page);
      const r = row(page, "NOT_IN_SCC").first();
      await r.getByLabel("Reviewed").check();
      await r.getByRole("button", { expanded: false }).click();
      await r.getByLabel("Note (optional)").fill("Called the SCC rep");

      // Next, then back with Prev
      await page.getByRole("button", { name: /^Next/ }).click();
      await expect(page.getByRole("heading", { name: "Store 1002" })).toBeVisible();
      await page.getByRole("button", { name: /^Prev/ }).click();
      await expect(page.getByRole("heading", { name: "Store 1001" })).toBeVisible();
      await expect(row(page, "NOT_IN_SCC").first().getByLabel("Reviewed")).toBeChecked();

      // Switcher, there and back
      await page.getByLabel("Switch store").selectOption({ index: 1 });
      await expect(page.getByRole("heading", { name: "Store 1002" })).toBeVisible();
      await page.keyboard.press("[");
      await expect(page.getByRole("heading", { name: "Store 1001" })).toBeVisible();
      await expect(row(page, "NOT_IN_SCC").first().getByLabel("Reviewed")).toBeChecked();
      await row(page, "NOT_IN_SCC").first().getByRole("button", { expanded: false }).click();
      await expect(page.getByLabel("Note (optional)").first()).toHaveValue("Called the SCC rep");

      // Done changes the switcher status
      await page.getByLabel("Done with this store").check();
      await expect(page.locator("#store-switch option").first()).toContainText("Done");
      await page.waitForTimeout(500); // let the autosave finish

      await page.reload();
      await openStore(page);
      await expect(page.getByLabel("Done with this store")).toBeChecked();
      await expect(row(page, "NOT_IN_SCC").first().getByLabel("Reviewed")).toBeChecked();
      await row(page, "NOT_IN_SCC").first().getByRole("button", { expanded: false }).click();
      await expect(page.getByLabel("Note (optional)").first()).toHaveValue("Called the SCC rep");
    });

    test("AC-26: no axe violations on the main screens", async ({ page }) => {
      await page.goto("/");
      await runAxe(page, "empty home");
      await uploadAll(page);
      await runAxe(page, "dashboard");
      await openStore(page);
      await row(page, "NOT_IN_SCC").first().getByRole("button", { expanded: false }).click();
      await runAxe(page, "store detail");
    });
  });
}
