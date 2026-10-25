import type { Prisma } from '@prisma/client'

type DifficultyProblem = {
  difficulty?: string | null
  difficultyStatus?: string
  difficultyRevision?: unknown
  difficultyLegacy?: unknown
  difficultyExternalRatings?: unknown
}
type ExternalDifficultyProblem = DifficultyProblem & {
  difficultyLegacy?: string | null
  difficultyExternalRatings?: Prisma.JsonValue | null
}

const levelPattern = /^D(?:[0-9]|1[0-4])$(?![\s\S])/

export function publicDifficulty(problem: DifficultyProblem): string | null {
  return problem.difficultyStatus === 'CONFIRMED' && typeof problem.difficulty === 'string'
    && levelPattern.test(problem.difficulty) ? problem.difficulty : null
}

export function withoutDifficultyEvidence<T extends DifficultyProblem>(problem: T) {
  const { difficultyStatus: _status, difficultyRevision: _revision, difficultyLegacy: _legacy, difficultyExternalRatings: _external, ...data } = problem
  return data
}

export function publicDifficultyDto<T extends DifficultyProblem>(problem: T) {
  return { ...withoutDifficultyEvidence(problem), difficulty: publicDifficulty(problem) }
}

export function difficultyFilter(query: Record<string, unknown>): Prisma.ProblemWhereInput {
  const parseLevel = (value: unknown): number | undefined => {
    if (value === undefined) return undefined
    if (typeof value !== 'string' || !levelPattern.test(value)) throw new Error('难度必须为 D0 至 D14')
    return Number(value.slice(1))
  }
  const exact = parseLevel(query.difficulty)
  const min = parseLevel(query.difficultyMin)
  const max = parseLevel(query.difficultyMax)
  if (min !== undefined && max !== undefined && min > max) throw new Error('难度下限不能大于上限')
  if (exact !== undefined && ((min !== undefined && exact < min) || (max !== undefined && exact > max))) throw new Error('单档难度与范围条件冲突')
  const pending = query.difficultyPending
  if (pending !== undefined && pending !== true && pending !== false && pending !== 'true' && pending !== 'false') throw new Error('未确认难度筛选无效')
  if (pending === true || pending === 'true') {
    if (exact !== undefined || min !== undefined || max !== undefined) throw new Error('未确认筛选不能同时指定难度等级或范围')
    return { difficultyStatus: { not: 'CONFIRMED' } }
  }
  if (exact !== undefined) return { difficultyStatus: 'CONFIRMED', difficulty: `D${exact}` }
  if (min === undefined && max === undefined) return {}
  return {
    difficultyStatus: 'CONFIRMED',
    difficulty: { in: Array.from({ length: (max ?? 14) - (min ?? 0) + 1 }, (_, index) => `D${index + (min ?? 0)}`) },
  }
}

export function assertNoDirectDifficultyMutation(input: { difficulty?: unknown }, existing?: { difficulty?: string | null }): void {
  const value = input.difficulty
  if (value === undefined || value === null || value === '' || value === existing?.difficulty) return
  throw new Error('请通过难度评价与人工确认修改难度')
}

export function externalDifficultyUpdate(
  problem: ExternalDifficultyProblem | null | undefined,
  platform: string,
  value: string | null | undefined,
): { difficulty?: string; difficultyLegacy?: string; difficultyExternalRatings?: Prisma.InputJsonObject } {
  if (value === undefined || value === null || value === '') return {}
  const previous = problem?.difficultyExternalRatings
  const ratings = previous && typeof previous === 'object' && !Array.isArray(previous) ? previous : {}
  const old = ratings[platform]
  const record = old && typeof old === 'object' && !Array.isArray(old) ? old : null
  const oldValue = record?.value ?? (typeof old === 'string' || typeof old === 'number' ? old : undefined)
  const observations: Prisma.InputJsonValue[] = Array.isArray(record?.observations)
    ? record.observations.filter((item): item is Exclude<Prisma.JsonValue, null> => item !== null)
    : oldValue === undefined ? [] : [{
      source: typeof record?.source === 'string' ? record.source : platform,
      value: oldValue,
      observedAt: typeof record?.observedAt === 'string' ? record.observedAt : null,
      ...(typeof record?.observation === 'string' ? { observation: record.observation } : {}),
    }]
  const observedAt = new Date().toISOString()
  if (oldValue === undefined || String(oldValue) !== value) observations.push({ source: platform, value, observedAt })
  const externalRating = {
    ...record,
    source: platform,
    value,
    observedAt: oldValue !== undefined && String(oldValue) === value
      ? (typeof record?.observedAt === 'string' ? record.observedAt : null) : observedAt,
    observations,
  }
  return {
    // 外部抓取只保存来源原值，不改变当前难度、状态或人工确认。
    difficultyExternalRatings: { ...ratings, [platform]: externalRating },
    ...(!problem ? { difficulty: value, difficultyLegacy: value } : {}),
    ...(problem?.difficultyStatus !== 'CONFIRMED' && problem?.difficulty && !problem.difficultyLegacy
      ? { difficultyLegacy: problem.difficulty } : {}),
  }
}
