import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { prisma } from '../../src/prisma'
import { ingestTestdataObject } from '../../src/modules/testdata/application/testdata-domain.service'
import { JUDGE_CAPABILITIES } from '@carits/oi-manager-judge-protocol'
import { registerReplicaNode, disconnectReplicaNode, replicatedJudgeData } from '../../src/modules/judge/application/judge-data-replica.service'
import { getSlotJudgeReadiness } from '../../src/modules/problem/problem.judge-readiness.service'
import { ensureInitialTestSetSlots } from '../../src/modules/problem/problem.testset-slot.service'
import { isolatedTestTarget } from './test-database-safety'

const root = isolatedTestTarget(process.env, path.resolve(__dirname, '../..')).storage.TESTDATA_DIR
const createdDirectories: string[] = []
const testJudges: Array<{judgeId: string; connectionId: string}> = []

export async function registerPracticeFixtureJudge() {
  const judgeId = 'practice-test-' + crypto.randomUUID()
  const connectionId = await registerReplicaNode({ judgeId, judgeVersion: '3.0.7', protocolVersion: 3,
    processBootId: crypto.randomUUID(), capabilities: [...JUDGE_CAPABILITIES], languages: ['cpp', 'cpp17', 'python3'],
  }, () => {})
  testJudges.push({ judgeId, connectionId })
}

export async function prepareFixtureDirectory(problemId: number) {
  if (!Number.isSafeInteger(problemId) || problemId <= 0) throw new Error('测试题目编号无效')
  const directory = path.join(root, String(problemId))
  await fs.promises.mkdir(root, { recursive: true })
  await fs.promises.mkdir(directory)
  createdDirectories.push(directory)
  return directory
}

/** 用完整文件、文件元数据和测试点建立真实数据槽。 */
export async function createTestdataFixture(problemId: number, ownerId: number, mode: 'acm' | 'oi' = 'acm') {
  const directory = await prepareFixtureDirectory(problemId)
  const input = Buffer.from('1 2\n'), output = Buffer.from('3\n')
  await Promise.all([
    fs.promises.writeFile(path.join(directory, '1.in'), input, { flag: 'wx' }),
    fs.promises.writeFile(path.join(directory, '1.out'), output, { flag: 'wx' }),
  ])
  const config = JSON.stringify({
    mode, type: 'default', time: '1000ms', memory: '256MB',
    ...(mode === 'oi'
      ? { subtasks: [{ id: 1, score: 100, type: 'min', cases: [{ input: '1.in', output: '1.out' }] }] }
      : { cases: [{ input: '1.in', output: '1.out' }] }),
  })
  await prisma.problem.update({ where: { id: problemId }, data: { judgeConfig: config } })
  const inputSha256 = crypto.createHash('sha256').update(input).digest('hex')
  const outputSha256 = crypto.createHash('sha256').update(output).digest('hex')
  await Promise.all([ingestTestdataObject(problemId, input), ingestTestdataObject(problemId, output)])
  const inputFile = await prisma.testdataFile.create({ data: {
    problemId, filename: '1.in', size: input.length, sha256: inputSha256,
    md5: crypto.createHash('md5').update(input).digest('hex'),
  } })
  const outputFile = await prisma.testdataFile.create({ data: {
    problemId, filename: '1.out', size: output.length, sha256: outputSha256,
    md5: crypto.createHash('md5').update(output).digest('hex'),
  } })
  await prisma.problemTestcase.create({ data: {
    problemId, inputFileId: inputFile.id, outputFileId: outputFile.id,
    inputSha256, outputSha256, source: 'official', orderIndex: 0,
  } })
  const slots = await ensureInitialTestSetSlots(problemId, String(ownerId))
  const stable = slots.find(slot => slot.slot === 'STABLE')
  if (!stable?.graphHash || (replicatedJudgeData() && !stable.datasetManifestHash) || !(await getSlotJudgeReadiness(problemId, 'STABLE', stable.fencingToken)).ready) throw new Error('正式测试数据槽初始化失败')
  return { stable }
}

export async function cleanupTestdataFixtures() {
  for (const node of testJudges.splice(0)) await disconnectReplicaNode(node.judgeId, node.connectionId)
  for (const directory of createdDirectories.splice(0)) {
    if (path.dirname(directory) !== root || !/^[1-9]\d*$/.test(path.basename(directory))) {
      throw new Error('测试数据夹具清理路径越界')
    }
    const [realRoot, realDirectory] = await Promise.all([fs.promises.realpath(root), fs.promises.realpath(directory)])
    if (realDirectory !== path.join(realRoot, path.basename(directory))
      || (await fs.promises.lstat(directory)).isSymbolicLink()) {
      throw new Error('测试数据夹具不可经符号链接清理')
    }
    await fs.promises.rm(directory, { recursive: true, force: true })
  }
}
