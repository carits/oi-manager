import path from 'node:path'
import { defineConfig } from './tests/no-database-config'
export default defineConfig({
  resolve: { alias: { '@oi-manager/contracts': path.resolve(__dirname, '../../packages/contracts/src/index.ts') } },
  test: { environment: 'node', fileParallelism: false, include: ['tests/problem-contributor-access-unit.test.ts', 'tests/problem-tags-auto-unit.test.ts', 'tests/problem-tags-conservative-unit.test.ts', 'tests/contribution-task-unit.test.ts', 'tests/contextual-learning-tags.test.ts', 'tests/contribution-organization-unit.test.ts'] },
})
