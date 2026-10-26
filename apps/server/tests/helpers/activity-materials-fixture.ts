import crypto from 'node:crypto'
import path from 'node:path'
import { prisma } from '../../src/prisma'
import { assertConnectedTestIdentity, isolatedTestTarget } from './test-database-safety'
import { createAuthenticatedRequest, createTestApp } from './testRequest'
import { generateTokenFromUser } from './testToken'
import { createTestSchool, createTestUser } from './testUser'
import { createTestProblem } from './problemListHelpers'

export type MaterialKind = 'contest' | 'training'
export type MaterialUser = Awaited<ReturnType<typeof createTestUser>>

// 唯一组合根仍是 createApplication；不替换路由、认证或存储实现。
export const materialApp = createTestApp()
export const materialBytes = Buffer.from('活动资料\nLine two\n', 'utf8')
export const materialFileName = 'activity-notes.txt'

export function materialClient(user: MaterialUser, organizationId?: number) {
  return createAuthenticatedRequest(materialApp, generateTokenFromUser(user.user), {
    organizationId: organizationId === undefined ? undefined : String(organizationId),
  })
}

export function materialUrl(kind: MaterialKind, id: number) {
  return `/api/${kind === 'contest' ? 'contests' : 'training-sessions'}/${id}/materials`
}

export function uploadMaterial(
  client: ReturnType<typeof materialClient>,
  url: string,
  options: { requestKey?: string; description?: string; bytes?: Buffer; fileName?: string; mimeType?: string } = {},
) {
  const pending = client.post(url)
    .field('requestKey', options.requestKey ?? crypto.randomUUID())
  if (options.description !== undefined) pending.field('description', options.description)
  return pending.attach('file', options.bytes ?? materialBytes, {
    filename: options.fileName ?? materialFileName,
    contentType: options.mimeType ?? 'text/plain',
  })
}

export async function assertMaterialTestDatabase() {
  const target = isolatedTestTarget(process.env, path.resolve(__dirname, '../..'))
  const [actual] = await prisma.$queryRaw<Array<{ database: string; account: string; schema: string }>>`
    SELECT current_database() AS database, current_user AS account, current_schema() AS schema
  `
  assertConnectedTestIdentity(target.identity, actual)
}

export async function createMaterialContest(organizationId: number, manager: MaterialUser, student: MaterialUser) {
  const contest = await prisma.contest.create({ data: {
    title: '附件专项比赛', createdBy: String(manager.user.id), organizationId,
    contestDate: new Date(), startAt: new Date(Date.now() - 60_000), endAt: new Date(Date.now() + 3_600_000),
    format: 'ioi', type: 'contest', status: 'ongoing', scope: 'campus', problemIdVisible: false,
  } })
  const participant = await prisma.contestParticipant.create({ data: {
    id: crypto.randomUUID(), contestId: contest.id, userId: String(student.user.id), userType: 'student',
    accessStatus: 'active', accessSource: 'direct', organizationIdSnapshot: String(organizationId),
  } })
  return { contest, participant }
}

export async function createMaterialTraining(organizationId: number, manager: MaterialUser, student: MaterialUser) {
  const session = await prisma.trainingSession.create({ data: {
    title: '附件专项训练', createdBy: String(manager.user.id), organizationId,
  } })
  const round = await prisma.trainingSessionRound.create({ data: {
    sessionId: session.id, name: '已开始阶段', orderIndex: 0, lifecycle: 'RUNNING',
    startedAt: new Date(Date.now() - 60_000), runningSince: new Date(Date.now() - 60_000), timeLimitSeconds: 3600,
  } })
  await prisma.trainingSession.update({ where: { id: session.id }, data: { currentRoundId: round.id } })
  const group = await prisma.trainingSessionGroup.create({ data: { roundId: round.id, name: '已确认分组', format: 'IOI' } })
  const participant = await prisma.trainingSessionParticipant.create({ data: {
    sessionId: session.id, userId: student.user.id, status: 'active', joinSource: 'direct',
  } })
  const member = await prisma.trainingRoundMember.create({ data: {
    roundId: round.id, groupId: group.id, participantId: participant.id, status: 'confirmed',
    confirmedAt: new Date(Date.now() - 60_000), activeFrom: new Date(Date.now() - 60_000),
  } })
  const problem = await createTestProblem({ ownerId: manager.user.id, title: '训练冻结题面' })
  const sessionProblem = await prisma.trainingSessionProblem.create({ data: {
    sessionId: session.id, problemId: problem.id, titleSnapshot: problem.title,
    statementsSnapshot: [{ id: 'frozen-statement', type: 'statement', format: 'markdown', language: 'zh-CN', content: '# 不可被资料操作覆盖的题面' }],
  } })
  await prisma.trainingRoundProblemAssignment.create({ data: {
    roundId: round.id, groupId: group.id, sessionProblemId: sessionProblem.id, orderIndex: 0,
  } })
  return { session, round, group, participant, member, sessionProblem }
}

export async function createMaterialFixture() {
  // 写夹具前复核真实连接；不创建 PrismaClient，不覆盖环境变量，不执行清库。
  await assertMaterialTestDatabase()
  const school = await createTestSchool({ name: '附件专项隔离学校' })
  const manager = await createTestUser({ organization: { role: 'teacher', organizationId: school.id } })
  const student = await createTestUser({ organization: { role: 'student', organizationId: school.id } })
  const peer = await createTestUser({ organization: { role: 'teacher', organizationId: school.id } })
  const contest = await createMaterialContest(school.id, manager, student)
  const training = await createMaterialTraining(school.id, manager, student)
  return { school, manager, student, peer, contest: contest.contest, contestParticipant: contest.participant, ...training }
}

export type MaterialFixture = Awaited<ReturnType<typeof createMaterialFixture>>

export async function materialRows(kind: MaterialKind, id: number) {
  return kind === 'contest'
    ? prisma.contestMaterial.findMany({ where: { contestId: id }, include: { File: true } })
    : prisma.trainingSessionMaterial.findMany({ where: { sessionId: id }, include: { File: true } })
}

export async function createOtherMaterialActivity(kind: MaterialKind, fixture: MaterialFixture) {
  return kind === 'contest'
    ? (await createMaterialContest(fixture.school.id, fixture.manager, fixture.student)).contest.id
    : (await createMaterialTraining(fixture.school.id, fixture.manager, fixture.student)).session.id
}
