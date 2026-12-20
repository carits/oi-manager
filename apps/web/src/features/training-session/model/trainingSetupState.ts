import type { SelectedCanonicalProblem, SelectedProblemReference } from '@/features/problem-selection'

export type TrainingJoinAction = 'DIRECT' | 'INVITE' | 'EXISTING'
export type TrainingStageFormat = 'OI' | 'IOI' | 'ACM'
export type TrainingStageVisibility = {
  problemIdVisible: boolean | null
  solutionReleasePolicy: 'NEVER' | 'AFTER_STAGE' | 'ALWAYS' | null
  includeAdminInRanking: boolean | null
}

export type TrainingSetupParticipant = {
  userId: string | number
  displayName: string
  username: string
  avatar?: string | null
  className?: string | null
  teamNames: string[]
  action: TrainingJoinAction
}

export type CreateTrainingGroup = {
  id?: string | number
  clientKey: string
  name: string
  format: TrainingStageFormat
  members: TrainingSetupParticipant[]
  problemIds: Array<string | number>
  problemAliases: Record<string, string | undefined>
}

export type TrainingProblemDraft = {
  problem: SelectedCanonicalProblem
}

export type TrainingProblemCatalog = Record<string, TrainingProblemDraft>

export type TrainingStageSummary = {
  participantCount: number
  confirmedCount: number
  inviteCount: number
  groupCount: number
  distinctProblemCount: number
}

export type AddParticipantsResult = {
  groups: CreateTrainingGroup[]
  added: number
  movedFromOtherGroups: number
  alreadyInTarget: number
  alreadyInOtherGroups: number
}

let groupCounter = 0
export const nextTrainingGroupKey = () => `training-stage-group-${++groupCounter}`

export function defaultTrainingStageName(stageNumber: number): string {
  return `第 ${stageNumber} 阶段`
}

export function initialTrainingGroups(participants: TrainingSetupParticipant[] = [], format: TrainingStageFormat = 'OI'): CreateTrainingGroup[] {
  return [{
    clientKey: nextTrainingGroupKey(),
    name: '第 1 组',
    format,
    members: [...participants],
    problemIds: [],
    problemAliases: {},
  }]
}

