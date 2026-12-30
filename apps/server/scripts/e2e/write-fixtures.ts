import '../reject-direct-test-database'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()
const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(scriptDir, '../../../..')

async function required<T>(label: string, query: Promise<T | null>): Promise<T> {
  const value = await query
  if (!value) throw new Error(`Missing E2E fixture: ${label}`)
  return value
}

async function main() {
  const [
    superAdmin,
    platformAdmin,
    principal,
    teacher,
    campusStudent,
    personalStudent,
    chatSender,
    chatReceiver,
    chatOutsider,
    school,
    secondarySchool,
    team,
    personalTeam,
    problem,
    secondProblem,
    thirdProblem,
    personalProblem,
    problemList,
    personalProblemList,
    homework,
    contest,
    personalContest,
    submission,
    personalSubmission,
    trainingSession,
  ] = await Promise.all([
    required('admin', prisma.user.findUnique({ where: { username: 'admin' } })),
    required('platform_admin', prisma.user.findUnique({ where: { username: 'platform_admin' } })),
    required('teacher1', prisma.user.findUnique({ where: { username: 'teacher1' } })),
    required('teacher2', prisma.user.findUnique({ where: { username: 'teacher2' } })),
    required('student1', prisma.user.findUnique({ where: { username: 'student1' } })),
    required('personal_student1', prisma.user.findUnique({ where: { username: 'personal_student1' } })),
    required('chat_sender', prisma.user.findUnique({ where: { username: 'chat_sender' } })),
    required('chat_receiver', prisma.user.findUnique({ where: { username: 'chat_receiver' } })),
    required('chat_outsider', prisma.user.findUnique({ where: { username: 'chat_outsider' } })),
    required('school-default', prisma.school.findFirst({ where: { name: 'E2E School' } })),
    required('school-secondary', prisma.school.findFirst({ where: { name: 'E2E Secondary School' } })),
    required('team', prisma.team.findFirst({ where: { name: 'E2E Training Team' } })),
    required('personal team', prisma.team.findFirst({ where: { name: 'E2E Personal Team' } })),
    required('problem', prisma.problem.findFirst({ where: { platform: 'carits', problemId: 'E2E-1000' } })),
    required('second problem', prisma.problem.findFirst({ where: { platform: 'carits', problemId: 'E2E-1001' } })),
    required('third problem', prisma.problem.findFirst({ where: { platform: 'carits', problemId: 'E2E-1002' } })),
    required('personal problem', prisma.problem.findFirst({ where: { platform: 'codeforces', problemId: '1000A' } })),
    required('problem list', prisma.problemList.findFirst({ where: { title: 'E2E Basic Problem List' } })),
    required('personal problem list', prisma.problemList.findFirst({ where: { scope: 'personal' } })),
    required('assignment', prisma.assignment.findFirst({ where: { title: 'E2E Active Homework' } })),
    required('contest', prisma.contest.findFirst({ where: { type: 'contest', scope: 'campus' }, orderBy: { id: 'asc' } })),
    required('personal contest', prisma.contest.findFirst({ where: { type: 'contest', scope: 'personal' }, orderBy: { id: 'asc' } })),
    required('submission', prisma.submission.findFirst({
      where: { User: { username: 'student1' }, submitScope: 'assignment', CurrentJudgeRun: { is: { result: 'accepted' } } },
      orderBy: { createdAt: 'asc' },
    })),
    required('personal submission', prisma.submission.findFirst({
      where: { User: { username: 'personal_student1' }, submitScope: 'problem' },
    })),
    required('training session', prisma.trainingSession.findFirst({ where: { title: 'E2E 教练训练' } })),
  ])

  const output = {
    users: {
      superAdmin: superAdmin.id,
      platformAdmin: platformAdmin.id,
      principal: principal.id,
      teacher: teacher.id,
      campusStudent: campusStudent.id,
      personalStudent: personalStudent.id,
      chatSender: chatSender.id,
      chatReceiver: chatReceiver.id,
      chatOutsider: chatOutsider.id,
    },
    school: school.id,
    secondarySchool: secondarySchool.id,
    trainingInstitutionOrganization: (await required('training institution', prisma.organization.findFirst({ where: { name: 'E2E Training Institution' } }))).id,
    coachStudioOrganization: (await required('coach studio', prisma.organization.findFirst({ where: { name: 'E2E Coach Studio' } }))).id,
    team: team.id,
    personalTeam: personalTeam.id,
    problem: problem.id,
    secondProblem: secondProblem.id,
    thirdProblem: thirdProblem.id,
    personalProblem: personalProblem.id,
    problemList: problemList.id,
    personalProblemList: personalProblemList.id,
    homework: homework.id,
    contest: contest.id,
    personalContest: personalContest.id,
    submission: String(submission.id),
    personalSubmission: String(personalSubmission.id),
    trainingSession: trainingSession.id,
  }

  const outputDir = path.join(rootDir, 'test-results')
  fs.mkdirSync(outputDir, { recursive: true })
  fs.writeFileSync(
    path.join(outputDir, 'e2e-fixtures.json'),
    `${JSON.stringify(output, null, 2)}\n`,
    'utf8',
  )
}

main()
  .finally(async () => prisma.$disconnect())
  .catch(error => {
    console.error(error)
    process.exit(1)
  })
