import '../reject-direct-test-database'
import bcrypt from 'bcryptjs'
import { Prisma, PrismaClient } from '@prisma/client'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) throw new Error('DATABASE_URL is required')
const accountPassword = process.env.E2E_ACCOUNT_PASSWORD
if (!accountPassword) throw new Error('E2E_ACCOUNT_PASSWORD is required')
const testdataRoot = process.env.TESTDATA_DIR
if (!testdataRoot) throw new Error('TESTDATA_DIR is required for the isolated E2E seed')
const storageRoot = process.env.STORAGE_ROOT
if (!storageRoot) throw new Error('STORAGE_ROOT is required for the isolated E2E seed')

const parsedUrl = new URL(databaseUrl)
if (parsedUrl.searchParams.get('schema') !== 'e2e') {
  throw new Error('Refusing to seed a database without schema=e2e')
}

const fixtureNumbers = new Map<string, number>()
const fixtureNumber = (key: string): number => {
  let value = fixtureNumbers.get(key)
  if (value === undefined) {
    value = 1000 + fixtureNumbers.size
    fixtureNumbers.set(key, value)
  }
  return value
}

const ids = {
  platformSchool: fixtureNumber('organization-platform'),
  school: fixtureNumber('organization-school'),
  secondarySchool: fixtureNumber('organization-secondary'),
  superAdmin: fixtureNumber('e2e-superAdmin'),
  platformAdmin: fixtureNumber('e2e-platformAdmin'),
  principal: fixtureNumber('e2e-principal'),
  teacher: fixtureNumber('e2e-teacher'),
  campusStudent: fixtureNumber('e2e-campusStudent'),
  personalStudent: fixtureNumber('e2e-personalStudent'),
  chatSender: fixtureNumber('e2e-chatSender'),
  chatReceiver: fixtureNumber('e2e-chatReceiver'),
  chatOutsider: fixtureNumber('e2e-chatOutsider'),
  team: fixtureNumber('e2e-team'),
  personalTeam: fixtureNumber('e2e-personalTeam'),
  browseTeam: fixtureNumber('e2e-browseTeam'),
  problem: fixtureNumber('e2e-problem'),
  secondProblem: fixtureNumber('e2e-secondProblem'),
  thirdProblem: fixtureNumber('e2e-thirdProblem'),
  personalProblem: fixtureNumber('e2e-personalProblem'),
  problemList: fixtureNumber('e2e-problemList'),
  problemListSection: fixtureNumber('e2e-problemListSection'),
  personalProblemList: fixtureNumber('e2e-personalProblemList'),
  personalProblemListSection: fixtureNumber('e2e-personalProblemListSection'),
  platformOrganization: fixtureNumber('organization-platform'),
  organization: fixtureNumber('organization-school'),
  secondaryOrganization: fixtureNumber('organization-secondary'),
  trainingInstitutionOrganization: fixtureNumber('organization-training-institution'),
  coachStudioOrganization: fixtureNumber('organization-coach-studio'),
  stickerPack: fixtureNumber('e2e-stickerPack'),
  sticker: fixtureNumber('e2e-sticker'),
  trainingSession: fixtureNumber('e2e-trainingSession'),
}

type FinalizedSubmissionSeed = Prisma.SubmissionUncheckedCreateInput & {
  result: string
  score: number
  cases?: string
  timeUsed?: number
  memoryUsed?: number
}

async function createFinalizedSubmission(prisma: PrismaClient, data: FinalizedSubmissionSeed) {
  const { result, score, cases, timeUsed, memoryUsed, ...submissionData } = data
  const submission = await prisma.submission.create({ data: submissionData })
  const run = await prisma.judgeRun.create({
    data: {
      submissionId: submission.id,
      runNumber: 1,
      runType: 'NORMAL',
      status: 'FINALIZED',
      result,
      score,
      cases,
      timeUsed,
      memoryUsed,
      finalizedAt: submission.createdAt,
    },
  })
  await prisma.submission.update({
    where: { id: submission.id },
    data: { currentJudgeRunId: run.id },
  })
  return submission
}

async function seedChatSticker(prisma: PrismaClient) {
  const webp = await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 72, g: 99, b: 235, alpha: 1 } } }).webp().toBuffer()
  const sha256 = createHash('sha256').update(webp).digest('hex')
  const storageKey = `global/objects/${sha256}`
  const blobId = fixtureNumber('e2e-sticker-blob')
  const target = path.join(testdataRoot!, ...storageKey.split('/'))
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, webp)
  await prisma.blobObject.create({ data: { id: blobId, sha256, size: webp.length, storageKey, contentType: 'image/webp' } })
  await prisma.chatStickerPack.create({ data: { id: ids.stickerPack, key: 'e2e-default', name: 'E2E 表情', version: 1, status: 'active', createdByUserId: ids.superAdmin, publishedAt: new Date() } })
  await prisma.chatSticker.create({ data: { id: ids.sticker, packId: ids.stickerPack, key: 'happy', label: '测试开心', assetBlobId: blobId, posterBlobId: blobId, mimeType: 'image/webp', width: 64, height: 64, sha256 } })
  await prisma.blobReference.createMany({ data: [
    { id: 'e2e-sticker-asset-ref', blobId, ownerType: 'chat_sticker', ownerId: String(ids.sticker), role: 'asset' },
    { id: 'e2e-sticker-poster-ref', blobId, ownerType: 'chat_sticker', ownerId: String(ids.sticker), role: 'poster' },
  ] })
}

