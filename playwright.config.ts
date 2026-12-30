import './scripts/lib/test-no-database'
import path from 'node:path'
import { defineConfig, devices } from '@playwright/test'

const rootDir = __dirname
const resultsDir = path.join(rootDir, 'test-results')
export default defineConfig({
  testDir: './e2e/tests',
  outputDir: path.join(resultsDir, 'playwright'),
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  forbidOnly: Boolean(process.env.CI),
  reporter: [
    ['line'],
    ['html', { outputFolder: path.join(resultsDir, 'playwright-report'), open: 'never' }],
    ['json', { outputFile: path.join(resultsDir, 'playwright-results.json') }],
    [path.join(rootDir, 'e2e/reporters/defect-reporter.ts')],
  ],
  use: {
    baseURL: 'http://127.0.0.1:3100',
    headless: true,
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    {
      name: 'setup',
      testMatch: /auth\.setup\.ts/,
    },
    {
      name: 'chromium-desktop',
      dependencies: ['setup'],
      testIgnore: /live\//,
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: 'chromium-compact',
      dependencies: ['setup'],
      grep: /@compact/,
      testIgnore: /live\//,
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 720 },
      },
    },
    {
      name: 'firefox-smoke',
      dependencies: ['setup'],
      grep: /@smoke/,
      testIgnore: /live\//,
      use: {
        ...devices['Desktop Firefox'],
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: 'firefox-chat',
      dependencies: ['setup'],
      testMatch: /direct-chat-flow\.spec\.ts/,
      grep: /@chat-release/,
      use: {
        ...devices['Desktop Firefox'],
        viewport: { width: 1440, height: 900 },
      },
    },
  ],
})
