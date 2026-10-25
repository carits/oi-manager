import path from 'node:path'
import { defineConfig } from 'vitest/config'
export default defineConfig({
  resolve: { alias: { '@oi-manager/contracts': path.resolve(__dirname, '../../packages/contracts/src/index.ts') } },
  test: {
    environment: 'node', fileParallelism: false,
    include: ['tests/personal-learning.browser.ts', 'tests/training-learning.browser.ts', 'tests/contribution-boundaries.browser.ts', 'tests/problem-difficulty.browser.ts'],
    setupFiles: ['./tests/setup-env.ts', './tests/setup.ts'],
    testTimeout: 180000, hookTimeout: 30000,
  },
})
