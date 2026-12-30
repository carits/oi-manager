import path from 'node:path'
import { defineConfig } from './tests/no-database-config'
export default defineConfig({
  resolve: { alias: { '@carits/oi-manager-judge-protocol': path.resolve(__dirname, '../../packages/judge-protocol/src/index.ts') } },
  test: { environment: 'node', setupFiles: [], include: ['tests/judge-home-capacity.integration.test.ts', 'tests/judge-home-execution.integration.test.ts', 'tests/judge-dataset-references.integration.test.ts', 'tests/contest-home-readiness.integration.test.ts', 'tests/judge-node-management.integration.test.ts', 'tests/judge-writer-pg-crash.integration.test.ts'],
    fileParallelism: false, maxWorkers: 1, testTimeout: 30_000, hookTimeout: 30_000 },
})
