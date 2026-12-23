import { defineConfig, devices } from '@playwright/test'

const channel = process.env.SKRINPAK_BROWSER as 'chrome' | 'msedge' | undefined
const runningCabinet = process.env.SKRINPAK_CABINET_BASE_URL
export default defineConfig({
  testDir: './tests/cabinet', workers: 1, timeout: 90_000,
  use: { ...devices['Desktop Chrome'], channel, baseURL: runningCabinet ?? 'http://localhost:5180',
    viewport: { width: 1440, height: 1000 }, trace: 'retain-on-failure' },
  webServer: runningCabinet ? undefined : [
    { command: 'node server/node_modules/tsx/dist/cli.mjs server/src/probe.ts', env: { CABINET_TEST_AUTH: '1', SKRINPAK_BIND_IP: '127.0.0.1', CABINET_HOST: '127.0.0.1' },
      url: 'http://127.0.0.1:5181/api/v1/session', reuseExistingServer: !process.env.CI },
    { command: 'node node_modules/vite/bin/vite.js', env: { VITE_CABINET_TEST: '1' },
      url: 'http://localhost:5180', reuseExistingServer: !process.env.CI },
  ],
})
