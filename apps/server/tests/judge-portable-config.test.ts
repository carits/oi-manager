import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { portableProblemConfig } from '../src/modules/judge/application/judge-portable-config'
const roots: string[] = []
afterEach(async () => { for (const root of roots.splice(0)) await fs.rm(root, { recursive: true, force: true }) })
describe('数据任务的程序源码快照', () => {
  it('源码资产转为 code 与 language，且不修改原配置', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'portable-judge-')); roots.push(root)
    await fs.writeFile(path.join(root, 'checker.cpp'), 'int main() { return 0; }')
    const config = { mode: 'acm', checker: { file: 'checker.cpp', lang: 'cpp17' } }
    const result = await portableProblemConfig(config, root)
    expect(result.checker).toEqual({ code: 'int main() { return 0; }', language: 'cpp17' })
    expect(config.checker.file).toBe('checker.cpp')
  })
  it('拒绝源目录之外的程序路径', async () => {
    await expect(portableProblemConfig({ checker: { file: '../secret' } }, '/tmp')).rejects.toThrow('JUDGE_ASSET_NAME_INVALID')
  })
  it('已有源码不需要文件系统资产', async () => {
    const result = await portableProblemConfig({ checker: { code: 'int main(){}', language: 'cpp17' } }, '/missing')
    expect(result.checker).toEqual({ code: 'int main(){}', language: 'cpp17' })
  })
})
