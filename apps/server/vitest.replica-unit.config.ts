import { defineConfig } from 'vitest/config'
export default defineConfig({ test: { environment: 'node', setupFiles: [], include: ['tests/judge-data-replica-unit.test.ts', 'tests/judge-portable-config.test.ts'], fileParallelism: false } })