async function seedIdentityGraph(prisma: PrismaClient, passwordHash: string) {
  await prisma.user.createMany({
    data: [
      { id: ids.superAdmin, username: 'admin', passwordHash, role: 'super_admin', status: 'active', email: 'admin@e2e.test' },
      { id: ids.platformAdmin, username: 'platform_admin', passwordHash, role: 'platform_admin', status: 'active', email: 'platform@e2e.test' },
      { id: ids.principal, username: 'teacher1', passwordHash, role: 'user', status: 'active', email: 'principal@e2e.test' },
      { id: ids.teacher, username: 'teacher2', passwordHash, role: 'user', status: 'active', email: 'teacher@e2e.test' },
      { id: ids.campusStudent, username: 'student1', passwordHash, role: 'user', status: 'active', email: 'student@e2e.test' },
      { id: ids.personalStudent, username: 'personal_student1', passwordHash, role: 'user', status: 'active', email: 'personal@e2e.test' },
      { id: ids.chatSender, username: 'chat_sender', passwordHash, role: 'user', status: 'active', email: 'chat-sender@e2e.test' },
      { id: ids.chatReceiver, username: 'chat_receiver', passwordHash, role: 'user', status: 'active', email: 'chat-receiver@e2e.test' },
      { id: ids.chatOutsider, username: 'chat_outsider', passwordHash, role: 'user', status: 'active', email: 'chat-outsider@e2e.test' },
    ],
  })
  await prisma.organization.createMany({
    data: [
      { id: ids.platformOrganization, name: 'E2E Platform', type: 'platform', status: 'active' },
      { id: ids.organization, name: 'E2E School', type: 'school', status: 'active' },
      { id: ids.secondaryOrganization, name: 'E2E Secondary School', type: 'school', status: 'active' },
      { id: ids.trainingInstitutionOrganization, name: 'E2E Training Institution', type: 'training_institution', status: 'active' },
      { id: ids.coachStudioOrganization, name: 'E2E Coach Studio', type: 'coach_studio', status: 'active' },
    ],
  })
  await prisma.school.createMany({
    data: [
      { id: ids.platformSchool, name: 'E2E Platform', region: 'system', schoolType: 'platform', educationSystem: '6-3-3', status: 'active', directoryStatus: 'hidden' },
      { id: ids.school, name: 'E2E School', region: 'Zhejiang/Hangzhou', schoolType: 'middle', educationSystem: '6-3-3', status: 'active', directoryStatus: 'verified' },
      { id: ids.secondarySchool, name: 'E2E Secondary School', region: 'Jiangsu/Nanjing', schoolType: 'middle', educationSystem: '6-3-3', status: 'active', directoryStatus: 'verified' },
    ],
  })
  await prisma.organizationInstitutionProfile.create({ data: { organizationId: ids.trainingInstitutionOrganization, shortName: 'E2E 培训机构', region: 'Zhejiang/Hangzhou', educationFocus: '信息学竞赛', directoryStatus: 'verified' } })
  await prisma.organizationCoachStudioProfile.create({ data: { organizationId: ids.coachStudioOrganization, shortName: 'E2E 教练工作室', focus: '竞赛训练', directoryStatus: 'verified' } })
  await prisma.organizationMembership.createMany({
    data: [
      { id: fixtureNumber('e2e-membership-principal'), organizationId: ids.organization, userId: ids.principal, memberRole: 'school_principal', relationType: 'employee', status: 'active', joinedAt: new Date() },
      { id: fixtureNumber('e2e-membership-teacher'), organizationId: ids.organization, userId: ids.teacher, memberRole: 'teacher', relationType: 'employee', status: 'active', joinedAt: new Date() },
      { id: fixtureNumber('e2e-membership-teacher-secondary'), organizationId: ids.secondaryOrganization, userId: ids.teacher, memberRole: 'teacher', relationType: 'employee', status: 'active', joinedAt: new Date() },
      { id: fixtureNumber('e2e-membership-student'), organizationId: ids.organization, userId: ids.campusStudent, memberRole: 'student', relationType: 'student', status: 'active', joinedAt: new Date() },
      { id: fixtureNumber('e2e-membership-personal-student'), organizationId: ids.organization, userId: ids.personalStudent, memberRole: 'student', relationType: 'student', status: 'active', joinedAt: new Date() },
      { id: fixtureNumber('e2e-membership-training-admin'), organizationId: ids.trainingInstitutionOrganization, userId: ids.principal, memberRole: 'organization_admin', relationType: 'employee', status: 'active', joinedAt: new Date() },
      { id: fixtureNumber('e2e-membership-training-coach'), organizationId: ids.trainingInstitutionOrganization, userId: ids.teacher, memberRole: 'teacher', relationType: 'employee', status: 'active', joinedAt: new Date() },
      { id: fixtureNumber('e2e-membership-training-learner'), organizationId: ids.trainingInstitutionOrganization, userId: ids.campusStudent, memberRole: 'student', relationType: 'student', status: 'active', joinedAt: new Date() },
      { id: fixtureNumber('e2e-membership-studio-admin'), organizationId: ids.coachStudioOrganization, userId: ids.principal, memberRole: 'organization_admin', relationType: 'employee', status: 'active', joinedAt: new Date() },
      { id: fixtureNumber('e2e-membership-studio-coach'), organizationId: ids.coachStudioOrganization, userId: ids.teacher, memberRole: 'teacher', relationType: 'employee', status: 'active', joinedAt: new Date() },
      { id: fixtureNumber('e2e-membership-studio-learner'), organizationId: ids.coachStudioOrganization, userId: ids.campusStudent, memberRole: 'student', relationType: 'student', status: 'active', joinedAt: new Date() },
    ],
  })
  await prisma.organizationMembershipRole.createMany({
    data: [
      { membershipId: fixtureNumber('e2e-membership-principal'), roleKey: 'school_principal', source: 'e2e_seed' },
      { membershipId: fixtureNumber('e2e-membership-teacher'), roleKey: 'teacher', source: 'e2e_seed' },
      { membershipId: fixtureNumber('e2e-membership-teacher-secondary'), roleKey: 'teacher', source: 'e2e_seed' },
      { membershipId: fixtureNumber('e2e-membership-student'), roleKey: 'student', source: 'e2e_seed' },
      { membershipId: fixtureNumber('e2e-membership-personal-student'), roleKey: 'student', source: 'e2e_seed' },
      { membershipId: fixtureNumber('e2e-membership-training-admin'), roleKey: 'organization_admin', source: 'e2e_seed' },
      { membershipId: fixtureNumber('e2e-membership-training-coach'), roleKey: 'teacher', source: 'e2e_seed' },
      { membershipId: fixtureNumber('e2e-membership-training-learner'), roleKey: 'student', source: 'e2e_seed' },
      { membershipId: fixtureNumber('e2e-membership-studio-admin'), roleKey: 'organization_admin', source: 'e2e_seed' },
      { membershipId: fixtureNumber('e2e-membership-studio-coach'), roleKey: 'teacher', source: 'e2e_seed' },
      { membershipId: fixtureNumber('e2e-membership-studio-learner'), roleKey: 'student', source: 'e2e_seed' },
    ],
  })
  await prisma.organizationTeacherProfile.createMany({
    data: [
      { id: 'e2e-teacher-profile-principal', membershipId: fixtureNumber('e2e-membership-principal'), name: 'E2E Principal', title: 'Head Coach', status: 'active' },
      { id: 'e2e-teacher-profile-teacher', membershipId: fixtureNumber('e2e-membership-teacher'), name: 'E2E Teacher', title: 'Coach', status: 'active' },
      { id: 'e2e-teacher-profile-teacher-secondary', membershipId: fixtureNumber('e2e-membership-teacher-secondary'), name: 'E2E Teacher', title: 'Visiting Coach', status: 'active' },
      { id: 'e2e-teacher-profile-training-coach', membershipId: fixtureNumber('e2e-membership-training-coach'), name: 'E2E Training Coach', title: 'Coach', status: 'active' },
      { id: 'e2e-teacher-profile-studio-coach', membershipId: fixtureNumber('e2e-membership-studio-coach'), name: 'E2E Studio Coach', title: 'Coach', status: 'active' },
    ],
  })
  await prisma.organizationStudentProfile.createMany({
    data: [
      { id: fixtureNumber('e2e-student-profile-campus'), membershipId: fixtureNumber('e2e-membership-student'), name: 'E2E Campus Student', gender: 'male', headTeacherMembershipId: fixtureNumber('e2e-membership-principal'), enrollmentYear: 2024, targetContest: 'NOIP', rating: 1280, status: 'active' },
      { id: fixtureNumber('e2e-student-profile-personal'), membershipId: fixtureNumber('e2e-membership-personal-student'), name: 'E2E Personal Student', gender: 'female', headTeacherMembershipId: fixtureNumber('e2e-membership-teacher'), enrollmentYear: 2023, targetContest: 'CSP', rating: 1350, status: 'active' },
      { id: fixtureNumber('e2e-student-profile-training'), membershipId: fixtureNumber('e2e-membership-training-learner'), name: 'E2E Training Learner', gender: 'female', headTeacherMembershipId: fixtureNumber('e2e-membership-training-coach'), enrollmentYear: 2024, targetContest: 'CSP', rating: 1300, status: 'active' },
      { id: fixtureNumber('e2e-student-profile-studio'), membershipId: fixtureNumber('e2e-membership-studio-learner'), name: 'E2E Studio Learner', gender: 'male', headTeacherMembershipId: fixtureNumber('e2e-membership-studio-coach'), enrollmentYear: 2024, targetContest: 'NOIP', rating: 1310, status: 'active' },
    ],
  })
  await prisma.school.update({ where: { id: ids.school }, data: { currentPrincipalMembershipId: fixtureNumber('e2e-membership-principal') } })
}

