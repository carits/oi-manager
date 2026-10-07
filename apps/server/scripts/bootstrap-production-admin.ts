import '../src/load-env'
import crypto from 'node:crypto'
import bcrypt from 'bcryptjs'
import { prisma } from '../src/prisma'

/** 仅为新的空账号库创建首位管理员；不修改任何既有账号。 */
async function main() {
  const username = process.env.OI_INITIAL_ADMIN_USERNAME || ''
  const password = process.env.OI_INITIAL_ADMIN_PASSWORD || ''
  const target = new URL(process.env.DATABASE_URL || '')
  if (!/^\/oi_manager_[a-z0-9_]+$/.test(target.pathname)) throw new Error('首次管理员初始化必须指向明确的新环境数据库')
  if (!process.argv.includes('--apply')) { console.log('首次管理员初始化检查：未写入'); return }
  if (!/^[A-Za-z][A-Za-z0-9_-]{2,31}$/.test(username) || password.length < 20) throw new Error('管理员用户名或密码不符合初始化要求')
  const passwordHash = await bcrypt.hash(password, 12)
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended('initial-production-admin', 0)) IS NULL AS locked`
    if (await tx.user.count()) throw new Error('账号库非空，拒绝首次管理员初始化')
    const user = await tx.user.create({ data: { id: crypto.randomUUID(), username, passwordHash, role: 'super_admin', status: 'active' } })
    await tx.personalProfile.create({ data: { userId: user.id } })
  })
  console.log('首次管理员已创建；密码仅保存在受限初始化凭据文件中')
}
main().catch(error => { console.error(error.message); process.exitCode = 1 }).finally(() => prisma.$disconnect())
