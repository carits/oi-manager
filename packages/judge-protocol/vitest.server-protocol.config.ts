import path from 'node:path'
import { defineConfig } from '../../apps/server/tests/no-database-config'

// 仅验证注册和心跳，避免加载 Server 默认数据库初始化。
export default defineConfig({
  root: path.resolve(__dirname, '../../apps/server'),
  resolve: { alias: { '@oi-manager/contracts': path.resolve(__dirname, '../contracts/src/index.ts') } },
  test: {
    environment: 'node',
    include: ['tests/judge-registration.test.ts', 'tests/judge-protocol.test.ts'],
    fileParallelism: false,
    testTimeout: 15000,
    hookTimeout: 15000,
  },
})
