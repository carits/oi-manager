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
