import path from 'node:path'
import { defineConfig } from './tests/no-database-config'
export default defineConfig({
  resolve: { alias: { '@oi-manager/contracts': path.resolve(__dirname, '../../packages/contracts/src/index.ts') } },
  test: { environment: 'node', include: ['tests/problem-difficulty*.test.ts'], exclude: ['tests/*-db.test.ts'] },
})
