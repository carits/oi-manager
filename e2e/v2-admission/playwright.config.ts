import '../../scripts/lib/test-no-database'
import path from 'node:path'
import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: __dirname, testMatch: 'admission.spec.ts', timeout: 30_000, workers: 1, retries: 0,
  outputDir: path.resolve(__dirname, '../../test-results/v2-admission'),
  use: { baseURL: 'http://127.0.0.1:3197', headless: true, trace: 'off' },
  webServer: { command: 'node e2e/v2-admission/server.mjs', cwd: path.resolve(__dirname, '../..'), url: 'http://127.0.0.1:3197', reuseExistingServer: false },
  projects: ['chromium', 'firefox'].flatMap(browserName => [1440, 390].map(width => ({ name: `${browserName}-${width}`, use: { browserName: browserName as 'chromium' | 'firefox', viewport: { width, height: 900 } } }))),
})
