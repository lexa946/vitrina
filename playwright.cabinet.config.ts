import { defineConfig, devices } from '@playwright/test'

const channel = process.env.VITRINA_BROWSER as 'chrome' | 'msedge' | undefined
export default defineConfig({
  testDir: './tests/cabinet', workers: 1, timeout: 90_000,
  use: { ...devices['Desktop Chrome'], channel, baseURL: 'http://localhost:5180',
    viewport: { width: 1440, height: 1000 }, trace: 'retain-on-failure' },
  webServer: [
    { command: 'npm --prefix server run probe', env: { CABINET_TEST_AUTH: '1' },
      url: 'http://127.0.0.1:5181/api/v1/session', reuseExistingServer: !process.env.CI },
    { command: 'npm run dev', env: { VITE_CABINET_TEST: '1' },
      url: 'http://localhost:5180', reuseExistingServer: !process.env.CI },
  ],
})
