import { expect, test } from "@playwright/test";

// SMOKE-1: the home page loads and shows its heading
test("SMOKE-1: home page renders heading", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

// SMOKE-2: the health endpoint responds ok
test("SMOKE-2: /api/health returns ok", async ({ request }) => {
  const res = await request.get("/api/health");
  expect(res.status()).toBe(200);
  expect((await res.json()).status).toBe("ok");
});

// SMOKE-3: no horizontal scroll on mobile widths
test("SMOKE-3: page fits the viewport", async ({ page }) => {
  await page.goto("/");
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(overflow).toBe(false);
});
