import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { defineConfig } from 'vitest/config'
import base from './vitest.single-home.integration.config'

// 复用精确隔离数据库校验；独立入口不把新夹具的目录要求混入其他套件。
const root = process.env.CLAIM_FAIRNESS_TEST_ROOT || fs.mkdtempSync(path.join(os.tmpdir(), 'oi-v3-claim-'))
if (process.env.TESTDATA_DIR && process.env.TESTDATA_DIR !== root) throw new Error('领取专项拒绝其他测试数据目录')
process.env.CLAIM_FAIRNESS_TEST_ROOT = root
process.env.TESTDATA_DIR = root
export default defineConfig({
  ...base,
  test: { ...base.test, include: ['tests/judge-claim-fairness.integration.test.ts'] },
})
