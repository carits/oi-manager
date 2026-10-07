import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { defineConfig } from 'vitest/config'

const raw = process.env.TEST_DATABASE_URL
if (!raw) throw new Error('必须显式设置 TEST_DATABASE_URL，禁止使用正式环境连接')
const url = new URL(raw)
if (!['postgresql:', 'postgres:'].includes(url.protocol) || !['127.0.0.1', 'localhost'].includes(url.hostname) ||
    url.pathname !== '/oi_replica_v2_tests_20261008' || url.searchParams.get('schema') !== 'e2e') {
  throw new Error('集成测试只允许本机 oi_replica_v2_tests_20261008 的 e2e schema')
}
const testdataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'oi-replica-v2-writer-'))
process.env.DATABASE_URL = raw
process.env.NODE_ENV = 'test'
process.env.JUDGE_DATA_MODE = 'replicated'
process.env.JUDGE_REPLICA_STATUS_STALE_SECONDS = '180'
process.env.TESTDATA_DIR = testdataRoot
process.env.REPLICA_WRITER_TEST_ROOT = testdataRoot

export default defineConfig({
  resolve: {
    alias: {
      '@oi-manager/contracts': path.resolve(__dirname, '../../packages/contracts/src/index.ts'),
      '@carits/oi-manager-judge-protocol': path.resolve(__dirname, '../../packages/judge-protocol/src/index.ts'),
    },
  },
  test: {
    environment: 'node', setupFiles: [],
    include: ['tests/judge-replica-writer.integration.test.ts'],
    fileParallelism: false, maxWorkers: 1, testTimeout: 30_000, hookTimeout: 30_000,
  },
})
