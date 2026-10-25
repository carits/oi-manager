import path from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { alias: { '@oi-manager/contracts': path.resolve(__dirname, '../../packages/contracts/src/index.ts') } },
  test: {
    globals: true,
    environment: 'node',
    include: [
      'tests/assignment-grading.test.ts',
      'tests/file-upload-errors.test.ts',
      'tests/solution-similarity.test.ts',
      'tests/contest-scoring-rules.test.ts',
      'tests/contest-numeric-id.test.ts',
      'tests/user-numeric-id.test.ts',
      'tests/authorization-boundary.test.ts',
      'tests/api-contract-layer.test.ts',
      'tests/resource-id-response-contracts.test.ts',
      'tests/contest-submission-avatar.test.ts',
      'tests/problem-judge-readiness-unit.test.ts',
      'tests/problem-sources-unit.test.ts',
      'tests/problem-tags-view-unit.test.ts',
      'tests/problem-tags-auto-unit.test.ts',
      'tests/problem-tags-conservative-unit.test.ts',
      'tests/problem-contributor-access-unit.test.ts',
      'tests/contribution-organization-unit.test.ts',
      'tests/contextual-learning-tags.test.ts',
      'tests/problem-tags.test.ts',
      'tests/problem-tag-filter-unit.test.ts',
      'tests/problem-ai-recovery-unit.test.ts',
      'tests/contribution-task-unit.test.ts',
      'tests/runtime-identity-unit.test.ts',
      'tests/health-runtime-identity-unit.test.ts',
      'tests/cron-drain-unit.test.ts',
      'tests/ybt-adapter.test.ts',
      'tests/oj-adapters-registry.test.ts',
    ],
  },
})