async function main() {
  const passwordHash = await bcrypt.hash(accountPassword, 4)
  const prisma = new PrismaClient()
  try {
    await seedIdentityGraph(prisma, passwordHash)
    await prisma.personalProfile.createMany({
      data: [
        ids.superAdmin,
        ids.platformAdmin,
        ids.principal,
        ids.teacher,
        ids.campusStudent,
        ids.personalStudent,
        ids.chatSender,
        ids.chatReceiver,
        ids.chatOutsider,
      ].map(userId => ({ userId })),
    })
    await seedChatSticker(prisma)
    await prisma.team.createMany({
      data: [
        {
          id: ids.team,
          name: 'E2E Training Team',
          description: 'Deterministic team for UI workflows',
          organizationId: ids.organization,
          isPublic: true,
        },
        {
          id: ids.browseTeam,
          name: 'E2E Public Team',
          description: 'Joinable team for student workflows',
          organizationId: ids.organization,
          isPublic: true,
        },
        {
          id: ids.personalTeam,
          name: 'E2E Personal Team',
          description: 'Personal-mode team for scope isolation checks',
          scope: 'personal',
          isPublic: true,
        },
      ],
    })
    await prisma.teamMember.createMany({
      data: [
        {
          id: 'e2e-member-principal',
          teamId: ids.team,
          userId: ids.principal,
          userType: 'teacher',
          role: 'owner',
          invitedBy: String(ids.principal),
        },
        {
          id: 'e2e-member-teacher',
          teamId: ids.team,
          userId: ids.teacher,
          userType: 'teacher',
          role: 'member',
          invitedBy: String(ids.principal),
        },
        {
          id: 'e2e-member-student',
          teamId: ids.team,
          userId: ids.campusStudent,
          userType: 'student',
          role: 'member',
          invitedBy: String(ids.principal),
        },
        {
          id: 'e2e-member-personal-owner',
          teamId: ids.personalTeam,
          userId: ids.personalStudent,
          userType: 'user',
          role: 'owner',
          invitedBy: String(ids.personalStudent),
        },
        {
          id: 'e2e-member-personal-campus',
          teamId: ids.team,
          userId: ids.personalStudent,
          userType: 'student',
          role: 'member',
          invitedBy: String(ids.principal),
        },
      ],
    })

    const judgeConfig = JSON.stringify({
      mode: 'acm',
      type: 'default',
      time: '1000ms',
      memory: '256MB',
      cases: [{ input: '1.in', output: '1.out' }],
    })
    await prisma.problem.createMany({
      data: [
        {
          id: ids.problem,
          platform: 'carits',
          problemId: 'E2E-1000',
          title: 'E2E A Plus B',
          description: 'Add two integers.',
          statementType: 'markdown',
          difficulty: 'easy',
          timeLimit: 1000,
          memoryLimit: 256,
          visibility: 'public',
          libraryScope: 'platform',
          libraryKey: 'platform',
          ownerType: 'teacher',
          ownerId: ids.principal,
          status: 'published',
          judgeConfig,
        },
        {
          id: ids.secondProblem,
          platform: 'carits',
          problemId: 'E2E-1001',
          title: 'E2E Sequence',
          description: 'Return the sequence sum.',
          statementType: 'markdown',
          difficulty: 'medium',
          timeLimit: 1000,
          memoryLimit: 256,
          visibility: 'school',
          libraryScope: 'school',
          libraryKey: `organization:${ids.organization}`,
          organizationId: ids.organization,
          ownerType: 'teacher',
          ownerId: ids.teacher,
          status: 'published',
        },
        {
          id: ids.thirdProblem,
          platform: 'carits',
          problemId: 'E2E-1002',
          title: 'E2E Prefix Sum',
          description: 'Return prefix sums.',
          statementType: 'markdown',
          difficulty: 'medium',
          timeLimit: 1000,
          memoryLimit: 256,
          visibility: 'school',
          libraryScope: 'school',
          libraryKey: `organization:${ids.organization}`,
          organizationId: ids.organization,
          ownerType: 'teacher',
          ownerId: ids.teacher,
          status: 'published',
        },
        {
          id: ids.personalProblem,
          platform: 'codeforces',
          problemId: '1000A',
          title: 'E2E Personal Problem',
          description: 'Problem owned by the personal-mode student.',
          statementType: 'markdown',
          difficulty: 'easy',
          timeLimit: 1000,
          memoryLimit: 256,
          visibility: 'private',
          libraryScope: 'platform',
          libraryKey: 'platform',
          ownerType: 'student',
          ownerId: ids.personalStudent,
          status: 'published',
        },
      ],
    })
    const inputData = '1 1\n'
    const outputData = '2\n'
    const problemTestdataDir = path.join(testdataRoot, String(ids.problem))
    fs.mkdirSync(problemTestdataDir, { recursive: true })
    fs.writeFileSync(path.join(problemTestdataDir, '1.in'), inputData, 'utf8')
    fs.writeFileSync(path.join(problemTestdataDir, '1.out'), outputData, 'utf8')
    await prisma.testdataFile.createMany({
      data: [
        {
          id: fixtureNumber('e2e-testdata-input'),
          problemId: ids.problem,
          filename: '1.in',
          size: Buffer.byteLength(inputData),
          md5: createHash('md5').update(inputData).digest('hex'),
          sha256: createHash('sha256').update(inputData).digest('hex'),
        },
        {
          id: fixtureNumber('e2e-testdata-output'),
          problemId: ids.problem,
          filename: '1.out',
          size: Buffer.byteLength(outputData),
          md5: createHash('md5').update(outputData).digest('hex'),
          sha256: createHash('sha256').update(outputData).digest('hex'),
        },
      ],
    })
    const judgeConfigHash = createHash('sha256').update(judgeConfig).digest('hex')
    const stableGraphHashes = new Map([
      [ids.problem, createHash('sha256').update('e2e-graph').digest('hex')],
      [ids.secondProblem, createHash('sha256').update('e2e-graph-2').digest('hex')],
      [ids.thirdProblem, createHash('sha256').update('e2e-graph-3').digest('hex')],
    ])
    const stableDir = path.join(problemTestdataDir, 'slots', 'stable')
    fs.mkdirSync(stableDir, { recursive: true })
    fs.copyFileSync(path.join(problemTestdataDir, '1.in'), path.join(stableDir, '1.in'))
    fs.copyFileSync(path.join(problemTestdataDir, '1.out'), path.join(stableDir, '1.out'))
    await prisma.problemTestSetSlot.createMany({ data: [ids.problem, ids.secondProblem, ids.thirdProblem].map(problemId => ({
      problemId, slot: 'STABLE', mode: 'acm', source: 'initial',
      judgeConfig, judgeConfigHash, graphHash: stableGraphHashes.get(problemId)!,
      materializedPath: 'slots/stable', fencingToken: 1,
    })) })
    await prisma.problem.updateMany({ where: { id: { in: [ids.problem, ids.secondProblem, ids.thirdProblem] } }, data: { judgeConfig } })
    await prisma.problemStatement.createMany({
      data: [
        {
          id: 'e2e-statement-1',
          problemId: ids.problem,
          type: 'statement',
          format: 'markdown',
          language: 'zh',
          content: '# E2E A Plus B\n\nRead two integers and print their sum.',
        },
        {
          id: 'e2e-solution-1',
          problemId: ids.problem,
          type: 'solution',
          format: 'markdown',
          language: 'zh',
          content: 'Read, add, and print.',
          isVisible: true,
        },
      ],
    })
    const attachmentBody = Buffer.from('# 样例说明\n\n输入两个整数，输出它们的和。\n', 'utf8')
    const attachmentFileId = fixtureNumber('e2e-problem-attachment-file')
    const attachmentRelativePath = 'private/problem-attachments'
    const attachmentStoredName = 'e2e-sample-note.md'
    fs.mkdirSync(path.join(storageRoot, attachmentRelativePath), { recursive: true })
    fs.writeFileSync(path.join(storageRoot, attachmentRelativePath, attachmentStoredName), attachmentBody)
    await prisma.file.create({
      data: {
        id: attachmentFileId,
        relativePath: attachmentRelativePath,
        fileName: attachmentStoredName,
        originalName: '样例说明.md',
        mimeType: 'text/plain',
        fileSize: attachmentBody.length,
        md5Hash: createHash('md5').update(attachmentBody).digest('hex'),
        sha256Hash: createHash('sha256').update(attachmentBody).digest('hex'),
        accessLevel: 'private',
        isPublic: false,
        ownerType: 'problem',
        ownerId: String(ids.problem),
        category: 'attachment',
      },
    })
    await prisma.problemAttachment.create({
      data: {
        id: fixtureNumber('e2e-problem-attachment'),
        problemId: ids.problem,
        fileName: '样例说明.md',
        fileSize: attachmentBody.length,
        fileUrl: `/api/files/${attachmentFileId}/download`,
        description: '训练附件权限验证',
      },
    })
    const trainingGroupId = fixtureNumber('e2e-training-group')
    const trainingRoundId = fixtureNumber('e2e-training-round')
    const trainingSessionProblemId = fixtureNumber('e2e-training-session-problem')
    await prisma.trainingSession.create({ data: {
      id: ids.trainingSession,
      title: 'E2E 教练训练',
      description: '阶段、分组、草稿与提交测试',
      organizationId: ids.organization,
      createdBy: String(ids.principal),
      requestKey: 'e2e-training-session-request',
      Problems: { create: {
        id: trainingSessionProblemId,
        problemId: ids.problem,
        alias: 'A',
        titleSnapshot: 'E2E A Plus B',
        statementsSnapshot: [{ type: 'statement', format: 'markdown', language: 'zh', content: '# E2E A Plus B\n\nRead two integers and print their sum.', fileUrl: null }],
      } },
      Rounds: { create: {
        id: trainingRoundId,
        name: '第 1 阶段',
        orderIndex: 0,
        lifecycle: 'PENDING',
        timeLimitSeconds: 7200,
        requestKey: 'e2e-training-stage-request',
        Groups: { create: { id: trainingGroupId, name: '默认组', orderIndex: 0, format: 'ACM' } },
      } },
    } })
    await prisma.trainingSessionParticipant.create({ data: {
      id: fixtureNumber('e2e-training-participant'),
      sessionId: ids.trainingSession,
      userId: ids.campusStudent,
      joinSource: 'direct',
    } })
    await prisma.trainingRoundMember.create({ data: {
      id: 'e2e-training-round-member',
      roundId: trainingRoundId,
      groupId: trainingGroupId,
      participantId: fixtureNumber('e2e-training-participant'),
      status: 'confirmed',
      confirmedAt: new Date(),
    } })
    await prisma.trainingRoundProblemAssignment.create({ data: {
      id: 'e2e-training-round-assignment',
      roundId: trainingRoundId,
      groupId: trainingGroupId,
      sessionProblemId: trainingSessionProblemId,
      orderIndex: 0,
      alias: 'A',
    } })

    await prisma.problemList.create({
      data: {
        id: ids.problemList,
        title: 'E2E Basic Problem List',
        description: 'Deterministic list for UI workflows',
        organizationId: ids.organization,
        scope: 'campus',
        ownerId: String(ids.principal),
        ownerType: 'teacher',
        visibility: 'public',
      },
    })
    await prisma.problemList.create({
      data: {
        id: ids.personalProblemList,
        title: 'E2E Personal Problem List',
        description: 'Personal-scope list for all-role workspace checks',
        scope: 'personal',
        ownerId: String(ids.personalStudent),
        ownerType: 'user',
        visibility: 'private',
      },
    })
    await prisma.problemListSection.create({
      data: {
        id: ids.personalProblemListSection,
        problemListId: ids.personalProblemList,
        title: 'Personal warmup',
        sortOrder: 0,
      },
    })
    await prisma.problemListEntry.create({
      data: {
        id: 'e2e-personal-list-entry',
        sectionId: ids.personalProblemListSection,
        problemId: ids.problem,
        ojName: 'internal',
        sortOrder: 0,
      },
    })
    await prisma.problemListSection.create({
      data: {
        id: ids.problemListSection,
        problemListId: ids.problemList,
        title: 'Warmup',
        sortOrder: 0,
      },
    })
    await prisma.problemListEntry.createMany({
      data: [
        {
          id: 'e2e-list-entry-1',
          sectionId: ids.problemListSection,
          problemId: ids.problem,
          ojName: 'internal',
          sortOrder: 0,
        },
        {
          id: 'e2e-list-entry-2',
          sectionId: ids.problemListSection,
          problemId: ids.secondProblem,
          ojName: 'internal',
          sortOrder: 1,
        },
      ],
    })
    await prisma.schoolProblemList.create({
      data: {
        id: 'e2e-school-list',
        organizationId: ids.organization,
        problemListId: ids.problemList,
        addedBy: String(ids.principal),
        addedByRole: 'teacher',
      },
    })
    await prisma.teamProblemList.create({
      data: {
        id: 'e2e-team-list',
        teamId: ids.team,
        problemListId: ids.problemList,
        addedBy: String(ids.principal),
        addedByRole: 'teacher',
      },
    })

    const now = Date.now()
    const longAcceptedCode = [
      '#include <iostream>',
      'int main() {',
      ...Array.from({ length: 80 }, (_, index) => `  // deterministic line ${index + 1}`),
      '  int a, b;',
      '  std::cin >> a >> b;',
      '  std::cout << a + b;',
      '}',
    ].join('\n')
    const contestStartTime = new Date(now - 48 * 60 * 60 * 1000)
    const contestEndTime = new Date(now - 24 * 60 * 60 * 1000)
    await prisma.assignment.create({ data: {
      id: fixtureNumber('e2e-assignment'),
      organizationId: ids.organization,
      teamId: ids.team,
      title: 'E2E Active Homework',
      description: 'Active independent assignment for the UI suite',
      status: 'OPEN',
      rosterMode: 'SNAPSHOT',
      gradingPolicy: 'BEST_BEFORE_DUE',
      latePolicy: 'DISALLOW',
      correctionPolicy: 'BELOW_TARGET',
      solutionReleasePolicy: 'AFTER_RELEASE',
      openAt: new Date(now - 60 * 60 * 1000),
      dueAt: new Date(now + 24 * 60 * 60 * 1000),
      closeAt: new Date(now + 48 * 60 * 60 * 1000),
      createdByMembershipId: fixtureNumber('e2e-membership-principal'),
      statusRevision: 1,
      eventSeq: 1,
      publishedAt: new Date(now - 60 * 60 * 1000),
      Problems: { create: {
        id: fixtureNumber('e2e-assignment-problem'),
        problemId: ids.problem,
        orderIndex: 0,
        category: 'REQUIRED',
        required: true,
        maxScore: 100,
        targetScore: 100,
        weight: 100,
        completionPolicy: 'AC',
        judgeConfigSnapshot: judgeConfig,
        judgeConfigHash,
      } },
      Recipients: { create: {
        id: fixtureNumber('e2e-assignment-recipient'),
        userId: ids.campusStudent,
        membershipId: fixtureNumber('e2e-membership-student'),
        source: 'snapshot',
        status: 'ACTIVE',
        assignedAt: new Date(now - 60 * 60 * 1000),
        startedAt: new Date(now - 30 * 60 * 1000),
        dueAtEffective: new Date(now + 24 * 60 * 60 * 1000),
        closeAtEffective: new Date(now + 48 * 60 * 60 * 1000),
      } },
      Events: { create: { seq: 1, type: 'assignment.published', actorUserId: String(ids.principal) } },
    } })
    await prisma.assignmentProblemProgress.create({ data: {
      assignmentId: fixtureNumber('e2e-assignment'), assignmentProblemId: fixtureNumber('e2e-assignment-problem'), recipientId: fixtureNumber('e2e-assignment-recipient'),
      learningStatus: 'IN_PROGRESS', correctionStatus: 'NONE', attemptCount: 0, originalAttemptCount: 0,
    } })
    const contest = await prisma.contest.create({
      data: {
        id: fixtureNumber('e2e-contest'),
        createdBy: String(ids.principal),
        organizationId: ids.organization,
        title: 'E2E Finished Contest',
        description: 'Finished contest for ranking and makeup flows',
        contestDate: contestStartTime,
        startAt: contestStartTime,
        endAt: contestEndTime,
        format: 'icpc',
        status: 'finished',
        type: 'contest',
        teamId: ids.team,
        scope: 'campus',
        problemIdVisible: true,
        solutionVisible: true,
        ContestProblem: {
          create: [
            {
              id: fixtureNumber('e2e-contest-problem'),
              canonicalProblemId: ids.problem,
              testSetSlot: 'STABLE', testSetGraphHash: stableGraphHashes.get(ids.problem), testSetJudgeConfigHash: judgeConfigHash, testSetFencingToken: 1,
              orderIndex: 0,
              alias: 'A',
              title: 'E2E A Plus B',
              description: 'Read two integers and print their sum.',
              ojName: 'carits',
              problemId: 'E2E-1000',
              points: 100,
            },
            {
              id: fixtureNumber('e2e-contest-problem-b'),
              canonicalProblemId: ids.secondProblem,
              testSetSlot: 'STABLE', testSetGraphHash: stableGraphHashes.get(ids.secondProblem), testSetJudgeConfigHash: judgeConfigHash, testSetFencingToken: 1,
              orderIndex: 1,
              alias: 'B',
              title: 'E2E Sequence',
              description: 'Return the sequence sum.',
              ojName: 'carits',
              problemId: 'E2E-1001',
              points: 100,
            },
            {
              id: fixtureNumber('e2e-contest-problem-c'),
              canonicalProblemId: ids.thirdProblem,
              testSetSlot: 'STABLE', testSetGraphHash: stableGraphHashes.get(ids.thirdProblem), testSetJudgeConfigHash: judgeConfigHash, testSetFencingToken: 1,
              orderIndex: 2,
              alias: 'C',
              title: 'E2E Prefix Sum',
              description: 'Return prefix sums.',
              ojName: 'carits',
              problemId: 'E2E-1002',
              points: 100,
            },
          ],
        },
      },
    })
    const personalContestStart = new Date(now - 30 * 60 * 1000)
    const personalContest = await prisma.contest.create({
      data: {
        id: fixtureNumber('e2e-personal-contest'),
        createdBy: String(ids.personalStudent),
        title: 'E2E Personal Contest',
        description: 'Personal workspace contest for the UI suite',
        contestDate: personalContestStart,
        startAt: personalContestStart,
        endAt: new Date(now + 2 * 60 * 60 * 1000),
        format: 'ioi',
        status: 'ongoing',
        type: 'contest',
        teamId: ids.personalTeam,
        scope: 'personal',
        problemIdVisible: true,
        solutionVisible: false,
        ContestProblem: {
          create: {
            id: fixtureNumber('e2e-personal-contest-problem'),
            canonicalProblemId: ids.problem,
            orderIndex: 0,
            alias: 'A',
            title: 'E2E A Plus B',
            description: 'Read two integers and print their sum.',
            ojName: 'carits',
            problemId: 'E2E-1000',
            points: 100,
          },
        },
      },
    })
    await prisma.teamProblemList.create({
      data: {
        id: 'e2e-personal-team-list',
        teamId: ids.personalTeam,
        problemListId: ids.personalProblemList,
        addedBy: String(ids.personalStudent),
        addedByRole: 'user',
      },
    })
    await prisma.contestParticipant.createMany({
      data: [
        {
          id: 'e2e-contest-student',
          contestId: contest.id,
          userId: String(ids.campusStudent),
          userType: 'student',
          organizationIdSnapshot: String(ids.organization),
        },
        {
          id: 'e2e-contest-second-student',
          contestId: contest.id,
          userId: String(ids.personalStudent),
          userType: 'student',
          organizationIdSnapshot: String(ids.organization),
        },
        {
          id: 'e2e-personal-contest-user',
          contestId: personalContest.id,
          userId: String(ids.personalStudent),
          userType: 'user',
        },
      ],
    })
    await prisma.contestUserProblemStatus.create({
      data: {
        id: 'e2e-contest-status',
        contestId: contest.id,
        userId: ids.campusStudent,
        contestProblemId: fixtureNumber('e2e-contest-problem'),
        bestScore: 100,
        bestResult: 'accepted',
        attemptCount: 1,
        acAt: new Date(now - 25 * 60 * 60 * 1000),
      },
    })
    await createFinalizedSubmission(prisma, {
        userId: ids.campusStudent,
        organizationId: ids.organization,
        oj: 'carits',
        problemId: 'E2E-1000',
        problemInternalId: String(ids.problem),
        testSetSlot: 'STABLE', testSetFencingToken: 1, testSetGraphHash: stableGraphHashes.get(ids.problem),
        judgeConfigHash, judgeConfigSnapshot: judgeConfig,
        language: 'cpp',
        code: '#include <iostream>\nint main(){int a,b;std::cin>>a>>b;std::cout<<a+b;}',
        codeLength: 75,
        result: 'accepted',
        timeUsed: 4,
        memoryUsed: 1024,
        score: 100,
        submitMethod: 'judge',
        submitScope: 'assignment',
        assignmentId: fixtureNumber('e2e-assignment'),
        assignmentProblemId: fixtureNumber('e2e-assignment-problem'),
        assignmentRecipientId: fixtureNumber('e2e-assignment-recipient'),
    })
    await createFinalizedSubmission(prisma, {
        userId: ids.personalStudent,
        workspaceScope: 'personal',
        oj: 'codeforces',
        problemId: '1000A',
        problemInternalId: String(ids.personalProblem),
        language: 'cpp',
        code: 'int main(){return 0;}',
        codeLength: 21,
        result: 'accepted',
        timeUsed: 1,
        memoryUsed: 512,
        score: 100,
        cases: JSON.stringify([
          { result: 'Accepted', time: 1, memory: 512 },
          { result: 'Accepted', time: 1, memory: 512 },
        ]),
        submitMethod: 'local',
        submitScope: 'problem',
        isGlobalVisible: true,
        ojRemoteId: '123456789',
    })
    await createFinalizedSubmission(prisma, {
        userId: ids.campusStudent,
        organizationId: ids.organization,
        oj: 'carits',
        problemId: 'E2E-1000',
        problemInternalId: String(ids.problem),
        testSetSlot: 'STABLE', testSetFencingToken: 1, testSetGraphHash: stableGraphHashes.get(ids.problem),
        judgeConfigHash, judgeConfigSnapshot: judgeConfig,
        language: 'cpp',
        code: longAcceptedCode,
        codeLength: Buffer.byteLength(longAcceptedCode),
        result: 'accepted',
        timeUsed: 2,
        memoryUsed: 768,
        score: 100,
        cases: JSON.stringify([{ result: 'Accepted', time: 2, memory: 768 }]),
        submitMethod: 'judge',
        submitScope: 'contest',
        canonicalContestId: contest.id,
        canonicalContestProblemId: fixtureNumber('e2e-contest-problem'),
        isGlobalVisible: true,
        createdAt: new Date(contestStartTime.getTime() + 37 * 60 * 1000),
    })
    for (const data of [
        {
          userId: ids.personalStudent,
          organizationId: ids.organization,
          oj: 'carits',
          problemId: 'E2E-1001',
          problemInternalId: String(ids.secondProblem),
          language: 'cpp',
          code: 'int main(){return 0;}',
          codeLength: 21,
          result: 'accepted',
          timeUsed: 2,
          memoryUsed: 768,
          score: 100,
          cases: JSON.stringify([{ result: 'Accepted', time: 2, memory: 768 }]),
          submitMethod: 'judge',
          submitScope: 'contest',
          canonicalContestId: contest.id,
          canonicalContestProblemId: fixtureNumber('e2e-contest-problem-b'),
          isGlobalVisible: true,
          createdAt: new Date(contestStartTime.getTime() + 20 * 60 * 1000),
        },
        {
          userId: ids.campusStudent,
          organizationId: ids.organization,
          oj: 'carits',
          problemId: 'E2E-1001',
          problemInternalId: String(ids.secondProblem),
          language: 'cpp',
          code: 'int main(){return 0;}',
          codeLength: 21,
          result: 'wrong_answer',
          timeUsed: 2,
          memoryUsed: 768,
          score: 0,
          cases: JSON.stringify([{ result: 'Wrong Answer', time: 2, memory: 768 }]),
          submitMethod: 'judge',
          submitScope: 'contest',
          canonicalContestId: contest.id,
          canonicalContestProblemId: fixtureNumber('e2e-contest-problem-b'),
          isGlobalVisible: true,
          createdAt: new Date(contestStartTime.getTime() + 25 * 60 * 1000),
        },
        {
          userId: ids.campusStudent,
          organizationId: ids.organization,
          oj: 'carits',
          problemId: 'E2E-1001',
          problemInternalId: String(ids.secondProblem),
          language: 'cpp',
          code: 'int main(){return 0;}',
          codeLength: 21,
          result: 'accepted',
          timeUsed: 2,
          memoryUsed: 768,
          score: 100,
          cases: JSON.stringify([{ result: 'Accepted', time: 2, memory: 768 }]),
          submitMethod: 'judge',
          submitScope: 'contest',
          canonicalContestId: contest.id,
          canonicalContestProblemId: fixtureNumber('e2e-contest-problem-b'),
          isGlobalVisible: true,
          createdAt: new Date(contestStartTime.getTime() + 50 * 60 * 1000),
        },
        {
          userId: ids.campusStudent,
          organizationId: ids.organization,
          oj: 'carits',
          problemId: 'E2E-1002',
          problemInternalId: String(ids.thirdProblem),
          language: 'cpp',
          code: 'int main(){return 0;}',
          codeLength: 21,
          result: 'wrong_answer',
          timeUsed: 2,
          memoryUsed: 768,
          score: 0,
          cases: JSON.stringify([{ result: 'Wrong Answer', time: 2, memory: 768 }]),
          submitMethod: 'judge',
          submitScope: 'contest',
          canonicalContestId: contest.id,
          canonicalContestProblemId: fixtureNumber('e2e-contest-problem-c'),
          isGlobalVisible: true,
          createdAt: new Date(contestStartTime.getTime() + 15 * 60 * 1000),
        },
        {
          userId: ids.campusStudent,
          organizationId: ids.organization,
          oj: 'carits',
          problemId: 'E2E-1002',
          problemInternalId: String(ids.thirdProblem),
          language: 'cpp',
          code: 'int main(){return 0;}',
          codeLength: 21,
          result: 'wrong_answer',
          timeUsed: 2,
          memoryUsed: 768,
          score: 0,
          cases: JSON.stringify([{ result: 'Wrong Answer', time: 2, memory: 768 }]),
          submitMethod: 'judge',
          submitScope: 'contest',
          canonicalContestId: contest.id,
          canonicalContestProblemId: fixtureNumber('e2e-contest-problem-c'),
          isGlobalVisible: true,
          createdAt: new Date(contestStartTime.getTime() + 30 * 60 * 1000),
        },
      ] satisfies FinalizedSubmissionSeed[]) {
      await createFinalizedSubmission(prisma, data)
    }
  } finally {
    await prisma.$disconnect()
  }
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
