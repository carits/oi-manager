import path from 'node:path'
import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: __dirname, testMatch: 'layout.spec.ts', timeout: 90_000, workers: 1, retries: 0, forbidOnly: Boolean(process.env.CI),
  outputDir: path.resolve(__dirname, '../../test-results/workspace-matrix-ui/browser'),
  use: { baseURL: 'http://127.0.0.1:3195', headless: true, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  webServer: { command: 'node e2e/workspace-matrix-ui/server.mjs', cwd: path.resolve(__dirname, '../..'), url: 'http://127.0.0.1:3195', reuseExistingServer: false },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }, { name: 'firefox', use: { browserName: 'firefox' } }],
})
