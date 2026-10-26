import { defineConfig } from 'vitest/config'
import base from './vitest.config'

// 专项与默认全套共用连接前、库内身份及清理守卫，不另建隐式测试库。
export default defineConfig({
  ...base,
  test: { ...base.test, include: ['tests/judge-replica-writer.integration.test.ts'], maxWorkers: 1 },
})
