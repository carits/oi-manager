import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

function flatten(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(flatten)
  if (typeof value === 'string') return value.split(/[,;|]/).map(item => item.trim()).filter(Boolean)
  return []
}

async function main() {
  const versions = await prisma.problemSolutionVersion.findMany({
    where: { algorithmTags: { not: null } },
    select: { id: true, solutionId: true, algorithmTags: true },
    orderBy: { id: 'asc' },
  })
  const counts = new Map<string, number>()
  let versionsWithValues = 0
  const samples: Array<{ solutionVersionId: number; solutionId: number; raw: string[] }> = []
  for (const version of versions) {
    const raw = flatten(version.algorithmTags)
    if (raw.length) versionsWithValues++
    for (const label of raw) counts.set(label, (counts.get(label) || 0) + 1)
    if (raw.length > 0 && samples.length < 50) samples.push({ solutionVersionId: version.id, solutionId: version.solutionId, raw })
  }
  const labels = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  process.stdout.write(JSON.stringify({
    generatedAt: new Date().toISOString(),
    mode: 'read-only-audit',
    source: 'ProblemSolutionVersion.algorithmTags',
    versionsWithValues,
    versionRows: versions.length,
    distinctLabels: labels.length,
    labels: labels.map(([label, count]) => ({ label, count })),
    samples,
    note: 'No formal ProblemTagAssignment is created. Mapping requires explicit taxonomy rules and review.',
  }, null, 2) + '\n')
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
}).finally(() => prisma.$disconnect())
