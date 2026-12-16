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
  await expect(page.getByRole("button", { name: /^Store 1001/ })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("button", { name: /^Store 1002/ })).toBeVisible();
  await expect(page.getByText("Reading files…")).toHaveCount(0, { timeout: 60_000 });
}

// Opens a store and switches to the "By check" tab (the default tab is "Side by side"; full e2e for it comes later).
async function openStore(page: Page, name: RegExp = /^Store 1001/) {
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
      await expect(page.getByRole("button", { name: /^Store 1001/ })).toHaveCount(0);
      await page.getByLabel("Import session (JSON)").setInputFiles(jsonPath);
      await expect(page.getByRole("button", { name: /^Store 1001/ })).toBeVisible();
      await expect(page.getByRole("button", { name: "Save session" })).toBeEnabled();
      await page.getByRole("button", { name: "Save session" }).click();
      await expect(page.getByRole("button", { name: "Load session Saved session" })).toBeVisible();
      await page.getByRole("button", { name: "Load session Saved session" }).click();
      await expect(page.getByRole("button", { name: /^Store 1001/ })).toBeVisible();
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

    // ---- Issue #8: row-aligned side by side view (synthetic stores 1001-1003) ----
    // One row = one pair. The row group's name is "<left label>: worksheet line and its counterpart".
    const rw = (page: Page, name: RegExp) => page.locator('[role="group"][data-row-status]').and(page.getByRole("group", { name })).first();
    const cellBtns = (r: ReturnType<typeof rw>) => r.locator("button[aria-pressed]");
    const itemOf = (btn: ReturnType<typeof cellBtns>) => btn.locator("xpath=..");
    const openSide = async (page: Page, name: RegExp = /^Store 1001/) => {
      await page.getByRole("button", { name }).click();
      await expect(page.getByRole("tab", { name: "Side by side" })).toHaveAttribute("aria-selected", "true");
      await expect(page.getByRole("heading", { level: 3, name: /worksheet$/ }).first()).toBeAttached();
    };
    const INV = (n: string) => new RegExp(`Invoice ${n}`);
    const meterLeft = async (page: Page, label: RegExp) => {
      const text = (await page.getByTestId("progress-meter").filter({ hasText: label }).first().innerText()).replace(/\s+/g, " ");
      const m = /(\d+) issues? left of (\d+)/.exec(text);
      expect(m, text).not.toBeNull();
      return { left: Number(m![1]), of: Number(m![2]) };
    };
    const correctAmount = async (page: Page, name: RegExp, value: string, reason: string) => {
      const r = rw(page, name);
      await r.getByRole("button", { name: /^Correct / }).first().click();
      await page.getByLabel("What to correct").selectOption({ label: "Amount" });
      await page.getByLabel("Corrected value").fill(value);
      await page.getByLabel("Reason (required)").fill(reason);
      await page.getByRole("button", { name: "Save correction" }).click();
    };

    test("I7-AC-1: Side by side is the default tab and By check still works", async ({ page }) => {
      await uploadAll(page);
      await openSide(page);
      await expect(page.getByRole("tab", { name: "Side by side" })).toHaveAttribute("aria-selected", "true");
      await expect(page.getByRole("tabpanel")).toBeVisible();
      await page.getByRole("tab", { name: "By check" }).focus();
      await page.keyboard.press("ArrowLeft");
      await expect(page.getByRole("tab", { name: "Side by side" })).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("ArrowRight");
      await expect(page.getByRole("tab", { name: "By check" })).toHaveAttribute("aria-selected", "true");
      await expect(row(page, "NOT_IN_SCC").first()).toBeVisible();
      // The chosen tab survives Next (the state lives in the parent).
      await page.getByRole("button", { name: /^Next/ }).click();
      await expect(page.getByRole("heading", { name: "Store 1002" })).toBeVisible();
      await expect(page.getByRole("tab", { name: "By check" })).toHaveAttribute("aria-selected", "true");
    });

    test("I7-AC-3: a matched pair highlights its partner on hover, focus and select; Esc clears", async ({ page }) => {
      await uploadAll(page);
      await openSide(page);
      const r = rw(page, INV("MN0000101"));
      const mine = cellBtns(r).nth(0);
      const partner = itemOf(cellBtns(r).nth(1));
      await expect(mine).toContainText("Matched");
      await expect(partner).not.toHaveClass(/ring-blue-700/);

      await mine.hover();
      await expect(partner).toHaveClass(/ring-blue-700/);
      await page.mouse.move(0, 0);
      await expect(partner).not.toHaveClass(/ring-blue-700/);

      await mine.focus();
      await expect(partner).toHaveClass(/ring-blue-700/);

      await page.keyboard.press("Enter");
      await expect(mine).toHaveAttribute("aria-pressed", "true");
      await page.keyboard.press("Escape");
      await expect(mine).toHaveAttribute("aria-pressed", "false");
      await expect(partner).not.toHaveClass(/ring-blue-700/);
    });

    test("I7-AC-8: not-found invoice, SCC-only invoice and an other-store transfer line", async ({ page }) => {
      await uploadAll(page);
      await openSide(page);
      // MN0000104 is on the worksheet but not in SCC.
      await expect(rw(page, INV("MN0000104"))).toContainText("No matching SCC invoice");
      // MN0000105 is in SCC but not on the worksheet.
      await expect(rw(page, /MN0000105/)).toContainText("Not on this store's worksheet");
      // Store 1002's transfer lines that name 1001 show on the right.
      await expect(page.getByRole("button", { name: /Store 1002 worksheet: transfer/ }).first()).toBeVisible();
      // The same transfer shows on store 1002's own worksheet too.
      await page.getByRole("button", { name: /All stores/ }).click();
      await openSide(page, /^Store 1002/);
      await expect(page.getByRole("button", { name: /Transfer/ }).first()).toBeVisible();
    });

    test("I7-AC-9: an amount mismatch shows both amounts and the signed difference", async ({ page }) => {
      await uploadAll(page);
      await openSide(page);
      const r = rw(page, INV("MN0000102"));
      await expect(cellBtns(r).first()).toContainText("Amount differs");
      await expect(r).toContainText("Amount differs: $500.00 vs $520.00 (-$20.00)");
    });

    test("I7-AC-5: the summary bar has counts including Needs review, and All / Issues only filters rows", async ({ page }) => {
      await uploadAll(page);
      await openSide(page);
      const bar = page.getByRole("group", { name: "Side by side summary" });
      for (const label of ["Matched", "Amount differs", "Not found", "Not on worksheet", "Needs review"]) {
        await expect(bar.getByRole("listitem").filter({ hasText: label }).first()).toBeVisible();
      }
      await expect(rw(page, INV("MN0000101"))).toBeVisible();
      await page.getByRole("button", { name: "Issues only" }).click();
      await expect(page.getByRole("button", { name: "Issues only" })).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByRole("group", { name: INV("MN0000101") })).toHaveCount(0);
      await expect(rw(page, INV("MN0000102"))).toBeVisible();
      await page.getByRole("button", { name: "All", exact: true }).click();
      await expect(rw(page, INV("MN0000101"))).toBeVisible();
    });

    test("I7-AC-7: review controls sit on left lines only and keep their state", async ({ page }) => {
      await uploadAll(page);
      await openSide(page);
      const r = rw(page, INV("MN0000102"));
      await r.getByLabel("Reviewed").first().check();
      await expect(r.getByLabel("Reviewed").first()).toBeChecked();
      // The review control is inside the left cell (the first child of the row), never the right one.
      await expect(r.locator(":scope > div").nth(0).getByLabel("Reviewed").first()).toBeVisible();
      await expect(r.locator(":scope > div").nth(1).getByLabel("Reviewed")).toHaveCount(0);
      // Same flag in By check shows the same state.
      await page.getByRole("tab", { name: "By check" }).click();
      await expect(row(page, "AMOUNT_DIFFERS").first().getByLabel("Reviewed").first()).toBeChecked();
    });

    test("I7-AC-10: rows stack at 390px and sit side by side at 1280px, with no horizontal scroll", async ({ page }) => {
      await uploadAll(page);
      await openSide(page);
      const cells = rw(page, INV("MN0000101")).locator(":scope > div");
      const l = (await cells.nth(0).boundingBox())!;
      const r = (await cells.nth(1).boundingBox())!;
      if (width < 768) {
        expect(r.y).toBeGreaterThan(l.y + l.height - 4);
        expect(Math.abs(r.x - l.x)).toBeLessThan(4);
      } else {
        expect(r.x).toBeGreaterThan(l.x + l.width - 4);
        expect(Math.abs(r.y - l.y)).toBeLessThan(2);
        await expect(page.getByRole("heading", { level: 3, name: "Everything else for this store" })).toBeVisible();
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
      expect(overflow).toBe(false);
    });

    test("I7-AC-11: no axe violations on the Side by side tab", async ({ page }) => {
      await uploadAll(page);
      await openSide(page);
      await runAxe(page, "side by side");
      await cellBtns(rw(page, INV("MN0000101"))).first().click();
      await runAxe(page, "side by side, line selected");
    });

    // ---- Issue #8 acceptance tests (R-AC-n) ----
    test("R-AC-1: both cells of a row have the same top and height at 1280px", async ({ page }) => {
      test.skip(width < 768, "desktop only");
      await uploadAll(page);
      await openSide(page);
      for (const name of [INV("MN0000101"), INV("MN0000102"), INV("MN0000104"), /MN0000105/]) {
        const cells = rw(page, name).locator(":scope > div");
        const a = (await cells.nth(0).boundingBox())!;
        const b = (await cells.nth(1).boundingBox())!;
        expect(Math.abs(a.y - b.y), `top of ${name}`).toBeLessThanOrEqual(2);
        expect(Math.abs(a.height - b.height), `height of ${name}`).toBeLessThanOrEqual(2);
      }
    });

    test("R-AC-2: the same ID with differences stays one row with a flag per difference", async ({ page }) => {
      await uploadAll(page);
      await openSide(page);
      await expect(page.getByRole("group", { name: INV("MN0000102") })).toHaveCount(1);
      await expect(rw(page, INV("MN0000102"))).toContainText("Amount differs: $500.00 vs $520.00 (-$20.00)");
      await expect(page.getByRole("group", { name: INV("MN0000106") })).toHaveCount(1);
      await expect(rw(page, INV("MN0000106"))).toContainText("Date differs: 1/17 vs 1/16");
    });

    test("R-AC-3: a missing counterpart is a dashed placeholder with the reason, in both directions", async ({ page }) => {
      await uploadAll(page);
      await openSide(page);
      const right = rw(page, INV("MN0000104"));
      await expect(right).toContainText("No matching record");
      await expect(right).toContainText("No matching SCC invoice");
      const left = rw(page, /MN0000105/);
      await expect(left).toContainText("No matching record");
      await expect(left).toContainText("Not on this store's worksheet");
      await expect(page.getByText("No matching transfer record").first()).toBeVisible();
    });

    test("R-AC-4: Issues only keeps every row that is not Matched or Checked inside the worksheet", async ({ page }) => {
      await uploadAll(page);
      await openSide(page);
      await expect(page.getByRole("heading", { level: 4, name: /^Checked inside the worksheet/ })).toBeVisible();
      await page.getByRole("button", { name: "Issues only" }).click();
      await expect(page.locator('[data-row-status="matched"]')).toHaveCount(0);
      await expect(page.locator('[data-row-status="checked-inside-worksheet"]')).toHaveCount(0);
      await expect(page.getByRole("heading", { level: 4, name: /^Checked inside the worksheet/ })).toHaveCount(0);
      await expect(rw(page, INV("MN0000104"))).toBeVisible();
      await expect(rw(page, INV("MN0000102"))).toBeVisible();
    });

    test("R-AC-5: at 390px each row is a stacked card with 44px targets and no horizontal scroll", async ({ page }) => {
      test.skip(width >= 768, "mobile only");
      await uploadAll(page);
      await openSide(page);
      const cells = rw(page, INV("MN0000102")).locator(":scope > div");
      const a = (await cells.nth(0).boundingBox())!;
      const b = (await cells.nth(1).boundingBox())!;
      expect(b.y).toBeGreaterThan(a.y + a.height - 4);
      for (const btn of await cellBtns(rw(page, INV("MN0000102"))).all()) expect((await btn.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
      expect(overflow).toBe(false);
    });

    test("R-AC-6: no axe violations on the row view, with the correction form and a corrected row", async ({ page }) => {
      await uploadAll(page);
      await openSide(page);
      await runAxe(page, "rows");
      await page.getByRole("button", { name: "Issues only" }).click();
      await runAxe(page, "rows, issues only");
      await rw(page, INV("MN0000102")).getByRole("button", { name: /^Correct / }).first().click();
      await runAxe(page, "correction form open");
      await page.getByRole("button", { name: "Cancel" }).click();
      await page.getByRole("button", { name: "All", exact: true }).click();
      await correctAmount(page, INV("MN0000102"), "520", "Typo on the worksheet");
      await runAxe(page, "corrected row");
    });

    test("R-AC-7: a correction shows the original struck through, a Corrected badge, and re-matches the row", async ({ page }) => {
      await uploadAll(page);
      await openSide(page);
      await correctAmount(page, INV("MN0000102"), "520", "Typo on the worksheet");
      const r = rw(page, INV("MN0000102"));
      await expect(r.locator("s").first()).toContainText("$500.00");
      await expect(r.getByText("Corrected", { exact: true }).first()).toBeVisible();
      await expect(r).toHaveAttribute("data-corrected", "true");
      await expect(r).toHaveAttribute("data-row-status", "matched");
      // The reason is required.
      await rw(page, INV("MN0000106")).getByRole("button", { name: /^Correct / }).first().click();
      await page.getByRole("button", { name: "Save correction" }).click();
      await expect(page.getByRole("alert").filter({ hasText: "Give a reason" })).toBeVisible();
      await page.keyboard.press("Escape");
    });

    test("R-AC-8: a correction survives a reload", async ({ page }) => {
      await uploadAll(page);
      await openSide(page);
      await correctAmount(page, INV("MN0000102"), "520", "Typo on the worksheet");
      await expect(rw(page, INV("MN0000102"))).toHaveAttribute("data-corrected", "true");
      await page.waitForTimeout(500); // let the autosave finish
      await page.reload();
      await openSide(page);
      const r = rw(page, INV("MN0000102"));
      await expect(r).toHaveAttribute("data-corrected", "true");
      await expect(r.locator("s").first()).toContainText("$500.00");
    });

    test("R-AC-9: corrections and the log are part of JSON export and import", async ({ page }) => {
      page.on("dialog", (d) => void d.accept());
      await uploadAll(page);
      await openSide(page);
      await correctAmount(page, INV("MN0000102"), "520", "Typo on the worksheet");
      await page.getByRole("button", { name: /All stores/ }).click();
      const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export session (JSON)" }).click()]);
      const jsonPath = (await dl.path())!;
      expect(readFileSync(jsonPath, "utf8")).toContain("Typo on the worksheet");
      await page.getByRole("button", { name: "Delete all local data" }).click();
      await expect(page.getByText("No stores yet")).toBeVisible();
      await page.getByLabel("Import session (JSON)").setInputFiles(jsonPath);
      await expect(page.getByRole("button", { name: /^Store 1001/ })).toBeVisible();
      await page.getByText(/Corrections log \(whole session\)/).click();
      await expect(page.getByText("Reason: Typo on the worksheet")).toBeVisible();
      await openSide(page);
      await expect(rw(page, INV("MN0000102"))).toHaveAttribute("data-corrected", "true");
    });

    test("R-AC-10: undo removes the correction and the row is re-matched", async ({ page }) => {
      await uploadAll(page);
      await openSide(page);
      await correctAmount(page, INV("MN0000102"), "520", "Typo on the worksheet");
      await expect(rw(page, INV("MN0000102"))).toHaveAttribute("data-row-status", "matched");
      await page.getByText(/^Corrections for store 1001/).click();
      await expect(page.getByText("Reason: Typo on the worksheet")).toBeVisible();
      await page.getByRole("button", { name: /^Undo/ }).first().click();
      const r = rw(page, INV("MN0000102"));
      await expect(r).toHaveAttribute("data-corrected", "false");
      await expect(r).toHaveAttribute("data-row-status", "mismatch");
      await expect(r).toContainText("Amount differs: $500.00 vs $520.00 (-$20.00)");
    });

    const correctInvoice = async (page: Page, name: RegExp, value: string) => {
      await rw(page, name).getByRole("button", { name: /^Correct / }).first().click();
      await page.getByLabel("What to correct").selectOption({ label: "ID / invoice number" });
      await page.getByLabel("Corrected value").fill(value);
      await page.getByLabel("Reason (required)").fill("Entered without letters");
      await page.getByRole("button", { name: "Save correction" }).click();
    };

    test("I-AC-1: an invoice entered without letters pairs on its number, shows PULSE 4.0, and the right cell keeps the full SCC id", async ({ page }) => {
      await uploadAll(page);
      await openSide(page);
      await correctInvoice(page, INV("MN0000101"), "0000101");
      const r = rw(page, INV("0000101"));
      await expect(r).toHaveAttribute("data-row-status", "matched");
      await expect(r.getByText("PULSE 4.0", { exact: true })).toBeVisible();
      await expect(r.getByText("Entered without letters (PULSE 4.0)").first()).toBeAttached();
      await expect(r).toContainText("MN0000101");
      await expect(r).not.toContainText("No matching");
    });

    test("I-AC-2: a different prefix still pairs and is flagged as an issue", async ({ page }) => {
      await uploadAll(page);
      await openSide(page);
      await correctInvoice(page, INV("MN0000101"), "MX0000101");
      const r = rw(page, INV("MX0000101"));
      await expect(r).toContainText("Prefix differs: MX vs MN");
      await expect(r).not.toHaveAttribute("data-row-status", "matched");
      await expect(r).not.toContainText("PULSE 4.0");
      await expect(r).not.toContainText("No matching");
    });

    test("R-AC-11: fixing a transfer on store 1001 changes store 1002's row and counts", async ({ page }) => {
      await uploadAll(page);
      // Store 1002 first: its sell line for 1001 does not agree with 1001's buy line (wrong sign).
      await openSide(page, /^Store 1002/);
      const theirs = rw(page, /Transfer out \(Sell\) with store 1001/);
      await expect(theirs).toHaveAttribute("data-row-status", "mismatch");
      const bar = page.getByRole("group", { name: "Side by side summary" }).getByRole("listitem").filter({ hasText: "Amount differs" });
      const before = (await bar.innerText()).trim();
      const leftBefore = await meterLeft(page, /Store 1002/);

      await page.getByRole("button", { name: /All stores/ }).click();
      await openSide(page, /^Store 1001/);
      await correctAmount(page, /Transfer in \(Buy\) with store 1002/, "40", "Entered with the wrong sign");

      await page.getByRole("button", { name: /All stores/ }).click();
      await openSide(page, /^Store 1002/);
      await expect(rw(page, /Transfer out \(Sell\) with store 1001/)).toHaveAttribute("data-row-status", "matched");
      expect((await bar.innerText()).trim()).not.toBe(before);
      expect((await meterLeft(page, /Store 1002/)).left).toBeLessThan(leftBefore.left);
    });

    test("R-AC-12: the progress meter shows issues left per store and overall, and drops as issues are handled", async ({ page }) => {
      await uploadAll(page);
      const overall = page.getByRole("progressbar", { name: /All stores/ });
      await expect(overall).toHaveAttribute("aria-valuemin", "0");
      const startAll = await meterLeft(page, /All stores/);
      await openSide(page);
      const bar = page.getByRole("progressbar", { name: /Store 1001/ });
      await expect(bar).toHaveAttribute("aria-valuemax", /^[1-9]/);
      await expect(bar).toHaveAttribute("aria-valuenow", /^\d+$/);
      const start = await meterLeft(page, /Store 1001/);
      expect(start.left).toBeGreaterThan(0);

      await rw(page, INV("MN0000104")).getByLabel("Reviewed").first().check();
      await expect.poll(async () => (await meterLeft(page, /Store 1001/)).left).toBeLessThan(start.left);
      const afterReview = (await meterLeft(page, /Store 1001/)).left;

      await correctAmount(page, INV("MN0000102"), "520", "Typo on the worksheet");
      await expect.poll(async () => (await meterLeft(page, /Store 1001/)).left).toBeLessThan(afterReview);

      await page.getByRole("button", { name: /All stores/ }).click();
      await expect.poll(async () => (await meterLeft(page, /All stores/)).left).toBeLessThan(startAll.left);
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
