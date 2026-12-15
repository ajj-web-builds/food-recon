import { expect, test } from "@playwright/test";

// AC-1: the home page loads and shows its heading
test("AC-1: home page renders heading", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

// AC-2: the health endpoint responds ok
test("AC-2: /api/health returns ok", async ({ request }) => {
  const res = await request.get("/api/health");
  expect(res.status()).toBe(200);
  expect((await res.json()).status).toBe("ok");
});

// AC-3: no horizontal scroll on mobile widths
test("AC-3: page fits the viewport", async ({ page }) => {
  await page.goto("/");
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(overflow).toBe(false);
});
