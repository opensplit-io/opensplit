import { defineConfig, devices } from '@playwright/test';

/**
 * Browser tests for the core flows. They run against the local dev server
 * (web app + API Worker in one, http://localhost:5173). Passkeys use Chrome's
 * virtual authenticator, so no person or real device is needed.
 *
 * Run: pnpm --filter @opensplit/web e2e
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    // localhost, not 127.0.0.1: WebAuthn does not accept an IP address as the relying party.
    baseURL: 'http://localhost:5173',
    trace: 'retain-on-failure',
  },
  // The installed Google Chrome, so no separate browser download is needed.
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], channel: 'chrome' }, testIgnore: /mobile\.spec\.ts/ },
    { name: 'phone', use: { ...devices['Pixel 7'], channel: 'chrome' }, testMatch: /mobile\.spec\.ts/ },
  ],
  webServer: {
    command: 'pnpm dev',
    url: 'http://localhost:5173/api/health',
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