export function reconcileTrainingGroupParticipants(groups: CreateTrainingGroup[], participants: TrainingSetupParticipant[]) {
  if (!groups.length) return initialTrainingGroups(participants)
  const allowed = new Map(participants.map(item => [item.userId, item]))
  const assigned = new Set<string | number>()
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

function nextGroupName(groups: CreateTrainingGroup[]) {
  const names = new Set(groups.map(group => group.name.trim().toLocaleLowerCase()))
  let index = 1
  while (names.has(`第 ${index} 组`.toLocaleLowerCase())) index++
  return `第 ${index} 组`
}

export function addTrainingGroup(groups: CreateTrainingGroup[], sourceKey?: string) {
  const source = groups.find(group => group.clientKey === sourceKey) || groups[0]
  const problemIds = [...(source?.problemIds || [])]
  return [...groups, {
    clientKey: nextTrainingGroupKey(),
    name: nextGroupName(groups),
    format: source?.format || 'OI',
    members: [],
    problemIds,
    problemAliases: Object.fromEntries(problemIds.map(problemId => [String(problemId), source?.problemAliases[String(problemId)]])),
  }]
}

export function addTrainingParticipants(
  groups: CreateTrainingGroup[],
  destinationKey: string,
  participants: TrainingSetupParticipant[],
  options?: { moveFromOtherGroups?: boolean },
): AddParticipantsResult {
  const base = groups.length ? groups : initialTrainingGroups()
  const target = base.find(group => group.clientKey === destinationKey) || base[0]
  const assigned = new Map(base.flatMap(group => group.members.map(member => [String(member.userId), group.clientKey] as const)))
  const unique = [...new Map(participants.map(item => [String(item.userId), item])).values()]
  const additions = unique.filter(item => !assigned.has(String(item.userId)))
  const alreadyInTarget = unique.filter(item => assigned.get(String(item.userId)) === target.clientKey).length
  const inOtherGroups = unique.filter(item => assigned.has(String(item.userId)) && assigned.get(String(item.userId)) !== target.clientKey)
  const moveFromOtherGroups = Boolean(options?.moveFromOtherGroups)
  const movingIds = moveFromOtherGroups ? new Set(inOtherGroups.map(item => String(item.userId))) : new Set<string>()
  const existingById = new Map(base.flatMap(group => group.members.map(member => [String(member.userId), member] as const)))
  const movedMembers = moveFromOtherGroups
    ? inOtherGroups.map(item => existingById.get(String(item.userId)) || item)
    : []
  return {
    groups: base.map(group => {
      if (group.clientKey === target.clientKey) {
        return { ...group, members: [...group.members, ...additions, ...movedMembers] }
      }
      if (movingIds.size > 0) {
        return { ...group, members: group.members.filter(member => !movingIds.has(String(member.userId))) }
      }
      return group
    }),
    added: additions.length,
    movedFromOtherGroups: movedMembers.length,
    alreadyInTarget,
    alreadyInOtherGroups: moveFromOtherGroups ? 0 : inOtherGroups.length,
  }
}

export function moveTrainingGroupParticipants(groups: CreateTrainingGroup[], userIds: Array<string | number>, destinationKey: string) {
  const moving = new Set(userIds.map(String))
  const selected = groups.flatMap(group => group.members).filter(member => moving.has(String(member.userId)))
  if (!selected.length || !groups.some(group => group.clientKey === destinationKey)) return groups
  return groups.map(group => group.clientKey === destinationKey
    ? {
        ...group,
        members: [
          ...group.members.filter(member => !moving.has(String(member.userId))),
          ...selected.filter(member => !group.members.some(existing => String(existing.userId) === String(member.userId))),
        ],
      }
    : { ...group, members: group.members.filter(member => !moving.has(String(member.userId))) })
}

export function removeTrainingGroupParticipants(groups: CreateTrainingGroup[], userIds: Array<string | number>) {
  const removing = new Set(userIds.map(String))
  return groups.map(group => ({ ...group, members: group.members.filter(member => !removing.has(String(member.userId))) }))
}

export function removeEmptyTrainingGroup(groups: CreateTrainingGroup[], clientKey: string) {
  const target = groups.find(group => group.clientKey === clientKey)
  if (!target || target.members.length || groups.length === 1) return groups
  return groups.filter(group => group.clientKey !== clientKey)
}

export function referencesForTrainingGroup(group: CreateTrainingGroup, catalog: TrainingProblemCatalog): SelectedProblemReference[] {
  return group.problemIds.flatMap(problemId => {
    const item = catalog[String(problemId)]
    return item ? [{ problem: item.problem, alias: group.problemAliases[String(problemId)] }] : []
  })
}

export function replaceTrainingGroupProblems(
  groups: CreateTrainingGroup[],
  catalog: TrainingProblemCatalog,
  groupKey: string,
  references: SelectedProblemReference[],
) {
  const nextCatalog = { ...catalog }
  for (const reference of references) nextCatalog[String(reference.problem.id)] = { problem: reference.problem }
  const problemIds = references.map(reference => reference.problem.id)
  const problemAliases = Object.fromEntries(references.map(reference => [
    reference.problem.id,
    reference.alias?.trim() || undefined,
  ]))
  const nextGroups = groups.map(group => group.clientKey === groupKey
    ? { ...group, problemIds, problemAliases }
    : group)
  const retained = new Set(nextGroups.flatMap(group => group.problemIds).map(String))
  for (const problemId of Object.keys(nextCatalog)) if (!retained.has(problemId)) delete nextCatalog[problemId]
  return { groups: nextGroups, catalog: nextCatalog }
}

export function summarizeTrainingStage(groups: CreateTrainingGroup[]): TrainingStageSummary {
  const members = [...new Map(groups.flatMap(group => group.members).map(item => [item.userId, item])).values()]
  return {
    participantCount: members.length,
    confirmedCount: members.filter(item => item.action !== 'INVITE').length,
    inviteCount: members.filter(item => item.action === 'INVITE').length,
    groupCount: groups.length,
    distinctProblemCount: new Set(groups.flatMap(group => group.problemIds)).size,
  }
}

export type TrainingGroupValidation = {
  message: string
  groupKey?: string
}

export function getTrainingGroupValidation(groups: CreateTrainingGroup[], blockedByGroup: Record<string, boolean>, purpose: 'draft' | 'start' = 'start'): TrainingGroupValidation {
  if (!groups.length) return { message: '阶段至少需要一个分组' }
  if (groups.length > 50) return { message: '每个阶段最多设置 50 个分组' }
  const names = new Set<string>()
  const users = new Set<string | number>()
  for (const group of groups) {
    const name = group.name.trim()
    if (!name) return { message: '分组名称不能为空', groupKey: group.clientKey }
    const normalized = name.toLocaleLowerCase()
    if (names.has(normalized)) return { message: '分组名称不能重复', groupKey: group.clientKey }
    names.add(normalized)
    if (purpose === 'start' && !group.members.length) return { message: `请为“${name}”添加学生或移除空分组`, groupKey: group.clientKey }
    if (group.members.length > 5000) return { message: `“${name}”最多安排 5000 名学生`, groupKey: group.clientKey }
    if (group.problemIds.length > 200) return { message: `“${name}”最多设置 200 道题`, groupKey: group.clientKey }
    if (purpose === 'start' && !group.problemIds.length) return { message: `请为“${name}”添加题目`, groupKey: group.clientKey }
    if (blockedByGroup[group.clientKey]) return { message: `请先完成“${name}”中的题目设置`, groupKey: group.clientKey }
    for (const member of group.members) {
      if (users.has(member.userId)) return { message: '同一学生不能同时属于多个分组', groupKey: group.clientKey }
      users.add(member.userId)
    }
  }
  if (purpose === 'start' && !users.size) return { message: '阶段至少需要一名学生' }
  return { message: '' }
}

export function validateTrainingGroups(groups: CreateTrainingGroup[], blockedByGroup: Record<string, boolean>) {
  return getTrainingGroupValidation(groups, blockedByGroup).message
}

export function buildTrainingStagePayload(
  name: string,
  durationMinutes: number,
  groups: CreateTrainingGroup[],
  catalog: TrainingProblemCatalog,
  visibility?: TrainingStageVisibility,
  scheduledStartAt?: string | null,
) {
  const parsedScheduledStart = scheduledStartAt && !Number.isNaN(Date.parse(scheduledStartAt))
    ? new Date(scheduledStartAt).toISOString()
    : null
  return {
    name: name.trim(),
    durationSeconds: durationMinutes * 60,
    ...(scheduledStartAt !== undefined ? { scheduledStartAt: parsedScheduledStart } : {}),
    ...(visibility ? { visibility } : {}),
    groups: groups.map(group => ({
      ...(group.id ? { id: group.id } : {}),
      clientKey: group.clientKey,
      name: group.name.trim(),
      format: group.format,
      members: group.members.map(member => ({ userId: member.userId, requestedAction: member.action })),
      problems: group.problemIds.map(problemId => ({
        problemId,
        alias: group.problemAliases[String(problemId)] || null,
      })),
    })),
  }
}

export function trainingStageDraftFingerprint(
  name: string,
  durationMinutes: number,
  groups: CreateTrainingGroup[],
  visibility?: TrainingStageVisibility,
  scheduledStartAt?: string | null,
) {
  return JSON.stringify({
    name,
    durationMinutes,
    scheduledStartAt: scheduledStartAt || '',
    visibility: visibility || null,
    groups: groups.map(group => ({
      id: group.id,
      clientKey: group.clientKey,
      name: group.name,
      format: group.format,
      members: group.members.map(member => ({
        userId: member.userId,
        action: member.action,
      })),
      problems: group.problemIds.map(problemId => ({
        problemId,
        alias: group.problemAliases[String(problemId)] || null,
      })),
    })),
  })
}
