import './scripts/lib/test-no-database'
import path from 'node:path'
import { defineConfig } from '@playwright/test'

const rootDir = __dirname
const resultsDir = path.join(rootDir, 'test-results')

export default defineConfig({
  testDir: './e2e/stress', testMatch: 'infrastructure-faults.spec.ts',
  outputDir: path.join(resultsDir, 'fault-playwright'),
  timeout: 4 * 60_000, expect: { timeout: 90_000 }, workers: 1, retries: 0,
  reporter: [['line']],
  use: { baseURL: 'http://127.0.0.1:3512', trace: 'off', screenshot: 'off', video: 'off' },
})
