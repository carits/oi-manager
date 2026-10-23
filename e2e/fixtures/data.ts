import fs from 'node:fs'
import path from 'node:path'

export interface FixtureIds {
  users: {
    superAdmin: number
    platformAdmin: number
    principal: number
    teacher: number
    campusStudent: number
    personalStudent: number
    chatSender: number
    chatReceiver: number
    chatOutsider: number
  }
  school: number
  secondarySchool: number
  trainingInstitutionOrganization: number
  coachStudioOrganization: number
  team: number
  personalTeam: number
  problem: number
  secondProblem: number
  thirdProblem: number
  personalProblem: number
  problemList: number
  personalProblemList: number
  homework: number
  contest: number
  personalContest: number
  submission: string
  personalSubmission: string
  trainingSession: number
}

export function loadFixtureIds(): FixtureIds {
  const fixturePath = path.resolve(__dirname, '../../test-results/e2e-fixtures.json')
  if (!fs.existsSync(fixturePath)) {
    throw new Error(`Missing ${fixturePath}. Run pnpm test:ui:prepare first.`)
  }
  return JSON.parse(fs.readFileSync(fixturePath, 'utf8')) as FixtureIds
}
