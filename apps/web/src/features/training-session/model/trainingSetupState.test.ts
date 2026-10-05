import { describe, expect, it } from 'vitest'
import type { SelectedProblemReference } from '@/features/problem-selection'
import {
  addTrainingGroup,
  buildTrainingStagePayload,
  initialTrainingGroups,
  moveTrainingGroupParticipants,
  reconcileTrainingGroupParticipants,
  referencesForTrainingGroup,
  replaceTrainingGroupProblems,
  validateTrainingGroups,
  type TrainingSetupParticipant,
} from './trainingSetupState'

const participant = (userId: string, action: TrainingSetupParticipant['action'] = 'DIRECT'): TrainingSetupParticipant => ({
  userId,
  displayName: `学生 ${userId}`,
  username: userId,
  avatar: null,
  className: null,
  teamNames: [],
  action,
})

const reference = (id: string, alias?: string): SelectedProblemReference => ({
  problem: { id, platform: 'carits', problemId: id, title: `题目 ${id}` } as SelectedProblemReference['problem'],
  alias,
})

describe('training stage grouping state', () => {
  it('creates one group after selection and reconciles all additions and removals into it', () => {
    expect(initialTrainingGroups([])).toEqual([])

    const initial = initialTrainingGroups([participant('u1'), participant('u2')])
    expect(initial).toHaveLength(1)
    expect(initial[0].name).toBe('第 1 组')
    expect(initial[0].members.map(item => item.userId)).toEqual(['u1', 'u2'])
    const added = reconcileTrainingGroupParticipants(initial, [participant('u1'), participant('u2'), participant('u3')])
    expect(added[0].members.map(item => item.userId)).toEqual(['u1', 'u2', 'u3'])
    const removed = reconcileTrainingGroupParticipants(added, [participant('u2'), participant('u3')])
    expect(removed[0].members.map(item => item.userId)).toEqual(['u2', 'u3'])
  })

  it('moves each selected student to exactly one destination group', () => {
    const first = { ...initialTrainingGroups([participant('u1'), participant('u2')])[0], problemIds: ['p1'] }
    const groups = addTrainingGroup([first])
    const moved = moveTrainingGroupParticipants(groups, ['u2'], groups[1].clientKey)
    expect(moved[0].members.map(item => item.userId)).toEqual(['u1'])
    expect(moved[1].members.map(item => item.userId)).toEqual(['u2'])
    expect(moved[1].problemIds).toEqual(['p1'])
  })

  it('keeps one training-level alias for a problem shared by groups', () => {
    const first = { ...initialTrainingGroups([participant('u1')])[0], problemIds: ['p1'] }
    const groups = [{ ...first }, { ...addTrainingGroup([first])[1], members: [participant('u2')] }]
    const catalog = { p1: { problem: reference('p1', '旧别名').problem, alias: '旧别名' } }
    const replaced = replaceTrainingGroupProblems(groups, catalog, groups[0].clientKey, [reference('p1', '统一别名')])
    expect(referencesForTrainingGroup(replaced.groups[1], replaced.catalog)[0].alias).toBe('统一别名')
  })

  it('builds stage groups with stable order and one alias per shared problem', () => {
    const first = { ...initialTrainingGroups([participant('u1')])[0], name: '基础组', problemIds: ['p1', 'p2'] }
    const second = { ...addTrainingGroup([first])[1], name: '提高组', members: [participant('u2')], problemIds: ['p2', 'p3'] }
    const payload = buildTrainingStagePayload('第一阶段', 60, [first, second], {
      p1: { problem: reference('p1', 'A').problem, alias: 'A' },
      p2: { problem: reference('p2').problem },
      p3: { problem: reference('p3', 'C').problem, alias: 'C' },
    })
    expect(payload.durationSeconds).toBe(3600)
    expect(payload.groups.map(group => group.problems)).toEqual([
      [{ problemId: 'p1', alias: 'A' }, { problemId: 'p2', alias: null }],
      [{ problemId: 'p2', alias: null }, { problemId: 'p3', alias: 'C' }],
    ])
  })

  it('rejects empty groups, duplicate members and unfinished problem rows', () => {
    const first = { ...initialTrainingGroups([participant('u1')])[0], problemIds: ['p1'] }
    const empty = addTrainingGroup([first])[1]
    expect(validateTrainingGroups([first, empty], {})).toContain('添加学生')
    expect(validateTrainingGroups([{ ...first, name: '' }], {})).toContain('名称')
    expect(validateTrainingGroups([{ ...first, problemIds: [] }], {})).toContain('添加题目')
    expect(validateTrainingGroups([{ ...first }, { ...empty, members: [participant('u1')], problemIds: ['p1'] }], {})).toContain('不能同时属于')
    expect(validateTrainingGroups([first], { [first.clientKey]: true })).toContain('完成')
  })
})
