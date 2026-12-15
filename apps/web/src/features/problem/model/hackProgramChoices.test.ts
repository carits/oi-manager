import { describe, expect, it } from 'vitest'
import { activeProgramChoices, onlyUnboundChoice } from './hackProgramChoices'

const active = { id: 7, lifecycleStatus: 'active', source: 'code' }
const program = {
  id: 1, kind: 'standard', name: 'C++17 标准程序', currentVersionId: '7',
  versions: [active], versionPageSize: 1, versionTotal: 1,
}
const choice = { id: '7', kind: 'standard', label: program.name, source: 'code' }

describe('Hack 程序选择', () => {
  it('按当前绑定查找后续页，界面只展示名称', async () => {
    const first = { ...program, versions: [{ ...active, id: 8 }], versionTotal: 2 }
    const choices = await activeProgramChoices(async (page, id) => {
      if (page === 1) return [first]
      expect(id).toBe(1)
      return [program]
    })
    expect(choices).toEqual([choice])
  })

  it('排除草稿和未启用程序', async () => {
    expect(await activeProgramChoices(async () => [
      { ...program, versions: [{ ...active, lifecycleStatus: 'draft' }] },
      { ...program, currentVersionId: null },
    ])).toEqual([])
  })

  it('仅为没有绑定和旧代码的空白项预选唯一候选', () => {
    expect(onlyUnboundChoice([choice], 'standard', null, '')).toBe('7')
    expect(onlyUnboundChoice([choice], 'standard', '3', '')).toBeUndefined()
    expect(onlyUnboundChoice([choice], 'standard', null, 'legacy')).toBeUndefined()
    expect(onlyUnboundChoice([choice], 'validator', null, '')).toBeUndefined()
    expect(onlyUnboundChoice([choice, { ...choice, id: '8' }], 'standard', null, '')).toBeUndefined()
  })
})
