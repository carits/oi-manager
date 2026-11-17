import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../src/prisma'
import { createTestUser, createTestSchool, createTestTeam } from './helpers/testUser'
import { createTestProblem } from './helpers/problemListHelpers'
import { acceptDataContributionWork, acceptDataContributionWorkByManager, createDataContributionWork, recordDataContributionEvaluationByManager } from '../src/modules/contribution/application/data-contribution-v2.service'
import { getSlotJudgeReadiness } from '../src/modules/problem/problem.judge-readiness.service'
import { assertDataProductDeliverable } from '../src/modules/data-market/data-market.service'
import { ingestTestdataObject } from '../src/modules/problem/problem.testset-slot.service'
import { getTestdataBlobStore, problemBlobKey } from '../src/modules/storage/blob-store'
import { getOrganizationInbox } from '../src/modules/dashboard/application/organization-inbox.service'
import { listGuardianLinks } from '../src/modules/guardian/guardian.service'
import { requestFileDeletion, processFileDeletion } from '../src/lib/file-deletion'
import { STORAGE_ROOT, STORAGE_DIRS } from '../src/config/storage'
import { prepareAdmissionCandidate } from '../src/modules/problem/platform-admission-copy.service'
import { hashQualityEvidence } from '../src/modules/problem/problem.quality-hash'

// 这里只替代物理 Judge 就绪检查；来源、槽、对象、事务、权限和文件均使用真实隔离资源。
vi.mock('../src/modules/problem/problem.judge-readiness.service', () => ({ getSlotJudgeReadiness: vi.fn(async () => ({ ready: true })) }))

async function contributionFixture(oi = false) {
  const manager = await createTestUser({ accountRole: 'platform_admin' })
  const actor = await createTestUser()
  const problem = await createTestProblem({ ownerId: manager.user.id })
  if (oi) await prisma.problem.update({ where: { id: problem.id }, data: { problemType: 'oi' } })
  const input = await ingestTestdataObject(problem.id, Buffer.from('1\n'))
  const output = await ingestTestdataObject(problem.id, Buffer.from('2\n'))
  await prisma.problemTestSetSlot.create({ data: { problemId: problem.id, slot: 'STABLE', mode: oi ? 'oi' : 'acm', source: 'test', graphHash: 'a'.repeat(64), judgeConfig: '{}', judgeConfigHash: 'b'.repeat(64), materializedPath: 'test' } })
  const pair = { id: crypto.randomUUID(), problemId: problem.id, slot: 'STABLE' as const, inputObjectId: input.id, outputObjectId: output.id, inputName: '1.in', outputName: '1.out', orderIndex: 0 }
  if (oi) {
    const subtask = await prisma.problemTestSetSlotSubtask.create({ data: { problemId: problem.id, slot: 'STABLE', subtaskId: 7, score: 100, orderIndex: 0 } })
    const group = await prisma.problemTestSetSlotGroup.create({ data: { problemId: problem.id, slot: 'STABLE', subtaskId: subtask.id, key: 'g', name: '正式组', kind: 'official' } })
    await prisma.problemTestSetSlotGroupCase.create({ data: { ...pair, groupId: group.id } })
  } else await prisma.problemTestSetSlotCase.create({ data: pair })
  const operation = await prisma.testdataOperation.create({ data: { problemId: problem.id, kind: 'IMPORT', state: 'SUCCEEDED', source: 'test', requestHash: crypto.randomUUID(), actorUserId: String(actor.user.id), metadata: { source: 'official', files: [{ filename: '1.in', sha256: input.sha256 }, { filename: '1.out', sha256: output.sha256 }] } } })
  const submission = { problemId: problem.id, inputSha256: input.sha256, outputSha256: output.sha256, contributorUserId: actor.user.id, sourceKind: 'UPLOAD' as const, sourceRef: operation.id }
  const created = await prisma.$transaction(tx => createDataContributionWork(tx, { ...submission, baseScopeKey: 'attacker:arbitrary' }))
  return { problem, actor, input, output, operation, created, submission, manager: { userId: manager.user.id, username: manager.user.username, accountRole: 'platform_admin' as const } }
}

