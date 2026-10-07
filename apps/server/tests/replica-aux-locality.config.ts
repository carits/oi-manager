import { defineConfig } from 'vitest/config'

// 独立模拟领取流程，不加载数据库 setup，不与主代理的 schema 演练共用资源。
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/replica-aux-locality.test.ts'],
    fileParallelism: false,
  },
})
