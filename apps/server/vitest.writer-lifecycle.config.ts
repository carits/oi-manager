import path from 'node:path'
import { defineConfig } from './tests/no-database-config'
export default defineConfig({
  resolve: { alias: {
    '@carits/oi-manager-judge-protocol': path.resolve(__dirname, '../../packages/judge-protocol/src/index.ts'),
    '@oi-manager/contracts': path.resolve(__dirname, '../../packages/contracts/src/index.ts'),
  } },
  // 无 DB setup；专项只执行模拟 DB 与真实临时目录的 Writer 用例。
  test: { environment: 'node', setupFiles: [], include: ['tests/problem-writer-lifecycle-unit.test.ts'], testTimeout: 30_000 },
})