describe('审查贡献事实与事务回归', () => {
  beforeEach(() => { vi.mocked(getSlotJudgeReadiness).mockResolvedValue({ ready: true } as any) })

  it('返回冲突之后等待正式集的状态仍已提交', async () => {
    const f = await contributionFixture()
    await prisma.problemTestSetSlot.update({ where: { problemId_slot: { problemId: f.problem.id, slot: 'STABLE' } }, data: { writerGateClosed: true } })
    await expect(acceptDataContributionWorkByManager(f.manager, f.created.work.id)).rejects.toMatchObject({ code: 'DATA_CONTRIBUTION_STABLE_STALE' })
    expect((await prisma.dataContributionWork.findUniqueOrThrow({ where: { id: f.created.work.id } })).status).toBe('WAITING_STABLE')
  })

  it('等待 Judge 和等待价值证据都不会被错误响应回滚', async () => {
    const f = await contributionFixture()
    vi.mocked(getSlotJudgeReadiness).mockResolvedValue({ ready: false } as any)
    await expect(acceptDataContributionWorkByManager(f.manager, f.created.work.id)).rejects.toMatchObject({ code: 'DATA_CONTRIBUTION_JUDGE_NOT_READY' })
    expect((await prisma.dataContributionWork.findUniqueOrThrow({ where: { id: f.created.work.id } })).status).toBe('WAITING_JUDGE')
    vi.mocked(getSlotJudgeReadiness).mockResolvedValue({ ready: true } as any)
    await prisma.dataContributionFillState.create({ data: { problemId: f.problem.id, scopeKey: 'acm:0', fullCapacity: 100, firstFullAt: new Date() } })
    await expect(acceptDataContributionWorkByManager(f.manager, f.created.work.id)).rejects.toMatchObject({ code: 'WAITING_VALUE_EVIDENCE' })
    expect((await prisma.dataContributionWork.findUniqueOrThrow({ where: { id: f.created.work.id } })).status).toBe('WAITING_VALUE_EVIDENCE')
  })

  it('拒绝伪造摘要、未归属上传和人工通过结论', async () => {
    const f = await contributionFixture()
    await prisma.dataContributionWork.update({ where: { id: f.created.work.id }, data: { outputSha256: 'f'.repeat(64) } })
    await expect(acceptDataContributionWorkByManager(f.manager, f.created.work.id)).rejects.toMatchObject({ code: 'DATA_CONTRIBUTION_SOURCE_UNVERIFIED' })
    await prisma.dataContributionWork.update({ where: { id: f.created.work.id }, data: { outputSha256: f.output.sha256 } })
    await prisma.testdataOperation.update({ where: { id: f.operation.id }, data: { actorUserId: String(f.manager.userId) } })
    await expect(acceptDataContributionWorkByManager(f.manager, f.created.work.id)).rejects.toMatchObject({ code: 'DATA_CONTRIBUTION_SOURCE_UNVERIFIED' })
    await prisma.testdataOperation.update({ where: { id: f.operation.id }, data: { actorUserId: String(f.actor.user.id) } })
    await expect(recordDataContributionEvaluationByManager(f.manager, f.created.work.id)).rejects.toMatchObject({ code: 'DATA_VALUE_EVIDENCE_INCOMPLETE' })
    expect(await prisma.contributionEvent.count({ where: { sourceId: f.created.work.id } })).toBe(0)
  })

  it('规范范围、同一贡献并发幂等，重复内容不给他人返回原工作', async () => {
    const f = await contributionFixture(true)
    expect(f.created.work.baseScopeKey).toBe('oi:pending')
    const results = await Promise.all([acceptDataContributionWorkByManager(f.manager, f.created.work.id), acceptDataContributionWorkByManager(f.manager, f.created.work.id)])
    expect(results.every(work => work.status === 'ACCEPTED' && work.baseScopeKey === 'oi:subtask:7')).toBe(true)
    expect(await prisma.contributionEvent.count({ where: { sourceId: f.created.work.id } })).toBe(1)
    const other = await createTestUser()
    await expect(prisma.$transaction(tx => createDataContributionWork(tx, { ...f.submission, contributorUserId: other.user.id }))).rejects.toMatchObject({ code: 'DATA_CONTRIBUTION_DUPLICATE' })
  })

  it('OI 全题上限由题型触发，不能更换分组键绕过', async () => {
    const f = await contributionFixture(true)
    await prisma.dataContributionWork.createMany({ data: Array.from({ length: 150 }, (_, index) => ({
      problemId: f.problem.id, inputSha256: crypto.createHash('sha256').update(`historic-${index}`).digest('hex'), outputSha256: f.output.sha256,
      contributorUserId: f.actor.user.id, sourceKind: 'UPLOAD', sourceRef: 'verified-history', status: 'ACCEPTED', valueClass: 'BASE',
      baseScopeKey: 'oi:subtask:999', valueEvidence: { proofVersion: 1 },
    })) })
    await expect(acceptDataContributionWorkByManager(f.manager, f.created.work.id)).rejects.toMatchObject({ code: 'DATA_CONTRIBUTION_GLOBAL_CAP_REACHED' })
    expect(await prisma.contributionEvent.count({ where: { sourceId: f.created.work.id } })).toBe(0)
  })

  it('没有服务端范围证明的历史 OI 数据不能通过空 JSON 绕过容量', async () => {
    const f = await contributionFixture(true)
    await prisma.dataContributionWork.createMany({ data: Array.from({ length: 10 }, (_, index) => ({
      problemId: f.problem.id, inputSha256: crypto.createHash('sha256').update(`legacy-${index}`).digest('hex'), outputSha256: f.output.sha256,
      contributorUserId: f.actor.user.id, sourceKind: 'UPLOAD', sourceRef: 'legacy', status: 'ACCEPTED', valueClass: 'BASE', baseScopeKey: 'attacker:old', valueEvidence: {},
    })) })
    await expect(acceptDataContributionWorkByManager(f.manager, f.created.work.id)).rejects.toMatchObject({ code: 'WAITING_VALUE_EVIDENCE' })
    expect(await prisma.contributionEvent.count({ where: { sourceId: f.created.work.id } })).toBe(0)
  })

  it('组织存在不代表贡献者是成员', async () => {
    const f = await contributionFixture()
    const school = await createTestSchool()
    await expect(prisma.$transaction(tx => createDataContributionWork(tx, { ...f.submission, inputSha256: 'e'.repeat(64), attributionOrganizationId: school.id }))).rejects.toMatchObject({ code: 'CONTRIBUTION_MEMBERSHIP_REQUIRED' })
  })

  it('只有同一对正式数据才可采用，样例不能获得贡献', async () => {
    const f = await contributionFixture()
    await prisma.problemTestSetSlotCase.updateMany({ where: { problemId: f.problem.id }, data: { source: 'sample' } })
    const result = await prisma.$transaction(tx => acceptDataContributionWork(tx, f.created.work.id))
    expect(result.status).toBe('WAITING_STABLE')
    expect(await prisma.contributionEvent.count({ where: { sourceId: f.created.work.id } })).toBe(0)
  })
})

