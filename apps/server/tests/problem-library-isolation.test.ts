import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import request from 'supertest'
import { createTestApp, createAuthenticatedRequest } from './helpers/testRequest'
import { createTestSchoolWithPrincipal, createTestUser } from './helpers/testUser'
import { generateTestToken } from './helpers/testToken'
import { prisma } from '../src/prisma'
import { fileService } from '../src/lib/storage'
import { STORAGE_ROOT } from '../src/config/storage'
import fs from 'fs'
import path from 'path'
import { isolatedTestTarget } from './helpers/test-database-safety'

const app = createTestApp()
const testTarget = isolatedTestTarget(process.env, path.resolve(__dirname, '..'))
const ownedFiles = new Set<string>()

function trackUploadedFile(file: { relativePath: string; fileName: string }) {
  const root = path.resolve(testTarget.storage.STORAGE_ROOT)
  const physicalPath = path.resolve(STORAGE_ROOT, file.relativePath, file.fileName)
  const relative = path.relative(root, physicalPath)
  if (path.resolve(STORAGE_ROOT) !== root || !relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('题库隔离文件路径越界')
  }
  ownedFiles.add(physicalPath)
}

afterEach(() => {
  for (const physicalPath of ownedFiles) {
    if (!fs.existsSync(physicalPath)) continue
    const actualRoot = fs.realpathSync(STORAGE_ROOT)
    const relative = path.relative(actualRoot, fs.realpathSync(physicalPath))
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative) || fs.lstatSync(physicalPath).isSymbolicLink()) {
      throw new Error('拒绝清理越界或符号链接文件')
    }
    fs.unlinkSync(physicalPath)
  }
  ownedFiles.clear()
})

