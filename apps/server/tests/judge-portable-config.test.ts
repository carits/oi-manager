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
  it('物化槽中的交互器文件在每次快照中固定当时的源码', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'portable-interactor-'))
    roots.push(root)
    const file = path.join(root, 'interactor.cpp')
    const config = { type: 'interactive', interactor: 'interactor.cpp' }
    await fs.writeFile(file, 'int main() { return 0; }')
    const first = await portableProblemConfig(config, root)
    await fs.writeFile(file, 'int main() { return 1; }')
    const second = await portableProblemConfig(config, root)
    expect(first.interactor).toEqual({ code: 'int main() { return 0; }', language: 'cpp17' })
    expect(second.interactor).toEqual({ code: 'int main() { return 1; }', language: 'cpp17' })
    expect(config.interactor).toBe('interactor.cpp')
  })
  it('从物化槽固定提交辅助文件的原始文本，保留换行与 BOM', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'portable-submission-assets-'))
    roots.push(root)
    const dict = path.join(root, 'dict.txt')
    const config = { user_extra_files: ['dict.txt'], cases: [{ input: '1.in', output: '1.out' }] }
    const original = '\uFEFFAARON\r\nGREG\r\n'
    await fs.writeFile(dict, original)
    const first = await portableProblemConfig(config, root)
    await fs.writeFile(dict, 'ABBY\n')
    const second = await portableProblemConfig(config, root)
    expect(first.user_extra_files).toEqual({ 'dict.txt': original })
    expect(second.user_extra_files).toEqual({ 'dict.txt': 'ABBY\n' })
    expect(config.user_extra_files).toEqual(['dict.txt'])
  })

  it('允许已捕获的提交辅助文件内容独立于数据路径使用', async () => {
    const files = { 'dict.txt': 'GREG\n' }
    expect((await portableProblemConfig({ user_extra_files: files }, '/missing')).user_extra_files).toEqual(files)
  })

  it.each(['../dict.txt', '1.out', 'checker.cpp'])('拒绝不能作为提交辅助文件的名称 %s', async name => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'portable-reserved-assets-'))
    roots.push(root)
    const config = { checker: 'checker.cpp', cases: [{ input: '1.in', output: '1.out' }], user_extra_files: [name] }
    await expect(portableProblemConfig(config, root)).rejects.toThrow('JUDGE_SUBMISSION_ASSET_NAME_INVALID')
  })

  it('拒绝目录和超过上限的辅助文件', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'portable-invalid-assets-'))
    roots.push(root)
    await fs.mkdir(path.join(root, 'directory.txt'))
    await fs.writeFile(path.join(root, 'large.txt'), Buffer.alloc(1024 * 1024 + 1))
    await expect(portableProblemConfig({ user_extra_files: ['directory.txt'] }, root)).rejects.toThrow('JUDGE_SUBMISSION_ASSET_NOT_REGULAR')
    await expect(portableProblemConfig({ user_extra_files: ['large.txt'] }, root)).rejects.toThrow('JUDGE_SUBMISSION_ASSET_TOO_LARGE')
  })
})
