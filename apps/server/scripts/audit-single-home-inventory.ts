import fs from 'node:fs'
import dotenv from 'dotenv'

async function main() {
  const args = process.argv.slice(2)
  if (args.includes('--apply')) throw new Error('本任务只读审计，不提供默认导入或修改')
  const index = args.indexOf('--env-file')
  if (index < 0 || !args[index + 1]) throw new Error('必须显式指定 --env-file，禁止猜测数据库环境')
  const parsed = dotenv.parse(fs.readFileSync(args[index + 1]))
  if (!parsed.DATABASE_URL) throw new Error('指定环境缺少数据库连接')
  process.env.DATABASE_URL = parsed.DATABASE_URL
  const { auditSingleHomeInventory } = await import('../src/modules/judge/application/judge-home-inventory.audit')
  const { prisma } = await import('../src/prisma')
  try {
    const database = await auditSingleHomeInventory()
    const sourceIndex = args.indexOf('--physical-source')
    let physicalSource = null
    if (sourceIndex >= 0) {
      const deviceIndex = args.indexOf('--expected-device')
      if (!args[sourceIndex + 1] || deviceIndex < 0 || !args[deviceIndex + 1])
        throw new Error('物理核验必须显式指定源目录和预期设备号')
      const select = { problemId: true, slot: true, datasetManifestHash: true,
        graphHash: true, judgeConfigHash: true, fencingToken: true } as const
      const orderBy = [{ problemId: 'asc' as const }, { slot: 'asc' as const }]
      const before = await prisma.problemTestSetSlot.findMany({ select, orderBy })
      if (before.some(slot => !slot.datasetManifestHash)) throw new Error('槽缺少清单，不能完成源核验')
      const { auditPhysicalDatasetSource } = await import('../src/modules/judge/application/judge-physical-inventory.audit')
      physicalSource = await auditPhysicalDatasetSource({
        root: args[sourceIndex + 1], expectedDevice: args[deviceIndex + 1],
        objectSources: (() => {
          const index = args.indexOf('--object-sources')
          if (index < 0) return undefined
          if (!args[index + 1]) throw new Error('必须指定显式源目录映射文件')
          const value = JSON.parse(fs.readFileSync(args[index + 1], 'utf8'))
          if (!Array.isArray(value) || value.some(item => !item || typeof item.root !== 'string'
            || !Array.isArray(item.problemIds) || item.problemIds.some((id: unknown) => typeof id !== 'string')))
            throw new Error('源目录映射格式错误')
          return value
        })(),
        // 数据库资源编号为整数；磁盘路径与协议清单身份使用规范十进制文本。
        slots: before.map(slot => ({ ...slot, problemId: String(slot.problemId),
          datasetManifestHash: slot.datasetManifestHash! })),
      })
      const after = await prisma.problemTestSetSlot.findMany({ select, orderBy })
      if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error('核验期间槽身份已变化，请重新核验')
    }
    console.log(JSON.stringify({ ...database, physicalSource }, null, 2))
    if (physicalSource && !physicalSource.physicalSourceVerified) process.exitCode = 2
  }
  finally { await prisma.$disconnect() }
}
main().catch(error => { console.error(error instanceof Error ? error.message.replace(/postgres(?:ql)?:\/\/[^@\s]+@/gi, 'postgresql://***@') : '只读审计失败'); process.exitCode = 1 })
