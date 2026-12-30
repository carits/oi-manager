import './scripts/lib/test-no-database'
import path from 'node:path'
import { defineConfig } from '@playwright/test'

const root = __dirname
const port = 3410
const resultsDir = path.join(root, 'test-results')

export default defineConfig({
  testDir: path.join(root, 'e2e/stress'),
  testMatch: 'blue-green-finalization.spec.ts',
  outputDir: path.join(resultsDir, 'blue-green-playwright'),
  fullyParallel: false,
  workers: 1,
  timeout: 180_000,
  expect: { timeout: 30_000 },
  reporter: [['list']],
  use: { baseURL: `http://127.0.0.1:${port}` },
})
