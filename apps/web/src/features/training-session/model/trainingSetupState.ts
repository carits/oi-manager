import type { SelectedCanonicalProblem, SelectedProblemReference } from '@/features/problem-selection'

export type TrainingSetupParticipant = {
  userId: string
  displayName: string
  username: string
  avatar?: string | null
}

export type CreateTrainingGroup = {
  clientKey: string
  name: string
  userIds: string[]
  problemIds: string[]
}

export type TrainingProblemDraft = {
  problem: SelectedCanonicalProblem
  alias?: string
}

export type TrainingProblemCatalog = Record<string, TrainingProblemDraft>

let groupCounter = 0
export const nextTrainingGroupKey = () => `training-create-group-${++groupCounter}`

export function initialTrainingGroups(participantIds: string[]): CreateTrainingGroup[] {
  return participantIds.length ? [{ clientKey: nextTrainingGroupKey(), name: '全班', userIds: [...participantIds], problemIds: [] }] : []
}

export function reconcileTrainingGroupParticipants(groups: CreateTrainingGroup[], participantIds: string[]) {
  if (!participantIds.length) return []
  if (!groups.length) return initialTrainingGroups(participantIds)
  const allowed = new Set(participantIds)
  const assigned = new Set<string>()
  const next = groups.map(group => {
    const userIds = group.userIds.filter(userId => {
      if (!allowed.has(userId) || assigned.has(userId)) return false
      assigned.add(userId)
      return true
    })
    return {
      ...group,
      userIds,
    }
  })
  const added = participantIds.filter(userId => !assigned.has(userId))
  if (added.length) next[0] = { ...next[0], userIds: [...next[0].userIds, ...added] }
  return next
}

export function addTrainingGroup(groups: CreateTrainingGroup[]) {
  const nextNumber = groups.length + 1
  return [...groups, {
    clientKey: nextTrainingGroupKey(),
    name: `第 ${nextNumber} 组`,
    userIds: [],
    problemIds: [...(groups[0]?.problemIds || [])],
  }]
}

export function moveTrainingGroupParticipants(groups: CreateTrainingGroup[], userIds: string[], destinationKey: string) {
  const moving = new Set(userIds)
  if (!moving.size || !groups.some(group => group.clientKey === destinationKey)) return groups
  return groups.map(group => group.clientKey === destinationKey
    ? { ...group, userIds: [...group.userIds.filter(userId => !moving.has(userId)), ...userIds.filter(userId => !group.userIds.includes(userId))] }
    : { ...group, userIds: group.userIds.filter(userId => !moving.has(userId)) })
}

export function removeEmptyTrainingGroup(groups: CreateTrainingGroup[], clientKey: string) {
  const target = groups.find(group => group.clientKey === clientKey)
  return !target || target.userIds.length ? groups : groups.filter(group => group.clientKey !== clientKey)
}

export function referencesForTrainingGroup(group: CreateTrainingGroup, catalog: TrainingProblemCatalog): SelectedProblemReference[] {
  return group.problemIds.flatMap(problemId => {
    const item = catalog[problemId]
    return item ? [{ problem: item.problem, alias: item.alias }] : []
  })
}

export function replaceTrainingGroupProblems(
  groups: CreateTrainingGroup[],
  catalog: TrainingProblemCatalog,
  groupKey: string,
  references: SelectedProblemReference[],
) {
  const nextCatalog = { ...catalog }
  for (const reference of references) nextCatalog[reference.problem.id] = {
    problem: reference.problem,
    alias: reference.alias?.trim() || undefined,
  }
  const nextGroups = groups.map(group => group.clientKey === groupKey
    ? { ...group, problemIds: references.map(reference => reference.problem.id) }
    : group)
  const retained = new Set(nextGroups.flatMap(group => group.problemIds))
  for (const problemId of Object.keys(nextCatalog)) if (!retained.has(problemId)) delete nextCatalog[problemId]
  return { groups: nextGroups, catalog: nextCatalog }
}

export function validateTrainingGroups(groups: CreateTrainingGroup[], participantIds: string[], blockedByGroup: Record<string, boolean>) {
  const active = groups.filter(group => group.userIds.length > 0)
  if (!active.length) return '训练至少需要一个包含学生的分组'
  const names = new Set<string>()
  for (const group of active) {
    const name = group.name.trim()
    if (!name) return '分组名称不能为空'
    const normalized = name.toLocaleLowerCase()
    if (names.has(normalized)) return '分组名称不能重复'
    names.add(normalized)
    if (!group.problemIds.length) return `请为“${name}”添加第一轮题目`
    if (blockedByGroup[group.clientKey]) return `请先完成“${name}”中的题目设置`
  }
  const assigned = active.flatMap(group => group.userIds)
  if (assigned.length !== participantIds.length || new Set(assigned).size !== participantIds.length || participantIds.some(id => !assigned.includes(id))) {
    return '每名参加学生都必须且只能属于一个分组'
  }
  return ''
}

export function buildTrainingGroupPayload(groups: CreateTrainingGroup[], catalog: TrainingProblemCatalog) {
  const active = groups.filter(group => group.userIds.length > 0)
  const orderedProblemIds = [...new Set(active.flatMap(group => group.problemIds))]
  return {
    problems: orderedProblemIds.map(problemId => ({
      problemId,
      alias: catalog[problemId]?.alias || null,
    })),
    grouping: {
      groups: active.map(group => ({
        name: group.name.trim(),
        participantIds: group.userIds,
        problemIds: group.problemIds,
      })),
    },
  }
}