describe('交付和文件完整性', () => {
  it('收录复制遇到损坏字节中断，重试继续同一目标且不重复登记', async () => {
    const f = await contributionFixture()
    const target = await createTestProblem({ ownerId: f.manager.userId })
    const admission = await prisma.platformProblemAdmission.create({ data: { sourceProblemId: f.problem.id, applicantUserId: f.actor.user.id, status: 'SUBMITTED' } })
    const frozen = {
      source: { id: f.problem.id }, programs: [], config: null, crossVersionIds: [], dependencies: {},
      slots: [{ slot: 'STABLE', graphHash: 'a'.repeat(64), fencingToken: 0, judgeConfig: 'mode: acm', spec: { mode: 'acm', cases: [{ inputName: '1.in', outputName: '1.out', inputObjectId: f.input.id, outputObjectId: f.output.id, source: 'official' }] } }],
      objects: [{ ...f.input, filename: '1.in' }, { ...f.output, filename: '1.out' }],
    }
    const snapshot = JSON.parse(JSON.stringify(frozen))
    await prisma.platformAdmissionCandidate.create({ data: { admissionId: admission.id, targetProblemId: target.id, snapshotHash: hashQualityEvidence(snapshot), frozenSnapshot: snapshot, progress: { contentCopied: true } } })
    const store = getTestdataBlobStore(), key = problemBlobKey(String(f.problem.id), f.input.storageKey)
    await store.put(key, Buffer.from('x\n'))
    try {
      await expect(prepareAdmissionCandidate(f.manager, admission.id)).rejects.toThrow('ADMISSION_SOURCE_BYTES_CHANGED')
      const failed = await prisma.platformAdmissionCandidate.findUniqueOrThrow({ where: { admissionId: admission.id } })
      expect(failed).toMatchObject({ targetProblemId: target.id, leaseToken: null, lastError: 'ADMISSION_SOURCE_BYTES_CHANGED' })
      expect(await prisma.testdataFile.count({ where: { problemId: target.id } })).toBe(0)
      await store.put(key, Buffer.from('1\n'))
      const resumed = await prepareAdmissionCandidate(f.manager, admission.id)
      expect(resumed).toMatchObject({ targetProblemId: target.id, stage: 'awaiting_program_verification', lastError: null })
      expect(Object.keys((resumed.progress as any).pairs)).toHaveLength(1)
      expect(await prisma.testdataFile.count({ where: { problemId: target.id } })).toBe(2)
      await prepareAdmissionCandidate(f.manager, admission.id)
      expect(await prisma.testdataFile.count({ where: { problemId: target.id } })).toBe(2)
    } finally { await store.put(key, Buffer.from('1\n')) }
  })

  it('检查真实对象摘要，拒绝 Judge 本地引用和坏字节', async () => {
    const f = await contributionFixture()
    await expect(prisma.$transaction(tx => assertDataProductDeliverable(tx, f.problem.id, 'STABLE'))).resolves.toBeUndefined()
    await prisma.testdataObject.update({ where: { id: f.input.id }, data: { storageKey: 'judge-local/' + f.input.sha256 } })
    await expect(prisma.$transaction(tx => assertDataProductDeliverable(tx, f.problem.id, 'STABLE'))).rejects.toMatchObject({ code: 'DATA_DELIVERY_STORAGE_UNAVAILABLE' })
    await prisma.testdataObject.update({ where: { id: f.input.id }, data: { storageKey: f.input.storageKey } })
    await getTestdataBlobStore().put(problemBlobKey(String(f.problem.id), f.input.storageKey), Buffer.from('bad'))
    await expect(prisma.$transaction(tx => assertDataProductDeliverable(tx, f.problem.id, 'STABLE'))).rejects.toMatchObject({ code: 'DATA_DELIVERY_STORAGE_UNAVAILABLE' })
    await getTestdataBlobStore().put(problemBlobKey(String(f.problem.id), f.input.storageKey), Buffer.from('1\n'))
  })

  it('移动已成功但完成记录写入失败时仍可恢复，不能留下有效文件假象', async () => {
    const bytes = Buffer.from('durable-delete')
    const file = await prisma.file.create({ data: { relativePath: 'private/review', fileName: crypto.randomUUID() + '.txt', originalName: '事务附件.txt', mimeType: 'text/plain', fileSize: bytes.length, sha256Hash: crypto.createHash('sha256').update(bytes).digest('hex'), ownerType: 'user', ownerId: '1', category: 'attachment' } })
    const source = path.join(STORAGE_ROOT, file.relativePath, file.fileName)
    await fs.mkdir(path.dirname(source), { recursive: true }); await fs.writeFile(source, bytes)
    await prisma.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION review_fail_delete_completion() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'review injected completion failure'; END $$`)
    await prisma.$executeRawUnsafe(`CREATE TRIGGER review_fail_delete_completion BEFORE UPDATE ON "FileDeletionJob" FOR EACH ROW WHEN (NEW.status = 'SUCCEEDED') EXECUTE FUNCTION review_fail_delete_completion()`)
    try {
      await requestFileDeletion(file.id, 'SOFT')
      const job = await prisma.fileDeletionJob.findUniqueOrThrow({ where: { fileId: file.id } })
      expect(job.status).toBe('PENDING')
      expect((await prisma.file.findUniqueOrThrow({ where: { id: file.id } })).status).toBe('deleted')
      expect(await fs.readFile(path.join(STORAGE_ROOT, STORAGE_DIRS.trash, job.trashName))).toEqual(bytes)
      await prisma.$executeRawUnsafe('DROP TRIGGER review_fail_delete_completion ON "FileDeletionJob"')
      await processFileDeletion(job.id)
      expect((await prisma.fileDeletionJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe('SUCCEEDED')
    } finally {
      await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS review_fail_delete_completion ON "FileDeletionJob"')
      await prisma.$executeRawUnsafe('DROP FUNCTION IF EXISTS review_fail_delete_completion()')
    }
  })

  it('文件丢失时保留墓碑和重试；原件恢复后可继续回收', async () => {
    const bytes = Buffer.from('attachment')
    const file = await prisma.file.create({ data: { relativePath: 'private/review', fileName: crypto.randomUUID() + '.txt', originalName: '附件.txt', mimeType: 'text/plain', fileSize: bytes.length, sha256Hash: crypto.createHash('sha256').update(bytes).digest('hex'), ownerType: 'user', ownerId: '1', category: 'attachment' } })
    await requestFileDeletion(file.id, 'SOFT')
    const job = await prisma.fileDeletionJob.findUniqueOrThrow({ where: { fileId: file.id } })
    expect(job).toMatchObject({ status: 'PENDING', lastError: 'FILE_DELETE_SOURCE_MISSING' })
    expect((await prisma.file.findUniqueOrThrow({ where: { id: file.id } })).status).toBe('deleted')
    const source = path.join(STORAGE_ROOT, file.relativePath, file.fileName)
    await fs.mkdir(path.dirname(source), { recursive: true }); await fs.writeFile(source, bytes)
    await processFileDeletion(job.id)
    expect((await prisma.fileDeletionJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe('SUCCEEDED')
    expect(await fs.readFile(path.join(STORAGE_ROOT, STORAGE_DIRS.trash, job.trashName))).toEqual(bytes)
    await requestFileDeletion(file.id, 'HARD')
    expect(await prisma.file.findUnique({ where: { id: file.id } })).toBeNull()
    await expect(fs.stat(path.join(STORAGE_ROOT, STORAGE_DIRS.trash, job.trashName))).rejects.toMatchObject({ code: 'ENOENT' })
  })
})

describe('组织资料隔离', () => {
  it('学生不能通过工作台看到未加入的私有团队和管理计数', async () => {
    const school = await createTestSchool()
    const student = await createTestUser({ organization: { role: 'student', organizationId: school.id } })
    const teacher = await createTestUser({ organization: { role: 'teacher', organizationId: school.id } })
    await createTestTeam({ organizationId: school.id, ownerId: teacher.user.id, ownerType: 'teacher', name: '不可见私有团队' })
    const inbox = await getOrganizationInbox({ userId: String(student.user.id), organizationId: String(school.id), organizationMembershipId: String(student.organization!.membershipId), capabilities: new Set(['organization.view']) })
    expect(inbox).toMatchObject({ teamCount: 0, pendingJoinCount: 0, unassignedLearnerCount: 0, teams: [] })
  })

  it('家长只获得监护关系所属组织的有效学生姓名', async () => {
    const first = await createTestSchool(), second = await createTestSchool()
    const student = await createTestUser({ organization: { role: 'student', organizationId: first.id } })
    const guardian = await createTestUser()
    const membership = await prisma.organizationMembership.create({ data: { organizationId: second.id, userId: student.user.id, memberRole: 'student', relationType: 'enrolled', status: 'active' } })
    await prisma.organizationStudentProfile.create({ data: { membershipId: membership.id, name: '第二组织姓名', status: 'active' } })
    await prisma.guardianLink.create({ data: { guardianUserId: guardian.user.id, learnerUserId: student.user.id, organizationId: second.id, status: 'active' } })
    const result = await listGuardianLinks(guardian.user.id)
    expect(result.items[0].learner.displayName).toBe('第二组织姓名')
    await prisma.organizationMembership.update({ where: { id: membership.id }, data: { status: 'disabled' } })
    expect((await listGuardianLinks(guardian.user.id)).items[0].learner.displayName).toBe(student.user.username)
  })
})