describe('学校私有题库隔离', () => {
  let schoolA: Awaited<ReturnType<typeof createTestSchoolWithPrincipal>>
  let schoolB: Awaited<ReturnType<typeof createTestSchoolWithPrincipal>>
  let ownerA: Awaited<ReturnType<typeof createTestUser>>
  let peerA: Awaited<ReturnType<typeof createTestUser>>
  let teacherB: Awaited<ReturnType<typeof createTestUser>>
  let studentA: Awaited<ReturnType<typeof createTestUser>>
  let platformAdmin: Awaited<ReturnType<typeof createTestUser>>
  let superAdmin: Awaited<ReturnType<typeof createTestUser>>
  let ownerAToken: string
  let peerAToken: string
  let principalAToken: string
  let teacherBToken: string
  let studentAToken: string
  let platformAdminToken: string
  let superAdminToken: string

  const tokenFor = (account: Awaited<ReturnType<typeof createTestUser>>, workspaceMode: 'work' | 'personal' = 'work') =>
    generateTestToken({ userId: account.user.id, username: account.user.username, workspaceMode, accountRole: account.user.accountRole })

  const organizationRequest = (token: string, organizationId: number) =>
    createAuthenticatedRequest(app, token, { organizationId: String(organizationId) })

  const schoolARequest = (token: string) => organizationRequest(token, schoolA.school.organizationId)
  const schoolBRequest = (token: string) => organizationRequest(token, schoolB.school.organizationId)

  beforeEach(async () => {
    schoolA = await createTestSchoolWithPrincipal('隔离测试学校 A')
    schoolB = await createTestSchoolWithPrincipal('隔离测试学校 B')
    ownerA = await createTestUser({ organization: { role: 'teacher', organizationId: schoolA.school.organizationId! } })
    peerA = await createTestUser({ organization: { role: 'teacher', organizationId: schoolA.school.organizationId! } })
    teacherB = await createTestUser({ organization: { role: 'teacher', organizationId: schoolB.school.organizationId! } })
    studentA = await createTestUser({ organization: { role: 'student', organizationId: schoolA.school.organizationId! } })
    platformAdmin = await createTestUser({ accountRole: 'platform_admin' })
    superAdmin = await createTestUser({ accountRole: 'super_admin' })

    ownerAToken = tokenFor(ownerA)
    peerAToken = tokenFor(peerA)
    teacherBToken = tokenFor(teacherB)
    studentAToken = tokenFor(studentA)
    platformAdminToken = tokenFor(platformAdmin)
    superAdminToken = tokenFor(superAdmin)
    principalAToken = generateTestToken({ userId: schoolA.principal.userId, username: schoolA.principal.username, workspaceMode: 'work', accountRole: 'user' })
  })

  async function createSchoolProblem(status: 'draft' | 'published' = 'draft', suffix = crypto.randomUUID()) {
    return organizationRequest(ownerAToken, schoolA.school.organizationId)
      .post('/api/problems')
      .send({
        title: `学校 A 题目 ${suffix}`,
        status,
        schoolId: schoolB.school.id,
        libraryScope: 'platform',
        platform: 'luogu',
        problemId: `A-${suffix}`,
        ojBindings: [{ platform: 'luogu', problemId: `A-${suffix}` }],
        statements: [{ format: 'markdown', language: 'zh', content: '校内题面', isVisible: true }],
        solutions: [{ format: 'markdown', language: 'zh', content: '隐藏题解', isVisible: false }],
      })
  }

  it('服务端强制归属当前学校，草稿仅作者和负责人可见', async () => {
    const created = await createSchoolProblem('draft')
    expect(created.status).toBe(201)
    const problem = await prisma.problem.findUniqueOrThrow({ where: { id: created.body.data.id } })
    expect(problem.libraryScope).toBe('school')
    expect(problem.libraryKey).toBe(`organization:${schoolA.school.organizationId}`)
    expect(problem.organizationId).toBe(schoolA.school.organizationId)
    expect(problem.status).toBe('draft')
    expect(problem.publishedAt).toBeNull()

    const ownerList = await organizationRequest(ownerAToken, schoolA.school.organizationId).get('/api/problems?library=school')
    const peerList = await organizationRequest(peerAToken, schoolA.school.organizationId).get('/api/problems?library=school')
    const principalList = await organizationRequest(principalAToken, schoolA.school.organizationId).get('/api/problems?library=school')
    const otherSchool = await organizationRequest(teacherBToken, schoolB.school.organizationId).get(`/api/problems/${problem.id}`)

    expect(ownerList.body.data.data.map((item: { id: number }) => item.id)).toContain(problem.id)
    expect(peerList.body.data.data.map((item: { id: number }) => item.id)).not.toContain(problem.id)
    expect(principalList.body.data.data.map((item: { id: number }) => item.id)).toContain(problem.id)
    expect(otherSchool.status).toBe(404)
  })

  it('发布后同校教师可使用，但不能编辑或读取隐藏题解与评测配置', async () => {
    const created = await createSchoolProblem('draft')
    const problemId = created.body.data.id as number
    const configured = await prisma.problem.update({ where: { id: problemId }, data: { judgeConfig: '{"secret":true}' } })

    const publish = await schoolARequest(ownerAToken)
      .put(`/api/problems/${problemId}`)
      .send({ status: 'published', expectedUpdatedAt: configured.updatedAt.toISOString() })
    expect(publish.status).toBe(200)
    expect(publish.body.data.publishedAt).toBeTruthy()

    const peerDetail = await schoolARequest(peerAToken).get(`/api/problems/${problemId}`)
    const peerEdit = await schoolARequest(peerAToken)
      .put(`/api/problems/${problemId}`)
      .send({ title: '越权修改', expectedUpdatedAt: publish.body.data.updatedAt })
    const principalEdit = await schoolARequest(principalAToken)
      .put(`/api/problems/${problemId}`)
      .send({ title: '负责人修改', expectedUpdatedAt: publish.body.data.updatedAt })

    expect(peerDetail.status).toBe(200)
    expect(peerDetail.body.data.solutions).toEqual([])
    expect(peerDetail.body.data.judgeConfig).toBeNull()
    expect(peerDetail.body.data.permissions.canEdit).toBe(false)
    expect(peerEdit.status).toBe(404)
    expect(principalEdit.status).toBe(200)
  })

  it('学生、其他学校和平台管理员不能枚举或直接读取学校题目', async () => {
    const created = await createSchoolProblem('published')
    const problemId = created.body.data.id as number

    const studentList = await schoolARequest(studentAToken).get('/api/problems?library=school')
    const studentDetail = await schoolARequest(studentAToken).get(`/api/problems/${problemId}`)
    const otherDetail = await schoolBRequest(teacherBToken).get(`/api/problems/${problemId}`)
    const platformDetail = await createAuthenticatedRequest(app, platformAdminToken).get(`/api/problems/${problemId}`)
    const superDetail = await createAuthenticatedRequest(app, superAdminToken).get(`/api/problems/${problemId}`)
    const personalSchoolList = await createAuthenticatedRequest(app, tokenFor(ownerA, 'personal')).get('/api/problems?library=school')

    expect(studentList.status).toBe(403)
    expect(studentList.body.code).toBe('TEACHER_ONLY')
    expect(studentDetail.status).toBe(404)
    expect(otherDetail.status).toBe(404)
    expect(platformDetail.status).toBe(404)
    expect(superDetail.status).toBe(404)
    expect(personalSchoolList.status).toBe(403)
    expect(personalSchoolList.body.code).toBe('TEACHER_ONLY')
  })


  it('创建时必须显式声明主身份，不能从附加来源推导', async () => {
    const bindingOnly = await schoolARequest(ownerAToken).post('/api/problems').send({
      title: '不能从附加来源推导',
      ojBindings: [{ platform: 'luogu', problemId: 'P1001' }],
    })
    expect(bindingOnly.status).toBe(422)
    expect(bindingOnly.body.code).toBe('API_CONTRACT_REQUEST_INVALID')

    const missingNumber = await schoolARequest(ownerAToken).post('/api/problems').send({
      title: '外部题必须带主题号', platform: 'luogu',
    })
    expect(missingNumber.status).toBe(400)
    expect(missingNumber.body.code).toBe('INVALID_PROBLEM_NUMBER')

    const manualCaritsNumber = await schoolARequest(ownerAToken).post('/api/problems').send({
      title: 'Carits 题号不能手工指定', platform: 'carits', problemId: '10086',
    })
    expect(manualCaritsNumber.status).toBe(400)
    expect(manualCaritsNumber.body.code).toBe('CARITS_PROBLEM_ID_SERVER_ASSIGNED')
  })

  it('并发创建 Carits 题从 1000 连续分配，归档后不回收', async () => {
    const created = await Promise.all(Array.from({ length: 8 }, (_, index) =>
      schoolARequest(ownerAToken).post('/api/problems').send({ title: `并发题目 ${index}`, platform: 'carits' }),
    ))
    created.forEach(result => expect(result.status, JSON.stringify(result.body)).toBe(201))
    expect(created.map(result => Number(result.body.data.problemId)).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 8 }, (_, index) => 1000 + index),
    )
    const removed = await schoolARequest(ownerAToken).delete(`/api/problems/${created[0].body.data.id}`)
    expect(removed.status).toBe(200)
    const next = await schoolARequest(ownerAToken).post('/api/problems').send({ title: '归档后新题', platform: 'carits' })
    expect(next.status).toBe(201)
    expect(next.body.data.problemId).toBe('1008')
  })

  it('Carits 草稿拒绝改号及切换主平台，普通内容仍可保存', async () => {
    const created = await schoolARequest(ownerAToken).post('/api/problems').send({ title: '固定题号', platform: 'carits' })
    expect(created.status).toBe(201)
    const problem = created.body.data
    const detail = await schoolARequest(ownerAToken).get(`/api/problems/${problem.id}`)
    expect(detail.body.data.permissions.canEditIdentity).toBe(false)
    for (const identity of [{ platform: 'carits', problemId: '9000' }, { platform: 'luogu', problemId: 'P1000' }]) {
      const changed = await schoolARequest(ownerAToken).put(`/api/problems/${problem.id}`).send({ ...identity, expectedUpdatedAt: problem.updatedAt })
      expect(changed.status).toBe(400)
      expect(changed.body.code).toBe('CARITS_PROBLEM_ID_IMMUTABLE')
    }
    const saved = await schoolARequest(ownerAToken).put(`/api/problems/${problem.id}`).send({
      title: '正常编辑标题', platform: 'carits', problemId: problem.problemId, expectedUpdatedAt: problem.updatedAt,
    })
    expect(saved.status).toBe(200)
    expect(saved.body.data.problemId).toBe(problem.problemId)
  })

  it('外部草稿不能手工改入 Carits，但仍可修正外部原题号', async () => {
    const created = await createSchoolProblem()
    const problem = created.body.data
    const rejected = await schoolARequest(ownerAToken).put(`/api/problems/${problem.id}`).send({
      platform: 'carits', problemId: '9000', expectedUpdatedAt: problem.updatedAt,
    })
    expect(rejected.status).toBe(400)
    expect(rejected.body.code).toBe('CARITS_PROBLEM_ID_IMMUTABLE')
    const corrected = await schoolARequest(ownerAToken).put(`/api/problems/${problem.id}`).send({
      platform: 'luogu', problemId: 'P2000', expectedUpdatedAt: problem.updatedAt,
    })
    expect(corrected.status).toBe(200)
    expect(corrected.body.data.problemId).toBe('P2000')
  })

  it('不同学校可使用相同 OJ 题号，同校重复创建被拒绝', async () => {
    const payload = {
      title: 'P1000 学校副本',
      status: 'published',
      platform: 'luogu',
      problemId: 'P1000',
      ojBindings: [{ platform: 'luogu', problemId: 'P1000' }],
    }
    const schoolAProblem = await schoolARequest(ownerAToken).post('/api/problems').send(payload)
    const duplicateA = await schoolARequest(peerAToken).post('/api/problems').send(payload)
    const schoolBProblem = await schoolBRequest(teacherBToken).post('/api/problems').send(payload)

    expect(schoolAProblem.status).toBe(201)
    expect(duplicateA.status).toBe(409)
    expect(schoolBProblem.status).toBe(201)
    expect(schoolBProblem.body.data.id).not.toBe(schoolAProblem.body.data.id)
  })

  it('题目与题面版本在创建和更新失败时保持原子性', async () => {
    const createId = `ATOMIC-${crypto.randomUUID()}`
    const rejectedCreate = await schoolARequest(ownerAToken)
      .post('/api/problems')
      .send({
        title: '不应留下的半成品题目',
        platform: 'luogu',
        problemId: createId,
        ojBindings: [{ platform: 'luogu', problemId: createId }],
        statements: [{ content: '缺少 format' }],
      })
    expect(rejectedCreate.status).toBe(422)
    expect(rejectedCreate.body.code).toBe('API_CONTRACT_REQUEST_INVALID')
    expect(await prisma.problem.count({ where: {
      organizationId: schoolA.school.organizationId,
      platform: 'luogu',
      problemId: createId,
    } })).toBe(0)

    const created = await createSchoolProblem('draft')
    const originalTitle = created.body.data.title as string
    const rejectedUpdate = await schoolARequest(ownerAToken)
      .put(`/api/problems/${created.body.data.id}`)
      .send({ title: '不应提交的标题', expectedUpdatedAt: created.body.data.updatedAt, statements: [{ content: '缺少 format' }], solutions: [] })
    expect(rejectedUpdate.status).toBe(422)
    expect(rejectedUpdate.body.code).toBe('API_CONTRACT_REQUEST_INVALID')
    expect((await prisma.problem.findUniqueOrThrow({ where: { id: created.body.data.id } })).title).toBe(originalTitle)
  })

  it('平台题复制为本校独立草稿，重复复制返回已有副本', async () => {
    const platformProblem = await createAuthenticatedRequest(app, platformAdminToken)
      .post('/api/problems')
      .send({
        title: '平台复制源题',
        status: 'published',
        platform: 'codeforces',
        problemId: '1000A',
        ojBindings: [{ platform: 'codeforces', problemId: '1000A' }],
        statements: [{ format: 'markdown', language: 'zh', content: '平台题面', isVisible: true }],
      })
    expect(platformProblem.status).toBe(201)

    const firstCopy = await schoolARequest(ownerAToken)
      .post(`/api/problems/${platformProblem.body.data.id}/copy-to-school`)
    const duplicateCopy = await schoolARequest(peerAToken)
      .post(`/api/problems/${platformProblem.body.data.id}/copy-to-school`)
    const otherSchoolCopy = await schoolBRequest(teacherBToken)
      .post(`/api/problems/${platformProblem.body.data.id}/copy-to-school`)

    expect(firstCopy.status).toBe(201)
    expect(firstCopy.body.data.problem.status).toBe('draft')
    expect(firstCopy.body.data.problem.organizationId).toBe(schoolA.school.organizationId)
    expect(firstCopy.body.data.problem.sourceProblemId).toBe(platformProblem.body.data.id)
    expect(duplicateCopy.status).toBe(409)
    expect(duplicateCopy.body.code).toBe('SCHOOL_PROBLEM_EXISTS')
    expect(duplicateCopy.body.data.id).toBe(firstCopy.body.data.problem.id)
    expect(otherSchoolCopy.status).toBe(201)
    expect(otherSchoolCopy.body.data.problem.organizationId).toBe(schoolB.school.organizationId)
  })

  it('同外部题号的平台题与校内副本不会混用提交记录', async () => {
    const externalId = `IDENTITY-${crypto.randomUUID()}`
    const platformProblem = await createAuthenticatedRequest(app, platformAdminToken)
      .post('/api/problems')
      .send({
        title: '提交身份平台原题',
        status: 'published',
        platform: 'codeforces',
        problemId: externalId,
        ojBindings: [{ platform: 'codeforces', problemId: externalId }],
      })
    expect(platformProblem.status).toBe(201)

    const copied = await schoolARequest(ownerAToken)
      .post(`/api/problems/${platformProblem.body.data.id}/copy-to-school`)
    expect(copied.status).toBe(201)
    const schoolProblemId = copied.body.data.problem.id as number
    const schoolProblem = await prisma.problem.findUniqueOrThrow({ where: { id: schoolProblemId } })
    expect((await schoolARequest(ownerAToken).put(`/api/problems/${schoolProblemId}`).send({ status: 'published', expectedUpdatedAt: schoolProblem.updatedAt.toISOString() })).status).toBe(200)

    const common = {
      userId: ownerA.user.id,
      oj: 'codeforces',
      problemId: externalId,
      language: 'cpp17',
      code: 'int main(){}',
      codeLength: 12,
      submitMethod: 'local',
      submitScope: 'problem',
      workspaceScope: 'campus',
      organizationId: schoolA.school.organizationId,
    }
    const platformSubmission = await prisma.submission.create({
      data: { ...common, problemInternalId: String(platformProblem.body.data.id) },
    })
    const schoolSubmission = await prisma.submission.create({
      data: { ...common, problemInternalId: String(schoolProblemId) },
    })
    const ambiguousLegacySubmission = await prisma.submission.create({
      data: { ...common, problemInternalId: null },
    })

    const platformHistory = await schoolARequest(ownerAToken)
      .get(`/api/problems/${platformProblem.body.data.id}/submissions?pageSize=100`)
    const schoolHistory = await schoolARequest(ownerAToken)
      .get(`/api/problems/${schoolProblemId}/submissions?pageSize=100`)

    expect(platformHistory.status).toBe(200)
    expect(schoolHistory.status).toBe(200)
    expect(platformHistory.body.data.submissions.map((item: { id: number }) => item.id)).toContain(platformSubmission.id)
    expect(platformHistory.body.data.submissions.map((item: { id: number }) => item.id)).not.toContain(schoolSubmission.id)
    expect(schoolHistory.body.data.submissions.map((item: { id: number }) => item.id)).toContain(schoolSubmission.id)
    expect(schoolHistory.body.data.submissions.map((item: { id: number }) => item.id)).not.toContain(platformSubmission.id)
    expect(platformHistory.body.data.submissions.map((item: { id: number }) => item.id)).not.toContain(ambiguousLegacySubmission.id)
    expect(schoolHistory.body.data.submissions.map((item: { id: number }) => item.id)).not.toContain(ambiguousLegacySubmission.id)
  })

  it('平台题库统一展示所有已注册平台，并支持按具体平台筛选', async () => {
    const client = createAuthenticatedRequest(app, platformAdminToken)
    const carits = await client.post('/api/problems').send({
      title: 'Carits 统一题库题',
      platform: 'carits',
      status: 'published',
      statements: [{ format: 'markdown', language: 'zh', content: 'Carits 题面', isVisible: true }],
    })
    const codeforces = await client.post('/api/problems').send({
      title: 'Codeforces 统一题库题',
      status: 'published',
      platform: 'codeforces',
      problemId: 'GROUP-1000A',
      ojBindings: [{ platform: 'codeforces', problemId: 'GROUP-1000A' }],
      statements: [{ format: 'markdown', language: 'zh', content: 'Codeforces 题面', isVisible: true }],
    })
    const luogu = await client.post('/api/problems').send({
      title: '洛谷统一题库题',
      status: 'published',
      platform: 'luogu',
      problemId: 'GROUP-P1000',
      ojBindings: [{ platform: 'luogu', problemId: 'GROUP-P1000' }],
      statements: [{ format: 'markdown', language: 'zh', content: '洛谷题面', isVisible: true }],
    })
    expect(carits.status).toBe(201)
    expect(codeforces.status).toBe(201)
    expect(luogu.status).toBe(201)

    const viewer = createAuthenticatedRequest(app, tokenFor(ownerA, 'personal'))
    const allPlatforms = await viewer.get('/api/problems?library=platform&pageSize=100')
    const caritsOnly = await viewer.get('/api/problems?library=platform&platform=carits&pageSize=100')
    const luoguOnly = await viewer.get('/api/problems?library=platform&platform=luogu&pageSize=100')
    const codeforcesSearch = await viewer.get('/api/problems?library=platform&keyword=Codeforces&pageSize=100')
    const codeforcesNumberSearch = await viewer.get('/api/problems?library=platform&keyword=group-1000a&pageSize=100')
    const qualifiedNumberSearch = await viewer.get('/api/problems?library=platform&keyword=Codeforces%3A%20GROUP-1000A&pageSize=100')
    const conflictingPlatformSearch = await viewer.get('/api/problems?library=platform&platform=luogu&keyword=Codeforces%3A%20GROUP-1000A&pageSize=100')

    const idsOf = (response: { body: { data: { data: Array<{ id: number }> } } }) => response.body.data.data.map(item => item.id)
    expect(idsOf(allPlatforms)).toEqual(expect.arrayContaining([carits.body.data.id, codeforces.body.data.id, luogu.body.data.id]))
    expect(idsOf(caritsOnly)).toContain(carits.body.data.id)
    expect(idsOf(caritsOnly)).not.toContain(codeforces.body.data.id)
    expect(idsOf(caritsOnly)).not.toContain(luogu.body.data.id)
    expect(idsOf(luoguOnly)).toContain(luogu.body.data.id)
    expect(idsOf(luoguOnly)).not.toContain(codeforces.body.data.id)
    expect(idsOf(codeforcesSearch)).toContain(codeforces.body.data.id)
    expect(idsOf(codeforcesNumberSearch)).toEqual([codeforces.body.data.id])
    expect(idsOf(qualifiedNumberSearch)).toEqual([codeforces.body.data.id])
    expect(conflictingPlatformSearch.body.data.total).toBe(0)
    expect(codeforcesSearch.body.data.data.some((item: { id: number }) => item.id === luogu.body.data.id)).toBe(false)
    expect(allPlatforms.body.data.total).toBeGreaterThanOrEqual(3)
  })

  it('附件、文件元数据、测试数据与 AI 操作沿用同一学校边界', async () => {
    const created = await createSchoolProblem('published')
    const problemId = created.body.data.id as number
    const file = await prisma.file.create({
      data: {
        relativePath: 'private/problem-attachments',
        fileName: 'isolation.txt',
        originalName: 'isolation.txt',
        mimeType: 'text/plain',
        fileSize: 4,
        accessLevel: 'private',
        isPublic: false,
        ownerType: 'problem',
        ownerId: String(problemId),
        category: 'attachment',
      },
    })
    const fileId = file.id
    const fileUrl = `/api/files/${fileId}/download`
    await prisma.problemAttachment.create({
      data: { problemId, fileName: 'isolation.txt', fileSize: 4, fileUrl },
    })

    const ownerAttachments = await schoolARequest(ownerAToken).get(`/api/problems/${problemId}/attachments`)
    const studentAttachments = await schoolARequest(studentAToken).get(`/api/problems/${problemId}/attachments`)
    const otherAttachments = await schoolBRequest(teacherBToken).get(`/api/problems/${problemId}/attachments`)
    const adminFileMetadata = await createAuthenticatedRequest(app, platformAdminToken).get(`/api/files/${fileId}`)
    const ownerTestdata = await schoolARequest(ownerAToken).get(`/api/problems/${problemId}/testdata`)
    const peerTestdata = await schoolARequest(peerAToken).get(`/api/problems/${problemId}/testdata`)
    const otherTestdata = await schoolBRequest(teacherBToken).get(`/api/problems/${problemId}/testdata`)
    const adminAi = await createAuthenticatedRequest(app, platformAdminToken)
      .post(`/api/problems/${problemId}/ai/format`)
      .send({})

    expect(ownerAttachments.status).toBe(200)
    expect(studentAttachments.status).toBe(404)
    expect(otherAttachments.status).toBe(404)
    expect(adminFileMetadata.status).toBe(404)
    expect(ownerTestdata.status).toBe(200)
    expect(peerTestdata.status).toBe(403)
    expect(otherTestdata.status).toBe(404)
    expect(adminAi.status).toBe(404)
  })

  it('学生只能通过已授权题单上下文读取题面与被引用文件', async () => {
    const created = await createSchoolProblem('published')
    const problemId = created.body.data.id as number
    const uploaded = await fileService.upload(Buffer.from('题单附件'), {
      category: 'attachment',
      ownerType: 'problem',
      ownerId: String(problemId),
      originalName: 'list-context.txt',
      mimeType: 'text/plain',
      isPublic: false,
    })
    trackUploadedFile(uploaded)
    await prisma.problemAttachment.create({
      data: {
        problemId,
        fileName: uploaded.originalName,
        fileSize: uploaded.fileSize,
        fileUrl: uploaded.fileUrl,
      },
    })

    const entryId = crypto.randomUUID()
    const list = await prisma.problemList.create({
      data: {
        title: '授权题单',
        ownerId: String(ownerA.user.id),
        ownerType: 'teacher',
        scope: 'campus',
        organizationId: schoolA.school.organizationId,
        ProblemListSection: {
          create: {
            title: '默认章节',
            ProblemListEntry: { create: { id: entryId, problemId } },
          },
        },
        ProblemListShare: {
          create: {
            id: crypto.randomUUID(),
            targetType: 'student',
            targetId: String(studentA.user.id),
            permission: 'view',
            sharedBy: String(ownerA.user.id),
          },
        },
      },
    })

    const listId = list.id
    // 同题未引用文件和测试数据不能因题单授权而泄露。
    const unreferenced = await fileService.upload(Buffer.from('未引用内容'), {
      category: 'attachment', ownerType: 'problem', ownerId: String(problemId),
      originalName: 'unreferenced.txt', mimeType: 'text/plain', isPublic: false,
    })
    trackUploadedFile(unreferenced)
    const testdata = await fileService.upload(Buffer.from('隐藏测试数据'), {
      category: 'testdata', ownerType: 'problem', ownerId: String(problemId),
      originalName: 'hidden.in', mimeType: 'text/plain', isPublic: false,
    })
    trackUploadedFile(testdata)
    await prisma.problemAttachment.create({ data: {
      problemId, fileName: testdata.originalName, fileSize: testdata.fileSize, fileUrl: testdata.fileUrl,
    } })
    const contextualProblem = await schoolARequest(studentAToken)
      .get(`/api/problem-lists/${listId}/entries/${entryId}/problem`)
    const contextualFile = await schoolARequest(studentAToken)
      .get(`/api/problem-lists/${listId}/entries/${entryId}/files/${uploaded.id}`)
    const rawProblem = await schoolARequest(studentAToken).get(`/api/problems/${problemId}`)
    const swappedEntry = await schoolARequest(studentAToken)
      .get(`/api/problem-lists/${listId}/entries/${crypto.randomUUID()}/files/${uploaded.id}`)
    const otherSchoolContext = await schoolBRequest(teacherBToken)
      .get(`/api/problem-lists/${listId}/entries/${entryId}/problem`)

    for (const fileId of [unreferenced.id, testdata.id, 2147483647]) {
      const denied = await schoolARequest(studentAToken)
        .get(`/api/problem-lists/${listId}/entries/${entryId}/files/${fileId}`)
      expect(denied.status).toBe(404)
      expect(denied.body.success).toBe(false)
    }
    for (const fileId of [crypto.randomUUID(), 'NaN', '0', '-1', '1.5', '2147483648']) {
      const invalid = await schoolARequest(studentAToken)
        .get(`/api/problem-lists/${listId}/entries/${entryId}/files/${fileId}`)
      expect(invalid.status).toBe(400)
      expect(invalid.body.success).toBe(false)
      expect(invalid.body.code).toBe('INVALID_FILE_ID')
    }

    expect(contextualProblem.status).toBe(200)
    expect(contextualProblem.body.data.attachments[0].fileUrl)
      .toBe(`/api/problem-lists/${listId}/entries/${entryId}/files/${uploaded.id}`)
    expect(contextualProblem.body.data.solutions).toBeUndefined()
    expect(contextualFile.status).toBe(200)
    expect(contextualFile.text).toBe('题单附件')
    expect(rawProblem.status).toBe(404)
    expect(swappedEntry.status).toBe(404)
    expect(otherSchoolContext.status).toBe(404)
    await prisma.problemListShare.deleteMany({ where: { problemListId: listId } })
    expect((await schoolARequest(studentAToken)
      .get(`/api/problem-lists/${listId}/entries/${entryId}/problem`)).status).toBe(404)
    expect((await schoolARequest(studentAToken)
      .get(`/api/problem-lists/${listId}/entries/${entryId}/files/${uploaded.id}`)).status).toBe(404)
  })

  it('公开个人题面 PDF 仍受学校题目边界约束', async () => {
    const created = await createSchoolProblem('published')
    const problemId = created.body.data.id as number
    const version = await schoolARequest(ownerAToken)
      .post(`/api/problems/${problemId}/statement-versions`)
      .send({
        name: '学校公开版本',
        language: 'zh',
        visibility: 'public',
        source: { type: 'blank' },
      })
    expect(version.status).toBe(201)
    const versionId = version.body.data.id as number
    const uploaded = await request(app)
      .post(`/api/problems/${problemId}/statement-versions/${versionId}/pdf`)
      .set('Cookie', `oi_session=${ownerAToken}`)
      .set('X-OI-Organization-ID', String(schoolA.school.organizationId))
      .attach('file', Buffer.from('%PDF-1.4\nschool statement'), {
        filename: 'statement.pdf',
        contentType: 'application/pdf',
      })
    if (uploaded.status === 200) {
      const content = await prisma.userProblemContent.findUniqueOrThrow({ where: { id: Number(versionId) } })
      const file = await prisma.file.findUniqueOrThrow({ where: { id: Number(content.fileId) } })
      trackUploadedFile(file)
    }
    expect(uploaded.status).toBe(200)
    expect((await schoolARequest(ownerAToken)
      .get(`/api/problems/${problemId}/statement-versions/${versionId}/file`)).status).toBe(200)
    expect((await schoolBRequest(teacherBToken)
      .get(`/api/problems/${problemId}/statement-versions/${versionId}/file`)).status).toBe(404)
  })

  it('匿名请求保持 401', async () => {
    const response = await request(app).get('/api/problems?library=school')
    expect(response.status).toBe(401)
  })
})
