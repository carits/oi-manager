import path from 'node:path'
import { defineConfig } from './tests/no-database-config'
export default defineConfig({
  resolve: { alias: { '@carits/oi-manager-judge-protocol': path.resolve(__dirname, '../../packages/judge-protocol/src/index.ts') } },
  test: { environment: 'node', setupFiles: [], include: ['tests/judge-home-capacity-policy.test.ts', 'tests/judge-node-auth-policy.test.ts', 'tests/judge-physical-inventory.test.ts', 'tests/judge-task-pin-recovery.test.ts'] },
})
