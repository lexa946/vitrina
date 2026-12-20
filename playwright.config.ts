import { defineConfig, devices } from '@playwright/test'

const channel = process.env.SKRINPAK_BROWSER as 'chrome' | 'msedge' | undefined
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
    { command: 'node node_modules/vite/bin/vite.js preview --port 4173 --strictPort', url: 'http://localhost:4173', reuseExistingServer: false },
    { command: 'node node_modules/vite/bin/vite.js --port 4174 --strictPort', url: 'http://localhost:4174', reuseExistingServer: false },
    { command: 'node node_modules/vite/bin/vite.js --port 4175 --strictPort', url: 'http://localhost:4175',
      env: { VITE_CABINET_ENABLED: '1', VITE_CABINET_ORIGIN: 'http://localhost:4175' }, reuseExistingServer: false },
  ],
})
