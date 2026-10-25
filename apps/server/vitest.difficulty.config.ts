import path from 'node:path'
import { defineConfig } from 'vitest/config'
export default defineConfig({
  resolve: { alias: { '@oi-manager/contracts': path.resolve(__dirname, '../../packages/contracts/src/index.ts') } },
  test: { environment: 'node', include: ['tests/problem-difficulty*.test.ts'], exclude: ['tests/*-db.test.ts'] },
})
