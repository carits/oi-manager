import path from 'node:path'
import { defineConfig } from 'vitest/config'
export default defineConfig({
  resolve: { alias: { '@oi-manager/contracts': path.resolve(__dirname, '../../packages/contracts/src/index.ts') } },
  test: {
    environment: 'node', fileParallelism: false, include: ['tests/assignment-learning.browser.ts'],
    setupFiles: ['./tests/setup-env.ts', './tests/setup.ts'], testTimeout: 300000, hookTimeout: 30000,
  },
})
