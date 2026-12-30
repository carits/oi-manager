import path from 'node:path'
import { defineConfig } from './tests/no-database-config'
export default defineConfig({
  resolve: { alias: { '@oi-manager/contracts': path.resolve(__dirname, '../../packages/contracts/src/index.ts') } },
  test: { environment: 'node', fileParallelism: false, testTimeout: 30000,
    env: { TESTDATA_DIR: path.resolve(__dirname, 'test-results/collaboration-data') },
    include: ['tests/problem-collaboration-postgres.test.ts'],
  },
})
