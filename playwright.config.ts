import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 30_000,
  retries: 0,
  fullyParallel: false,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:3000",
    headless: true,
    trace: "retain-on-failure",
  },
  webServer: {
    command: "npm run start",
    url: "http://127.0.0.1:3000/api/health",
    reuseExistingServer: true,
    timeout: 60_000,
    env: {
      ...process.env,
      OPS_API_KEY:
        process.env.OPS_API_KEY ?? "playwright-e2e-ops-key-123456",
      ENABLE_EVAL_ENDPOINTS: "true",
    },
  },
});
