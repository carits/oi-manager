import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { defineConfig } from './tests/no-database-config'
import base from './vitest.single-home.integration.config'

// 复用无数据库测试配置，单独核对专项文件目录。
const root = process.env.CLAIM_FAIRNESS_TEST_ROOT || fs.mkdtempSync(path.join(os.tmpdir(), 'oi-v3-claim-'))
if (process.env.TESTDATA_DIR && process.env.TESTDATA_DIR !== root) throw new Error('领取专项拒绝其他测试数据目录')
process.env.CLAIM_FAIRNESS_TEST_ROOT = root
process.env.TESTDATA_DIR = root
export default defineConfig({
  ...base,
  test: { ...base.test, include: ['tests/judge-claim-fairness.integration.test.ts'] },
})
