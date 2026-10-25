import type { Prisma, PrismaClient, ProblemTagDimension } from '@prisma/client'

export const tagFilterDimensions = ['K', 'S', 'T', 'P', 'Q', 'L'] as const
export type FilterTag = { id: number; parentId: number | null; dimension: string }
export class ProblemTagFilterError extends Error {}

export function parseTagFilter(query: Record<string, unknown>) {
  return tagFilterDimensions.flatMap(dimension => {
    const value = query['tag' + dimension]
    if (typeof value !== 'string' || !value) return []
    const ids = [...new Set(value.split(',').map(Number))]
    if (ids.length > 30 || ids.some(id => !Number.isSafeInteger(id) || id <= 0)) throw new ProblemTagFilterError('标签筛选无效')
    return [{ dimension, ids }]
  })
}

export function expandTagDescendants(tags: FilterTag[], dimension: string, selected: number[], includeDescendants: boolean) {
  const available = new Map(tags.filter(tag => tag.dimension === dimension).map(tag => [tag.id, tag]))
  const result = new Set(selected.filter(id => available.has(id)))
  if (!includeDescendants) return [...result]
  const children = new Map<number, number[]>()
  for (const tag of available.values()) {
    if (tag.parentId !== null) children.set(tag.parentId, [...(children.get(tag.parentId) || []), tag.id])
  }
  const queue = [...result]
  for (let index = 0; index < queue.length; index++) {
    for (const child of children.get(queue[index]) || []) {
      if (!result.has(child)) { result.add(child); queue.push(child) }
    }
  }
  return [...result]
}

export async function buildProblemTagFilter(
  client: Pick<PrismaClient, 'problemTag'>,
  query: Record<string, unknown>,
  learningVisibility?: Prisma.ProblemTagAssignmentWhereInput,
): Promise<Prisma.ProblemWhereInput[]> {
  const filters = parseTagFilter(query)
  if (!filters.length) return []
  const tags = await client.problemTag.findMany({
    where: { status: 'ACTIVE', Taxonomy: { status: 'ACTIVE' } },
    select: { id: true, parentId: true, dimension: true },
  })
  return filters.map(filter => {
    const tagIds = expandTagDescendants(tags, filter.dimension, filter.ids, query.includeDescendants !== 'false')
    // 同一维度使用一个 some / in；不同维度由调用方组成 AND，且在 count 与分页之前应用。
    return { TagAssignments: { some: {
      status: 'APPROVED', tagId: { in: tagIds }, Tag: { dimension: filter.dimension as ProblemTagDimension, status: 'ACTIVE' },
      ...(filter.dimension === 'L'
        ? learningVisibility || { id: { in: [] } }
        : { solutionVersionId: null, problemListEntryId: null, trainingRoundId: null }),
    } } }
  })
}
