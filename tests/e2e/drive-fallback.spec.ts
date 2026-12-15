import path from "node:path";
import { expect, test } from "@playwright/test";

// I6-AC-15: this build has no NEXT_PUBLIC_GOOGLE_CLIENT_ID, so the app is manual-upload only and touches no Google origin.
test("I6-AC-15: without a client ID there is no sign-in, no Google request and no console error; manual upload works", async ({ page }) => {
  const google: string[] = [];
  const errors: string[] = [];
  page.on("request", (r) => /google/.test(new URL(r.url()).hostname) && google.push(r.url()));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto("/");
  await expect(page.getByText("Google sign-in isn't set up on this site")).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in with Google" })).toHaveCount(0);
  await expect(page.getByText("Active SCC source: Manual files")).toBeVisible();
  await page
    .getByRole("region", { name: "Worksheets" })
    .locator('input[type="file"]')
    .setInputFiles(path.resolve(__dirname, "../fixtures/generated/worksheet-1001.xlsx"));
  await expect(page.getByRole("button", { name: /Store 1001/ })).toBeVisible({ timeout: 60_000 });
  expect(google).toEqual([]);
  expect(errors).toEqual([]);
});
