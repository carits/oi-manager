import { describe, expect, it } from 'vitest'
import { clearSavedTrainingLocalDraft, readTrainingLocalDraft, writeTrainingLocalDraft, type TrainingLocalDraft } from './training-local-draft'

function storage() {
  const values = new Map<string, string>()
  return {
    values, getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) },
  }
}
const draft: TrainingLocalDraft = { code: 'print(3)', language: 'python3' }

describe('训练未保存草稿的持久恢复', () => {
  it('刷新后恢复代码和语言，不依赖编辑器是否仍挂载', () => {
    const disk = storage()
    writeTrainingLocalDraft(disk, '1:2:3:4', draft)
    expect(readTrainingLocalDraft(disk, '1:2:3:4')).toEqual(draft)
    const restored = readTrainingLocalDraft(disk, '1:2:3:4')!
    restored.code = 'print(4)'
    expect(readTrainingLocalDraft(disk, '1:2:3:4')).toEqual(draft)
  })
  it('账号、组织、训练和题目均隔离，不把空代码误判为没有草稿', () => {
    const disk = storage()
    writeTrainingLocalDraft(disk, '1:2:3:4', { ...draft, code: '' })
    for (const identity of ['9:2:3:4', '1:9:3:4', '1:2:9:4', '1:2:3:9', '']) expect(readTrainingLocalDraft(disk, identity)).toBeUndefined()
    expect(readTrainingLocalDraft(disk, '1:2:3:4')?.code).toBe('')
  })
  it('保存成功只清除对应版本，保留请求期间或另一标签页的新修改', () => {
    const disk = storage()
    writeTrainingLocalDraft(disk, '1:2:3:4', draft)
    const changed = { ...draft, code: 'print(4)' }
    writeTrainingLocalDraft(disk, '1:2:3:4', changed)
    clearSavedTrainingLocalDraft(disk, '1:2:3:4', draft)
    expect(readTrainingLocalDraft(disk, '1:2:3:4')).toEqual(changed)
    clearSavedTrainingLocalDraft(disk, '1:2:3:4', changed)
    expect(readTrainingLocalDraft(disk, '1:2:3:4')).toBeUndefined()
  })
  it('只修改语言也属于新草稿，旧保存回包不能清除', () => {
    const disk = storage()
    for (const changed of [{ ...draft, language: 'cpp17' }]) {
      writeTrainingLocalDraft(disk, '1:2:3:4', changed)
      clearSavedTrainingLocalDraft(disk, '1:2:3:4', draft)
      expect(readTrainingLocalDraft(disk, '1:2:3:4')).toEqual(changed)
    }
  })
  it('旧文件 IO 草稿保留代码和语言，但不再恢复文件配置', () => {
    const disk = storage()
    for (const io of [{ inputFilename: 'sum.in', outputFilename: 'sum.out' }, null, { inputFilename: 4 }]) {
      disk.values.set('training-local-draft:v1:1:2:3:4', JSON.stringify({ ...draft, io }))
      expect(readTrainingLocalDraft(disk, '1:2:3:4')).toEqual(draft)
    }
  })
  it('拒绝损坏或不完整记录；存储不可用时不阻断页面', () => {
    const disk = storage()
    for (const raw of ['{', 'null', '[]', '{"code":"x"}', JSON.stringify({ ...draft, language: 'FUTURE_INTERNAL_VALUE' })]) {
      disk.values.set('training-local-draft:v1:1:2:3:4', raw)
      expect(readTrainingLocalDraft(disk, '1:2:3:4')).toBeUndefined()
    }
    const broken = { getItem: () => { throw new Error('disabled') }, setItem: () => { throw new Error('full') }, removeItem: () => { throw new Error('disabled') } }
    expect(readTrainingLocalDraft(broken, '1:2:3:4')).toBeUndefined()
    expect(() => writeTrainingLocalDraft(broken, '1:2:3:4', draft)).not.toThrow()
    expect(() => clearSavedTrainingLocalDraft(broken, '1:2:3:4', draft)).not.toThrow()
    expect(() => writeTrainingLocalDraft(undefined, '1:2:3:4', draft)).not.toThrow()
  })
})
