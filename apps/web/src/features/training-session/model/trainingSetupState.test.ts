import { describe, expect, it } from 'vitest'
import type { SelectedProblemReference } from '@/features/problem-selection'
import {
  addTrainingGroup,
  addTrainingParticipants,
  buildTrainingStagePayload,
  initialTrainingGroups,
  moveTrainingGroupParticipants,
  reconcileTrainingGroupParticipants,
  referencesForTrainingGroup,
  replaceTrainingGroupProblems,
  validateTrainingGroups,
  getTrainingGroupValidation,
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
  it('starts with one editable group and reconciles all selected students into it', () => {
    const empty = initialTrainingGroups()
    expect(empty).toHaveLength(1)
    expect(empty[0]).toMatchObject({ name: '第 1 组', members: [], problemIds: [], problemAliases: {} })

    const reconciled = reconcileTrainingGroupParticipants(empty, [participant('u1'), participant('u2')])
    expect(reconciled).toHaveLength(1)
    expect(reconciled[0].members.map(item => item.userId)).toEqual(['u1', 'u2'])
    const added = reconcileTrainingGroupParticipants(reconciled, [participant('u1'), participant('u2'), participant('u3')])
    expect(added[0].members.map(item => item.userId)).toEqual(['u1', 'u2', 'u3'])
    const removed = reconcileTrainingGroupParticipants(added, [participant('u2'), participant('u3')])
    expect(removed[0].members.map(item => item.userId)).toEqual(['u2', 'u3'])
  })

  it('batch-adds only unassigned students and never moves another group implicitly', () => {
    const first = { ...initialTrainingGroups([participant('u1')])[0], problemIds: ['p1'] }
    const groups = addTrainingGroup([first])
    const result = addTrainingParticipants(groups, groups[0].clientKey, [participant('u1'), participant('u2')])
    expect(result.added).toBe(1)
    expect(result.alreadyInTarget).toBe(1)
    const moved = moveTrainingGroupParticipants(result.groups, ['u2'], groups[1].clientKey)
    const retried = addTrainingParticipants(moved, groups[0].clientKey, [participant('u2'), participant('u3')])
    expect(retried.alreadyInOtherGroups).toBe(1)
    expect(retried.movedFromOtherGroups).toBe(0)
    expect(retried.groups[0].members.map(item => item.userId)).toEqual(['u1', 'u3'])

    const pulledByTeam = addTrainingParticipants(retried.groups, groups[1].clientKey, [participant('u1'), participant('u2'), participant('u4')], { moveFromOtherGroups: true })
    expect(pulledByTeam.added).toBe(1)
    expect(pulledByTeam.movedFromOtherGroups).toBe(1)
    expect(pulledByTeam.alreadyInTarget).toBe(1)
    expect(pulledByTeam.alreadyInOtherGroups).toBe(0)
    expect(pulledByTeam.groups[0].members.map(item => item.userId)).toEqual(['u3'])
    expect(pulledByTeam.groups[1].members.map(item => item.userId)).toEqual(['u2', 'u4', 'u1'])
  })

  it('creates unique group names and copies the source format, problems and aliases', () => {
    const first = {
      ...initialTrainingGroups([participant('u1')])[0],
      name: '第 2 组',
      format: 'IOI' as const,
      problemIds: ['p1'],
      problemAliases: { p1: '基础题' },
    }
    const second = addTrainingGroup([first])[1]
    expect(second).toMatchObject({ name: '第 1 组', format: 'IOI', problemIds: ['p1'], problemAliases: { p1: '基础题' } })
  })

  it('keeps aliases and order independent for the same problem in different groups', () => {
    const first = {
      ...initialTrainingGroups([participant('u1')])[0],
      problemIds: ['p1'],
      problemAliases: { p1: '基础别名' },
    }
    const second = {
      ...addTrainingGroup([first])[1],
      members: [participant('u2')],
      problemAliases: { p1: '提高别名' },
    }
    const catalog = { p1: { problem: reference('p1').problem } }
    const replaced = replaceTrainingGroupProblems([first, second], catalog, first.clientKey, [reference('p1', '修改后的基础别名')])
    expect(referencesForTrainingGroup(replaced.groups[0], replaced.catalog)[0].alias).toBe('修改后的基础别名')
    expect(referencesForTrainingGroup(replaced.groups[1], replaced.catalog)[0].alias).toBe('提高别名')
  })

  it('builds group-specific aliases in stable order', () => {
    const first = {
      ...initialTrainingGroups([participant('u1')])[0],
      name: '基础组',
      problemIds: ['p1', 'p2'],
      problemAliases: { p1: 'A' },
    }
    const second = {
      ...addTrainingGroup([first])[1],
      name: '提高组',
      members: [participant('u2')],
      problemIds: ['p2', 'p3'],
      problemAliases: { p2: 'B-提高', p3: 'C' },
    }
    const payload = buildTrainingStagePayload('第一阶段', 60, [first, second], {
      p1: { problem: reference('p1').problem },
      p2: { problem: reference('p2').problem },
      p3: { problem: reference('p3').problem },
    })
    expect(payload.durationSeconds).toBe(3600)
    expect(payload.groups.map(group => group.problems)).toEqual([
      [{ problemId: 'p1', alias: 'A' }, { problemId: 'p2', alias: null }],
      [{ problemId: 'p2', alias: 'B-提高' }, { problemId: 'p3', alias: 'C' }],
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
  it('允许保存缺少学生或题目的草稿，但开课仍完整校验', () => {
    const empty = initialTrainingGroups()
    expect(getTrainingGroupValidation(empty, {}, 'draft').message).toBe('')
    expect(getTrainingGroupValidation(empty, {}, 'start').message).toContain('添加学生')
    const membersOnly = initialTrainingGroups([participant('u1')])
    expect(getTrainingGroupValidation(membersOnly, {}, 'draft').message).toBe('')
    expect(getTrainingGroupValidation(membersOnly, {}, 'start').message).toContain('添加题目')
    const problemsOnly = [{ ...empty[0], problemIds: ['p1'] }]
    expect(getTrainingGroupValidation(problemsOnly, {}, 'draft').message).toBe('')
    expect(getTrainingGroupValidation(problemsOnly, {}, 'start').message).toContain('添加学生')
    expect(getTrainingGroupValidation(empty, { [empty[0].clientKey]: true }, 'draft').message).toContain('完成')
    expect(getTrainingGroupValidation([{ ...empty[0], name: '' }], {}, 'draft').message).toContain('名称')
  })

})
