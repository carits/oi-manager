import path from 'node:path'
import { defineConfig } from './tests/no-database-config'

// 专项纯单元测试不加载全局数据库清理，不连接共享业务库。
export default defineConfig({
  root: path.resolve(__dirname, '../..'),
  resolve: { alias: {
    '@oi-manager/contracts': path.resolve(__dirname, 'tests/helpers/problem-tags-admin-contracts.ts'),
    '@': path.resolve(__dirname, '../web/src'),
  } },
  test: {
    environment: 'node', fileParallelism: false,
    include: ['apps/server/tests/problem-tags-admin*.test.ts', 'apps/web/src/features/problem-tags-admin/**/*.test.ts'],
  },
})
