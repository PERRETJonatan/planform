import { defineConfig } from '@playwright/test';

// Uses a system Chromium when PW_CHROMIUM is set (no browser download needed),
// otherwise Playwright's own (run `npx playwright install chromium` once).
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  use: {
    baseURL: 'http://localhost:4319',
    viewport: { width: 1440, height: 900 },
    launchOptions: process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {},
  },
  webServer: { command: 'node node_modules/vite/bin/vite.js --port 4319 --strictPort --bypass-lock', port: 4319, reuseExistingServer: true },
});
