import 'dotenv/config'
import bcrypt from 'bcryptjs'
import { PrismaClient } from '@prisma/client'

const username = process.env.OI_INITIAL_ADMIN_USERNAME
const password = process.env.OI_INITIAL_ADMIN_PASSWORD
const expectedDatabase = process.env.OI_EXPECTED_DATABASE
if (!process.argv.includes('--apply') || username !== 'admin' || !password
  || password.length < 32 || password.length > 512 || /[\x00\r\n]/.test(password)
  || !expectedDatabase || !/^oi_manager_[a-z0-9_]+$/.test(expectedDatabase)
  || !process.env.DATABASE_URL) throw new Error('INITIAL_ADMIN_INPUT_INVALID')

async function main() {
  const prisma = new PrismaClient()
  try {
    const passwordHash = await bcrypt.hash(password, 12)
    const result = await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(7832357088725)`
      const rows = await tx.$queryRaw<Array<{ database: string }>>`SELECT current_database() AS database`
      if (rows[0]?.database !== expectedDatabase || await tx.user.count() !== 0)
        throw new Error('INITIAL_ADMIN_TARGET_NOT_EMPTY_OR_MISMATCHED')
      return tx.user.create({ data: { username, passwordHash, role: 'super_admin', status: 'active' },
        select: { id: true, username: true, role: true } })
    }, { timeout: 10_000 })
    console.log(JSON.stringify({ database: expectedDatabase, user: result }))
  } finally {
    await prisma.$disconnect()
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : 'INITIAL_ADMIN_FAILED')
  process.exitCode = 1
})
