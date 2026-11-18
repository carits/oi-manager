import { createHash, randomUUID } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { prisma } from '../src/prisma'
import { executionDatasetReference } from '../src/modules/judge/application/judge-home-execution.service'
import { recordJudgeLocalTestdata, reserveNumericTestdataBatch } from '../src/modules/testdata/application/testdata.service'
import { createTestUser } from './helpers/testUser'

it('固定 Judge 首先确认输入时保留待上传的答案，仅在第二个回执后建成样例对', async () => {
  const { userId } = await createTestUser()
  const problem = await prisma.problem.create({
    data: {
      platform: 'carits',
      problemId: randomUUID(),
      title: '半对回执回归',
      ownerId: userId,
      personalOwnerUserId: userId,
      libraryScope: 'personal',
      libraryKey: 'personal:' + userId,
    },
  })
  const problemId = String(problem.id)
  const record = (file: { id: number; filename: string }, text: string) =>
    recordJudgeLocalTestdata(
      problemId,
      [{ filename: file.filename, size: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex') }],
      false,
      'sample',
      file.id,
    )
  const [input, output] = await reserveNumericTestdataBatch(problemId, ['input.in', 'input.out'])
  await record(input, '1 2\n')
  expect(await prisma.testdataFile.findUniqueOrThrow({ where: { id: output.id } })).toMatchObject({ sha256: null })
  expect(await prisma.problemTestcase.count({ where: { problemId: problem.id } })).toBe(0)
  await record(output, '3\n')
  expect(await prisma.problemTestcase.findMany({ where: { problemId: problem.id } })).toMatchObject([
    { inputFileId: input.id, outputFileId: output.id, source: 'sample', enabled: true },
  ])
})

it('固定 Judge 派发携带原始槽和清单，拒绝为缺失清单的任务签发租约', () => {
  const home = {
    homeJudgeId: 'judge-a',
    homeEpoch: '1',
    connectionId: randomUUID(),
    processBootId: randomUUID(),
    dataVolumeId: 'volume',
  }
  const manifestHash = 'a'.repeat(64)
  vi.stubEnv('JUDGE_DATA_MODE', 'single_home_local')
  try {
    expect(executionDatasetReference('STABLE', manifestHash, home)).toEqual({
      datasetSlot: 'STABLE',
      datasetManifestHash: manifestHash,
    })
    expect(() => executionDatasetReference('STABLE', null, home)).toThrow('DATASET_CLAIM_INVALID')
    expect(executionDatasetReference('STABLE', null)).toEqual({})
    vi.stubEnv('JUDGE_DATA_MODE', 'replicated')
    expect(executionDatasetReference('EVOLVING', manifestHash)).toEqual({
      datasetSlot: 'EVOLVING',
      datasetManifestHash: manifestHash,
    })
  } finally {
    vi.unstubAllEnvs()
  }
})
