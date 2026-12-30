import { defineConfig } from './tests/no-database-config'
import base from './vitest.config'

// 专项与默认全套共用无数据库测试配置。
export default defineConfig({
  ...base,
  test: { ...base.test, include: ['tests/judge-replica-writer.integration.test.ts'], maxWorkers: 1 },
})
