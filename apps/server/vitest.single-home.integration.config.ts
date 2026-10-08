import path from 'node:path'
import { defineConfig } from 'vitest/config'
const raw = process.env.TEST_DATABASE_URL
if (!raw) throw new Error('必须提供显式 TEST_DATABASE_URL')
const url = new URL(raw)
if (!['postgresql:', 'postgres:'].includes(url.protocol) || !['127.0.0.1', 'localhost'].includes(url.hostname)
  || url.pathname !== '/oi_manager_single_home_v3_test_20261008' || url.searchParams.get('schema') !== 'e2e') {
  throw new Error('只允许单归属 V3 独立本机测试库的 e2e schema')
}
process.env.DATABASE_URL = raw
process.env.NODE_ENV = 'test'
export default defineConfig({
  resolve: { alias: { '@carits/oi-manager-judge-protocol': path.resolve(__dirname, '../../packages/judge-protocol/src/index.ts') } },
  test: { environment: 'node', setupFiles: [], include: ['tests/judge-home-capacity.integration.test.ts', 'tests/judge-home-execution.integration.test.ts', 'tests/judge-dataset-references.integration.test.ts', 'tests/contest-home-readiness.integration.test.ts', 'tests/judge-node-management.integration.test.ts', 'tests/judge-writer-pg-crash.integration.test.ts'],
    fileParallelism: false, maxWorkers: 1, testTimeout: 30_000, hookTimeout: 30_000 },
})
