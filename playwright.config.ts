import { defineConfig, devices } from '@playwright/test'

const channel = process.env.VITRINA_BROWSER as 'chrome' | 'msedge' | undefined
export default defineConfig({
  testDir: './tests/browser',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  use: {
    ...devices['Desktop Chrome'],
    viewport: { width: 1440, height: 1000 },
    baseURL: 'http://localhost:4173',
    channel,
    trace: 'retain-on-failure',
  },
  webServer: [
    { command: 'npm run preview -- --port 4173 --strictPort', url: 'http://localhost:4173', reuseExistingServer: false },
    { command: 'npm run dev -- --port 4174 --strictPort', url: 'http://localhost:4174', reuseExistingServer: false },
  ],
})
