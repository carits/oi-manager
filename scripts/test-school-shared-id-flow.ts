import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(root, 'apps/server/package.json'))
const dotenv = require('dotenv')
const [envFile, databaseName] = process.argv.slice(2)
if (!path.isAbsolute(envFile ?? '')
  || !/^oi_manager_[a-z0-9_]*rehearsal[a-z0-9_]*$/.test(databaseName ?? '')) {
  throw new Error('要求绝对路径环境文件和隔离演练数据库名')
}
dotenv.config({ path: envFile, override: true, quiet: true })
const url = new URL(process.env.DATABASE_URL ?? '')
if (url.protocol !== 'postgresql:') throw new Error('要求 PostgreSQL 数据库')
url.pathname = '/' + databaseName
process.env.DATABASE_URL = url.toString()

async function main() {
  const [{ prisma }, { createSchoolOrganizationCore }] = await Promise.all([
    import('../apps/server/src/prisma'),
    import('../apps/server/src/modules/organization/application/school-creation.service'),
  ])
  class ExpectedRollback extends Error {}
  const suffix = Date.now()
  const name = `数字 ID 隔离演练学校 ${suffix}`
  const username = `numeric_school_${suffix}`
  let tested = false

  try {
    try {
      await prisma.$transaction(async tx => {
        const result = await createSchoolOrganizationCore(tx, {
          name, principalName: '隔离演练负责人',
        }, { type: 'new', username, passwordHash: 'isolated-not-a-login-secret' })
        if (!Number.isInteger(result.organizationId) || !Number.isInteger(result.membershipId)
          || !Number.isInteger(result.userId) || result.schoolId !== result.organizationId) {
          throw new Error('创建流程没有使用共享数字主键')
        }
        const school = await tx.school.findUnique({ where: { id: result.organizationId } })
        const membership = await tx.organizationMembership.findUnique({ where: { id: result.membershipId } })
        if (!school || school.currentPrincipalMembershipId !== result.membershipId
          || !membership || membership.organizationId !== result.organizationId
          || membership.userId !== result.userId) {
          throw new Error('学校、负责人和账号关系不一致')
        }
        tested = true
        throw new ExpectedRollback()
      })
    } catch (error) {
      if (!(error instanceof ExpectedRollback) || !tested) throw error
    }
    const [account, school] = await Promise.all([
      prisma.user.findUnique({ where: { username } }),
      prisma.school.findUnique({ where: { nameKey: name.normalize('NFKC').trim().toLocaleLowerCase('zh-CN') } }),
    ])
    if (account || school) throw new Error('隔离演练创建事务未回滚')
    console.log(JSON.stringify({ database: databaseName, createdWithSharedId: true,
      rolledBack: true, status: 'ISOLATED_FLOW_PASS' }))
  } finally {
    await prisma.$disconnect()
  }
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
