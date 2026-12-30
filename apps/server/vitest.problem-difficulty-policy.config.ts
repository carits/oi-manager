import path from 'node:path'
import { defineConfig } from './tests/no-database-config'

export default defineConfig({
  resolve: { alias: { '@oi-manager/contracts': path.resolve(__dirname, '../../packages/contracts/src/index.ts') } },
  test: {
    environment: 'node',
    include: ['tests/problem-difficulty-policy.test.ts', 'tests/problem-selection-local.test.ts'],
    setupFiles: [],
    fileParallelism: false,
    maxWorkers: 1,
  },
})
