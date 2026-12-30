import path from 'node:path'
import { defineConfig } from './tests/no-database-config'
export default defineConfig({
  resolve: { alias: { '@oi-manager/contracts': path.resolve(__dirname, 'tests/contextual-learning-contracts.ts') } },
  test: { environment: 'node', include: ['tests/contextual-learning-tags.test.ts'] },
})
