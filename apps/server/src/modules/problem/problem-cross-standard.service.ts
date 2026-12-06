import crypto from 'node:crypto'
import type { Prisma } from '@prisma/client'
import type { CrossStandard } from '@carits/oi-manager-judge-protocol'
import { prisma } from '../../prisma'

/** 将适用域、预算、程序版本与源码一起冻结，执行时不回退到最新版本。 */
export async function captureCrossStandards(problemId: number, db: Prisma.TransactionClient = prisma): Promise<CrossStandard[]> {
  const rows = await db.problemStandardCrossCheck.findMany({
    where: { problemId, status: 'active' }, orderBy: { orderIndex: 'asc' }, include: { Version: true, Program: true },
  })
  if (rows.length > 2) throw new Error('交叉 Standard 数量超过上限')
  return rows.map(row => {
    const version = row.Version
    if (row.Program.kind !== 'standard' || row.Program.status !== 'active' || version.problemId !== String(problemId)
      || version.compileStatus !== 'passed' || !['active', 'verified'].includes(version.lifecycleStatus)
      || crypto.createHash('sha256').update(version.source).digest('hex') !== version.sourceSha256) {
      throw new Error('交叉 Standard 版本不可执行，请重新配置')
    }
    const protocolConfig = version.protocolConfig && typeof version.protocolConfig === 'object' && !Array.isArray(version.protocolConfig) ? version.protocolConfig as any : null
    const fileIo = protocolConfig?.io && typeof protocolConfig.io === 'object' && !Array.isArray(protocolConfig.io)
      ? { inputFile: typeof protocolConfig.io.inputFile === 'string' ? protocolConfig.io.inputFile : null, outputFile: typeof protocolConfig.io.outputFile === 'string' ? protocolConfig.io.outputFile : null }
      : undefined
    return { versionId: String(version.id), sourceSha256: version.sourceSha256, language: version.language, source: version.source, fileIo,
      maxInputBytes: 65_536, timeLimitMs: 2_000 }
  })
}
