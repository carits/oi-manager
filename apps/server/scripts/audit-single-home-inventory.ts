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
  try { console.log(JSON.stringify(await auditSingleHomeInventory(), null, 2)) }
  finally { await prisma.$disconnect() }
}
main().catch(error => { console.error(error instanceof Error ? error.message.replace(/postgres(?:ql)?:\/\/[^@\s]+@/gi, 'postgresql://***@') : '只读审计失败'); process.exitCode = 1 })
