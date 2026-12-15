import { defineConfig, devices } from '@playwright/test'

// Browser smoke tests against the production build. Every /api/v1 call is
// answered by e2e/support/mock-api.ts, so no backend or database is needed.
// Run `pnpm build` first; `pnpm test:e2e` serves dist/ with vite preview.
const port = Number(process.env.E2E_PORT || 4179)

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: `http://localhost:${port}`,
    trace: 'off',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: `pnpm exec vite preview --port ${port} --strictPort`,
    url: `http://localhost:${port}`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
})
