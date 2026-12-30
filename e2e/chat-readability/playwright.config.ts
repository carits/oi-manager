import '../../scripts/lib/test-no-database'
import path from 'node:path'
import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: __dirname, testMatch: '*.spec.ts', timeout: 30_000, workers: 1,
  retries: 0, forbidOnly: Boolean(process.env.CI),
  outputDir: path.resolve(__dirname, '../../test-results/chat-readability/browser'),
  reporter: [['line'], ['json', { outputFile: path.resolve(__dirname, '../../test-results/chat-readability/results.json') }]],
  use: { baseURL: 'http://127.0.0.1:3197', headless: true, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  webServer: { command: 'node e2e/chat-readability/server.mjs', cwd: path.resolve(__dirname, '../..'), url: 'http://127.0.0.1:3197', reuseExistingServer: false },
  projects: [
    { name: 'desktop', use: { browserName: 'chromium', viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', use: { browserName: 'chromium', viewport: { width: 390, height: 844 } } },
  ],
})
