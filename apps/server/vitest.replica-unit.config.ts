import { defineConfig } from 'vitest/config'
export default defineConfig({ test: { environment: 'node', setupFiles: [], include: ['tests/judge-data-replica-unit.test.ts', 'tests/judge-portable-config.test.ts', 'tests/contest-home-capacity.test.ts', 'tests/judge-node-management.service.test.ts', 'tests/judge-infrastructure-routes.test.ts'], fileParallelism: false } })
