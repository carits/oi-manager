import { defineConfig } from 'vitest/config'
export default defineConfig({ test: { environment: 'node', include: ['tests/ops-node.test.ts'], fileParallelism: false, testTimeout: 10000 } })
