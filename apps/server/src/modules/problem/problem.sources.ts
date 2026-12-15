import type { Prisma, PrismaClient } from '@prisma/client'
import { normalizeOjPlatformKey } from '@oi-manager/shared'

type ProblemSources = { platform: string; ojBindings: string | null }

export function problemSourcePlatforms(problem: ProblemSources): string[] {
  const platforms = new Set<string>()
  const primary = normalizeOjPlatformKey(problem.platform)
  if (primary) platforms.add(primary)
  if (!problem.ojBindings) return [...platforms]
  try {
    const bindings: unknown = JSON.parse(problem.ojBindings)
    if (Array.isArray(bindings)) {
      for (const binding of bindings) {
        if (!binding || typeof binding.platform !== 'string'
          || typeof binding.problemId !== 'string' || !binding.problemId.trim()) continue
        const platform = normalizeOjPlatformKey(binding.platform)
        if (platform) platforms.add(platform)
      }
    }
  } catch { /* 损坏的附加来源不能隐藏主来源或产生筛选命中。 */ }
  return [...platforms]
}

export async function problemSourceFilter(
  client: Pick<PrismaClient, 'problem'>,
  scope: Prisma.ProblemWhereInput,
  platform: string,
): Promise<Prisma.ProblemWhereInput> {
  const matchingIds: number[] = []
  let afterId = 0
  // 旧存储是 JSON 文本；粗筛后逐条解析，不能按文本包含直接认定来源。
  for (;;) {
    const rows = await client.problem.findMany({
      where: { AND: [scope, { id: { gt: afterId }, ojBindings: { contains: platform, mode: 'insensitive' } }] },
      select: { id: true, platform: true, ojBindings: true },
      orderBy: { id: 'asc' },
      take: 256,
    })
    for (const row of rows) {
      if (problemSourcePlatforms(row).includes(platform)) matchingIds.push(row.id)
    }
    if (rows.length < 256) break
    afterId = rows[rows.length - 1].id
  }
  return matchingIds.length
    ? { OR: [{ platform }, { id: { in: matchingIds } }] }
    : { platform }
}

/** 平台和题号必须来自同一项，不能把链接或另一项的题号当作命中。 */
export function exactSourceBindings(raw: string | null, platform: string | null, number: string) {
  const result: { platform: string; problemId: string }[] = []
  if (!raw) return result
  try {
    const values: unknown = JSON.parse(raw)
    if (!Array.isArray(values) || values.length > 3) return result
    for (const value of values) {
      if (typeof value?.platform !== 'string' || typeof value.problemId !== 'string') continue
      const key = normalizeOjPlatformKey(value.platform)
      const problemId = value.problemId.trim()
      if (key && (!platform || key === platform) && problemId && problemId.toLowerCase() === number.toLowerCase()) {
        result.push({ platform: key, problemId })
      }
    }
  } catch { /* 无法读取的旧记录不参与关联检索。 */ }
  return result
}
