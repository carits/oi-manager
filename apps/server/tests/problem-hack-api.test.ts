import crypto from 'crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as judgePrograms from '../src/modules/problem/problem.judge-program.service'
import { createTestApp, createAuthenticatedRequest } from './helpers/testRequest'
import { createTestUser } from './helpers/testUser'
import { generateTokenFromUser } from './helpers/testToken'
import { createTestProblem } from './helpers/problemListHelpers'
import { prisma } from '../src/prisma'

const app = createTestApp()

describe('problem Hack HTTP boundary', () => {
  let manager: Awaited<ReturnType<typeof createTestUser>>
  let student: Awaited<ReturnType<typeof createTestUser>>
  let problem: Awaited<ReturnType<typeof createTestProblem>>

  beforeEach(async () => {
    manager = await createTestUser({ accountRole: 'platform_admin' })
    student = await createTestUser({ organization: { role: 'student' } })
    problem = await createTestProblem({ ownerId: manager.user.id, title: 'Hack API 测试题' })
    const judgeConfig = JSON.stringify({
      mode: 'acm',
      type: 'default',
      cases: [{ input: '1.in', output: '1.out' }],
    })
    await prisma.problem.update({ where: { id: problem.id }, data: { judgeConfig, dataContributionEnabled: true } })
    await prisma.problemTestSetSlot.createMany({ data: ['STABLE', 'EVOLVING'].map((slot, index) => ({
      problemId: problem.id, slot: slot as 'STABLE' | 'EVOLVING', mode: 'acm', source: 'initial', judgeConfig,
      judgeConfigHash: 'a'.repeat(64), graphHash: (index ? 'c' : 'b').repeat(64),
      materializedPath: `slots/${slot.toLowerCase()}`, fencingToken: 1,
    })) })
  })

  it('requires management permission for Hack configuration', async () => {
    const managerClient = createAuthenticatedRequest(app, generateTokenFromUser(manager.user))
    const studentClient = createAuthenticatedRequest(app, generateTokenFromUser(student.user))
    const config = await managerClient.get(`/api/problems/${problem.id}/hack-config`)
    expect(config.status).toBe(200)
    expect(config.body.data.revision).toBe(0)
    expect((await studentClient.get(`/api/problems/${problem.id}/hack-config`)).status).toBe(404)
  })

  it('引用激活程序时复用节点验证结果，不在主机再次编译', async () => {
    const compile = vi.spyOn(judgePrograms, 'compileJudgeProgram')
    try {
      await prisma.testdataFile.create({ data: { id: crypto.randomUUID(), problemId: problem.id, filename: '1.in', size: 4, md5: 'a'.repeat(32), sha256: 'a'.repeat(64) } })
      const versions: Record<string, string> = {}
      for (const kind of ['standard', 'validator']) {
        const programId = crypto.randomUUID(), versionId = crypto.randomUUID()
        versions[kind] = versionId
        await prisma.problemJudgeProgram.create({ data: { id: programId, problemId: problem.id, kind, name: kind, language: 'cpp17', currentVersionId: versionId, createdBy: manager.user.id } })
        await prisma.problemJudgeProgramVersion.create({ data: { id: versionId, programId, problemId: problem.id, versionNumber: 1, language: 'cpp17', source: 'int main(){return 0;}', sourceSha256: 'b'.repeat(64), compileStatus: 'passed', lifecycleStatus: 'active', protocol: `oj.${kind}/v1`, activatedAt: new Date(), createdBy: manager.user.id } })
      }
      const client = createAuthenticatedRequest(app, generateTokenFromUser(manager.user))
      const result = await client.put(`/api/problems/${problem.id}/hack-config`).send({ enabled: true, standardSource: '', validatorSource: '', classifierSource: '', standardProgramVersionId: versions.standard, validatorProgramVersionId: versions.validator, expectedRevision: 0 })
      expect(result.status, JSON.stringify(result.body)).toBe(200)
      expect(compile).not.toHaveBeenCalled()
    } finally { compile.mockRestore() }
  })

  it('跨机器环境要求先完成节点程序验证', async () => {
    const previous = process.env.JUDGE_ASSET_DISTRIBUTION
    process.env.JUDGE_ASSET_DISTRIBUTION = 'true'
    try {
      const client = createAuthenticatedRequest(app, generateTokenFromUser(manager.user))
      const result = await client.put(`/api/problems/${problem.id}/hack-config`).send({ enabled: true, standardSource: 'int main(){}', validatorSource: 'int main(){}', classifierSource: '', expectedRevision: 0 })
      expect(result.status).toBe(409)
      expect(result.body.code).toBe('HACK_PROGRAM_VERSION_REQUIRED')
    } finally {
      if (previous === undefined) delete process.env.JUDGE_ASSET_DISTRIBUTION
      else process.env.JUDGE_ASSET_DISTRIBUTION = previous
    }
  })

  it('uses configuration revision CAS and allows only one concurrent writer', async () => {
    const client = createAuthenticatedRequest(app, generateTokenFromUser(manager.user))
    const first = await client.put(`/api/problems/${problem.id}/hack-config`).send({
      enabled: false,
      standardSource: 'first',
      validatorSource: '',
      classifierSource: '',
      expectedRevision: 0,
    })
    expect(first.status).toBe(200)
    expect(first.body.data.revision).toBe(1)

    const stale = await client.put(`/api/problems/${problem.id}/hack-config`).send({
      enabled: false,
      standardSource: 'stale',
      validatorSource: '',
      classifierSource: '',
      expectedRevision: 0,
    })
    expect(stale.status).toBe(409)
    expect(stale.body.code).toBe('HACK_CONFIG_STALE')

    const results = await Promise.all([
      client.put(`/api/problems/${problem.id}/hack-config`).send({
        enabled: false,
        standardSource: 'writer-a',
        validatorSource: '',
        classifierSource: '',
        expectedRevision: 1,
      }),
      client.put(`/api/problems/${problem.id}/hack-config`).send({
        enabled: false,
        standardSource: 'writer-b',
        validatorSource: '',
        classifierSource: '',
        expectedRevision: 1,
      }),
    ])
    expect(results.map(result => result.status).sort()).toEqual([200, 409])
    const saved = await prisma.problemHackConfig.findUniqueOrThrow({
      where: { problemId: problem.id },
    })
    expect(saved.revision).toBe(2)
    expect(['writer-a', 'writer-b']).toContain(saved.standardSource)
  })
})
