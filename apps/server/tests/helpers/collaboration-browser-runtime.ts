import { randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import bcrypt from 'bcryptjs'
import { prisma } from '../../src/prisma'

async function main() {
  const target = new URL(process.env.DATABASE_URL || '')
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.username !== 'oi' || target.pathname !== '/oi_manager_collaboration_empty_20261025' || target.searchParams.get('schema') !== 'e2e') throw new Error('仅允许已核验隔离测试目标')
  const [actual] = await prisma.$queryRaw<Array<{ database: string; account: string; schema: string }>>`SELECT current_database() AS database,current_user AS account,current_schema() AS schema`
  if (actual.database !== 'oi_manager_collaboration_empty_20261025' || actual.account !== 'oi' || actual.schema !== 'e2e') throw new Error('实际连接身份与测试目标不一致')
  const output = path.resolve('test-results/collaboration-browser')
  mkdirSync(output, { recursive: true, mode: 0o700 })
  process.env.JWT_SECRET = randomBytes(48).toString('hex')
  process.env.STORAGE_ROOT = path.join(output, 'storage')
  process.env.NODE_ENV = 'test'
  process.env.APP_ENV = 'test'
  const suffix = randomBytes(6).toString('hex')
  const password = randomBytes(24).toString('hex')
  const passwordHash = await bcrypt.hash(password, 10)
  const accounts = await Promise.all(['owner', 'contributor', 'outsider'].map((kind, index) => prisma.user.create({ data: { username: `collab_${kind}_${suffix}`, passwordHash, role: index === 0 ? 'platform_admin' : 'user' } })))
  const owner = accounts[0]
  const taxonomy = await prisma.problemTagTaxonomy.findFirstOrThrow({ where: { status: 'ACTIVE' } })
  const tag = await prisma.problemTag.create({ data: { taxonomyId: taxonomy.id, code: `L.BROWSER-${suffix}`, name: `浏览器巩固练习-${suffix}`, dimension: 'L', definition: '隔离教学设置验收', inclusionCriteria: '当前学习目标', exclusionCriteria: '不属于公共知识', status: 'ACTIVE', createdBy: owner.id, updatedBy: owner.id } })
  const scenarios = []
  for (const browser of ['Chromium', 'Firefox']) {
    const problem = await prisma.problem.create({ data: { platform: 'carits', problemId: randomUUID(), title: `隔离协作草稿-${browser}-${suffix}`, description: '输入两个整数，输出它们的和。', ownerId: owner.id, visibility: 'private' } })
    const published = await prisma.problem.create({ data: { platform: 'carits', problemId: randomUUID(), title: `教学用途-${browser}-${suffix}`, description: '输出整数和。', ownerId: owner.id, visibility: 'public', status: 'published' } })
    const list = await prisma.problemList.create({ data: { title: `单人教学题单-${browser}`, ownerId: String(accounts[1].id), ownerType: 'user', scope: 'personal', visibility: 'private' } })
    const section = await prisma.problemListSection.create({ data: { problemListId: list.id, title: '第一章' } })
    const entry = await prisma.problemListEntry.create({ data: { id: randomUUID(), sectionId: section.id, problemId: published.id } })
    const team = await prisma.team.create({ data: { name: `隔离教学团队-${browser}`, scope: 'personal', isPublic: false } })
    await prisma.teamMember.create({ data: { id: randomUUID(), teamId: team.id, userId: accounts[1].id, userType: 'user', role: 'owner' } })
    const session = await prisma.trainingSession.create({ data: { title: `单人教学训练-${browser}`, teamId: team.id, createdBy: String(accounts[1].id) } })
    const round = await prisma.trainingSessionRound.create({ data: { sessionId: session.id, name: '第一阶段', orderIndex: 0 } })
    await prisma.trainingSession.update({ where: { id: session.id }, data: { currentRoundId: round.id } })
    const group = await prisma.trainingSessionGroup.create({ data: { roundId: round.id, name: '第一组' } })
    const sessionProblem = await prisma.trainingSessionProblem.create({ data: { sessionId: session.id, problemId: published.id, titleSnapshot: published.title } })
    await prisma.trainingRoundProblemAssignment.create({ data: { roundId: round.id, groupId: group.id, sessionProblemId: sessionProblem.id, orderIndex: 0 } })
    scenarios.push({ browser, problemId: problem.id, title: problem.title, listId: list.id, entryId: entry.id, teachingProblemId: published.id, sessionId: session.id })
  }
  writeFileSync(path.join(output, 'fixture.json'), JSON.stringify({ password, accounts: accounts.map(({ id, username, role }) => ({ id, username, role })), tagId: tag.id, tagName: tag.name, scenarios }), { mode: 0o600, flag: 'wx' })
  const { createApplication } = await import('../../src/app')
  const server = createApplication({ disableRateLimit: true }).listen(3102, '127.0.0.1', () => console.log('隔离浏览器服务已就绪：3102'))
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { server.close(() => { void prisma.$disconnect().then(() => process.exit(0)) }) })
}
void main().catch(error => { console.error(error.name, error.message); process.exitCode = 1 })
