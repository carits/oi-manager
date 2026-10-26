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
const draft: TrainingLocalDraft = { code: 'print(3)', language: 'python3', io: { inputFilename: 'sum.in', outputFilename: 'sum.out' } }

describe('训练未保存草稿的持久恢复', () => {
  it('刷新后同时恢复代码、语言和文件 IO，不依赖编辑器是否仍挂载', () => {
    const disk = storage()
    writeTrainingLocalDraft(disk, '1:2:3:4', draft)
    expect(readTrainingLocalDraft(disk, '1:2:3:4')).toEqual(draft)
    const restored = readTrainingLocalDraft(disk, '1:2:3:4')!
    restored.io.inputFilename = 'changed.in'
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
  it('只修改语言或 IO 也属于新草稿，旧保存回包不能清除', () => {
    const disk = storage()
    for (const changed of [{ ...draft, language: 'cpp17' }, { ...draft, io: { ...draft.io, inputFilename: '' } }]) {
      writeTrainingLocalDraft(disk, '1:2:3:4', changed)
      clearSavedTrainingLocalDraft(disk, '1:2:3:4', draft)
      expect(readTrainingLocalDraft(disk, '1:2:3:4')).toEqual(changed)
    }
  })
  it('拒绝损坏或不完整记录；存储不可用时不阻断页面', () => {
    const disk = storage()
    for (const raw of ['{', 'null', '[]', '{"code":"x"}', JSON.stringify({ ...draft, language: 'FUTURE_INTERNAL_VALUE' }), JSON.stringify({ ...draft, io: { inputFilename: 4, outputFilename: null } })]) {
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
