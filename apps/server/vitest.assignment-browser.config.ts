import path from 'node:path'
import { defineConfig } from './tests/no-database-config'
export default defineConfig({
  resolve: { alias: { '@oi-manager/contracts': path.resolve(__dirname, '../../packages/contracts/src/index.ts') } },
  test: {
    environment: 'node', fileParallelism: false, include: ['tests/assignment-learning.browser.ts'],
    setupFiles: ['./tests/setup-env.ts'], testTimeout: 300000, hookTimeout: 30000,
  },
})
