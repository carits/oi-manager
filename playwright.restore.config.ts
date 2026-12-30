import './scripts/lib/test-no-database'
import path from 'node:path'
import { defineConfig } from '@playwright/test'

const rootDir = __dirname
const resultsDir = path.join(rootDir, 'test-results', 'restore-audit')

export default defineConfig({
  testDir: './e2e/stress',
  testMatch: 'restored-backup-core.spec.ts',
  outputDir: path.join(resultsDir, 'playwright'),
  timeout: 5 * 60_000,
  expect: { timeout: 120_000 },
  workers: 1,
  retries: 0,
  reporter: [
    ['line'],
    ['json', { outputFile: path.join(resultsDir, 'playwright-results.json') }],
  ],
  use: {
    baseURL: 'http://127.0.0.1:3612',
    trace: 'retain-on-failure',
    screenshot: 'off',
    video: 'off',
  },
})
