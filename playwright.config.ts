import { defineConfig, devices } from "@playwright/test";

const port = 3000;
// The Google tests need a build with dummy NEXT_PUBLIC_* values (they are inlined at build time). That build goes to its
// own folder and server so the normal build, which has no Google settings, stays the fallback test target.
const googlePort = 3001;
const googleEnv = {
  NEXT_PUBLIC_GOOGLE_CLIENT_ID: "dummy-client-id.apps.googleusercontent.com",
  NEXT_PUBLIC_SCC_FOLDER_ID: "folder-synthetic-1001",
  NEXT_DIST_DIR: ".next-google",
};

export default defineConfig({
  testDir: "./tests/e2e",
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: { baseURL: `http://localhost:${port}`, trace: "retain-on-failure" },
  projects: [
    { name: "mobile", testIgnore: /google\.spec\.ts/, use: { ...devices["Pixel 7"] } },
    { name: "desktop", testIgnore: /google\.spec\.ts/, use: { ...devices["Desktop Chrome"] } },
    {
      name: "google-mobile",
      testMatch: /google\.spec\.ts/,
      use: { ...devices["Pixel 7"], baseURL: `http://localhost:${googlePort}` },
    },
    {
      name: "google-desktop",
      testMatch: /google\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], baseURL: `http://localhost:${googlePort}` },
    },
  ],
  webServer: [
    // Run the production build: npm run build first.
    {
      command: "npm run start",
      url: `http://localhost:${port}/api/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command: `npx next build && npx next start -p ${googlePort}`,
      env: { ...googleEnv, PORT: String(googlePort) },
      url: `http://localhost:${googlePort}/api/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 300_000,
    },
  ],
});
