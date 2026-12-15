import { defineConfig, devices } from "@playwright/test";

const baseURL = "http://127.0.0.1:3100";

export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  expect: { timeout: 8_000 },
  fullyParallel: true,
  workers: 2,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  use: { baseURL, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [
    {
      name: "desktop",
      use: {
        ...devices["Desktop Chrome"],
        channel: process.env.CI ? undefined : "msedge",
      },
    },
    {
      name: "mobile",
      use: {
        ...devices["Pixel 7"],
        channel: process.env.CI ? undefined : "msedge",
      },
    },
  ],
  webServer: {
    command: "node node_modules/next/dist/bin/next start -p 3100",
    url: baseURL,
    // The gate must test its own fresh build, never a server already on the port.
    reuseExistingServer: !process.env.CI && !process.env.AI_WORKFLOW_ACTIVE,
    timeout: 120_000,
    env: {
      // Browser tests use the built-in local content, never a real project.
      FIREBASE_SERVICE_ACCOUNT: "",
      RESEND_API_KEY: "test-only-never-send",
      CONTACT_FROM_EMAIL: "sender@example.test",
      CONTACT_TO_EMAIL: "owner@example.test",
    },
  },
});
