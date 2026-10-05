import type { SelectedCanonicalProblem, SelectedProblemReference } from '@/features/problem-selection'

export type TrainingJoinAction = 'DIRECT' | 'INVITE' | 'EXISTING'
export type TrainingStageFormat = 'OI' | 'IOI' | 'ACM'

export type TrainingSetupParticipant = {
  userId: string
  displayName: string
  username: string
  avatar?: string | null
  className?: string | null
  teamNames: string[]
  action: TrainingJoinAction
}

export type CreateTrainingGroup = {
  id?: string
  clientKey: string
  name: string
  format: TrainingStageFormat
  members: TrainingSetupParticipant[]
  problemIds: string[]
}

export type TrainingProblemDraft = {
  problem: SelectedCanonicalProblem
  alias?: string
}

export type TrainingProblemCatalog = Record<string, TrainingProblemDraft>

let groupCounter = 0
export const nextTrainingGroupKey = () => `training-stage-group-${++groupCounter}`

export function initialTrainingGroups(participants: TrainingSetupParticipant[], format: TrainingStageFormat = 'OI'): CreateTrainingGroup[] {
  return participants.length ? [{ clientKey: nextTrainingGroupKey(), name: '第 1 组', format, members: [...participants], problemIds: [] }] : []
}

export function reconcileTrainingGroupParticipants(groups: CreateTrainingGroup[], participants: TrainingSetupParticipant[]) {
  if (!participants.length) return []
  if (!groups.length) return initialTrainingGroups(participants)
  const allowed = new Map(participants.map(item => [item.userId, item]))
  const assigned = new Set<string>()
  const next = groups.map(group => ({
    ...group,
    members: group.members.flatMap(member => {
      const current = allowed.get(member.userId)
      if (!current || assigned.has(member.userId)) return []
      assigned.add(member.userId)
      return [current]
    }),
  }))
  const added = participants.filter(item => !assigned.has(item.userId))
  if (added.length) next[0] = { ...next[0], members: [...next[0].members, ...added] }
  return next
}

export function addTrainingGroup(groups: CreateTrainingGroup[], sourceKey?: string) {
  const source = groups.find(group => group.clientKey === sourceKey) || groups[0]
  return [...groups, {
    clientKey: nextTrainingGroupKey(),
    name: `第 ${groups.length + 1} 组`,
    format: source?.format || 'OI',
    members: [],
    problemIds: [...(source?.problemIds || [])],
  }]
}

export function moveTrainingGroupParticipants(groups: CreateTrainingGroup[], userIds: string[], destinationKey: string) {
  const moving = new Set(userIds)
  const selected = groups.flatMap(group => group.members).filter(member => moving.has(member.userId))
  if (!selected.length || !groups.some(group => group.clientKey === destinationKey)) return groups
  return groups.map(group => group.clientKey === destinationKey
    ? { ...group, members: [...group.members.filter(member => !moving.has(member.userId)), ...selected.filter(member => !group.members.some(existing => existing.userId === member.userId))] }
    : { ...group, members: group.members.filter(member => !moving.has(member.userId)) })
}

export function removeEmptyTrainingGroup(groups: CreateTrainingGroup[], clientKey: string) {
  const target = groups.find(group => group.clientKey === clientKey)
  return !target || target.members.length ? groups : groups.filter(group => group.clientKey !== clientKey)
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
  const changedAliases = new Map(references.map(reference => [reference.problem.id, reference.alias?.trim() || undefined]))
  for (const [problemId, alias] of changedAliases) if (nextCatalog[problemId]) nextCatalog[problemId] = { ...nextCatalog[problemId], alias }
  const nextGroups = groups.map(group => group.clientKey === groupKey
    ? { ...group, problemIds: references.map(reference => reference.problem.id) }
    : group)
  const retained = new Set(nextGroups.flatMap(group => group.problemIds))
  for (const problemId of Object.keys(nextCatalog)) if (!retained.has(problemId)) delete nextCatalog[problemId]
  return { groups: nextGroups, catalog: nextCatalog }
}

export function validateTrainingGroups(groups: CreateTrainingGroup[], blockedByGroup: Record<string, boolean>) {
  if (!groups.length) return '阶段至少需要一个分组'
  const names = new Set<string>()
  const users = new Set<string>()
  let confirmed = 0
  for (const group of groups) {
    const name = group.name.trim()
    if (!name) return '分组名称不能为空'
    const normalized = name.toLocaleLowerCase()
    if (names.has(normalized)) return '分组名称不能重复'
    names.add(normalized)
    if (!group.members.length) return `请为“${name}”添加学生或移除空分组`
    if (!group.problemIds.length) return `请为“${name}”添加题目`
    if (blockedByGroup[group.clientKey]) return `请先完成“${name}”中的题目设置`
    for (const member of group.members) {
      if (users.has(member.userId)) return '同一学生不能同时属于多个分组'
      users.add(member.userId)
      if (member.action !== 'INVITE') confirmed++
    }
  }
  if (!users.size) return '阶段至少需要一名学生'
  return ''
}

export function buildTrainingStagePayload(
  name: string,
  durationMinutes: number,
  groups: CreateTrainingGroup[],
  catalog: TrainingProblemCatalog,
) {
  return {
    name: name.trim(),
    durationSeconds: durationMinutes * 60,
    groups: groups.map(group => ({
      ...(group.id ? { id: group.id } : {}),
      clientKey: group.clientKey,
      name: group.name.trim(),
      format: group.format,
      members: group.members.map(member => ({ userId: member.userId, requestedAction: member.action })),
      problems: group.problemIds.map(problemId => ({ problemId, alias: catalog[problemId]?.alias || null })),
    })),
  }
}
