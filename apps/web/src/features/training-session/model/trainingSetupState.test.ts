import { describe, expect, it } from 'vitest'
import type { SelectedProblemReference } from '@/features/problem-selection'
import {
  addTrainingGroup,
  buildTrainingGroupPayload,
  initialTrainingGroups,
  moveTrainingGroupParticipants,
  reconcileTrainingGroupParticipants,
  referencesForTrainingGroup,
  replaceTrainingGroupProblems,
  validateTrainingGroups,
} from './trainingSetupState'

const reference = (id: string, alias?: string): SelectedProblemReference => ({
  problem: { id, platform: 'carits', problemId: id, title: `题目 ${id}` } as SelectedProblemReference['problem'],
  alias,
})

describe('training setup grouping state', () => {
  it('starts with one group and reconciles additions and removals into it', () => {
    const initial = initialTrainingGroups(['u1', 'u2'])
    expect(initial).toHaveLength(1)
    expect(initial[0]).toMatchObject({ name: '全班', userIds: ['u1', 'u2'] })
    const added = reconcileTrainingGroupParticipants(initial, ['u1', 'u2', 'u3'])
    expect(added[0].userIds).toEqual(['u1', 'u2', 'u3'])
    const removed = reconcileTrainingGroupParticipants(added, ['u2', 'u3'])
    expect(removed[0].userIds).toEqual(['u2', 'u3'])
  })

  it('moves each selected student to exactly one destination group', () => {
    const first = { ...initialTrainingGroups(['u1', 'u2'])[0], problemIds: ['p1'] }
    const groups = addTrainingGroup([first])
    const moved = moveTrainingGroupParticipants(groups, ['u2'], groups[1].clientKey)
    expect(moved[0].userIds).toEqual(['u1'])
    expect(moved[1]).toMatchObject({ userIds: ['u2'], problemIds: ['p1'] })
  })

  it('keeps one training-level alias for a problem shared by groups', () => {
    const first = { ...initialTrainingGroups(['u1'])[0], problemIds: ['p1'] }
    const groups = [{ ...first }, { ...addTrainingGroup([first])[1], userIds: ['u2'] }]
    const catalog = { p1: { problem: reference('p1', '旧别名').problem, alias: '旧别名' } }
    const replaced = replaceTrainingGroupProblems(groups, catalog, groups[0].clientKey, [reference('p1', '统一别名')])
    expect(referencesForTrainingGroup(replaced.groups[1], replaced.catalog)[0].alias).toBe('统一别名')
  })

  it('builds a stable deduplicated union while preserving each group order', () => {
    const first = { ...initialTrainingGroups(['u1'])[0], name: '基础组', problemIds: ['p1', 'p2'] }
    const second = { ...addTrainingGroup([first])[1], name: '提高组', userIds: ['u2'], problemIds: ['p2', 'p3'] }
    const payload = buildTrainingGroupPayload([first, second], {
      p1: { problem: reference('p1', 'A').problem, alias: 'A' },
      p2: { problem: reference('p2').problem },
      p3: { problem: reference('p3', 'C').problem, alias: 'C' },
    })
    expect(payload.problems).toEqual([
      { problemId: 'p1', alias: 'A' },
      { problemId: 'p2', alias: null },
      { problemId: 'p3', alias: 'C' },
    ])
    expect(payload.grouping.groups.map(group => group.problemIds)).toEqual([['p1', 'p2'], ['p2', 'p3']])
  })

  it('ignores empty groups but rejects missing names, topics and assignments', () => {
    const first = { ...initialTrainingGroups(['u1'])[0], problemIds: ['p1'] }
    const empty = addTrainingGroup([first])[1]
    expect(validateTrainingGroups([first, empty], ['u1'], {})).toBe('')
    expect(validateTrainingGroups([{ ...first, name: '' }], ['u1'], {})).toContain('名称')
    expect(validateTrainingGroups([{ ...first, problemIds: [] }], ['u1'], {})).toContain('第一轮题目')
    expect(validateTrainingGroups([first], ['u1', 'u2'], {})).toContain('每名参加学生')
    expect(validateTrainingGroups([first], ['u1'], { [first.clientKey]: true })).toContain('完成')
  })
})
