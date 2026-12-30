import './scripts/lib/test-no-database'
import path from 'node:path'
import { defineConfig } from '@playwright/test'

const rootDir = __dirname
const resultsDir = path.join(rootDir, 'test-results')

export default defineConfig({
  testDir: './e2e/stress',
  outputDir: path.join(resultsDir, 'stress-playwright'),
  timeout: 15 * 60_000,
  expect: { timeout: 15_000 },
  workers: 1,
  retries: 0,
  reporter: [['line']],
  use: {
    baseURL: 'http://127.0.0.1:3112',
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
})
