import crypto from 'node:crypto'
import yaml from 'js-yaml'
import { afterEach, describe, expect, it } from 'vitest'
import { prisma } from '../src/prisma'
import { createTestUser } from './helpers/testUser'
import { cleanupTestdataFixtures, createTestdataFixture } from './helpers/testdataFixture'
import {
  acquireTestSetReader, ingestTestdataObject, loadTestSetSlotSpec,
  releaseTestSetReader, replaceTestSetSlot, TestSetSlotBusyError,
} from '../src/modules/problem/problem.testset-slot.service'
import {
  ContestRejudgeBarrierError, ensureContestRejudgeBarrierTx,
} from '../src/modules/contest/contest-command.service'

afterEach(cleanupTestdataFixtures)

async function fixture(mode: 'acm' | 'oi' = 'acm') {
  const owner = await createTestUser({ accountRole: 'platform_admin' })
  const id = crypto.randomInt(10_000_000, 2_000_000_000)
  const problem = await prisma.problem.create({ data: {
    id, platform: 'carits', problemId: String(id), title: '活动数据槽隔离回归',
    ownerId: owner.user.id, ownerType: 'platform_admin', libraryScope: 'platform', libraryKey: 'platform',
    visibility: 'public', status: 'published',
  } })
  const { stable } = await createTestdataFixture(problem.id, owner.user.id, mode)
  const contest = await prisma.contest.create({ data: { title: '固定数据比赛', contestDate: new Date(), status: 'finished' } })
  const item = await prisma.contestProblem.create({ data: {
    contestId: contest.id, canonicalProblemId: problem.id, orderIndex: 0,
    testSetSlot: 'STABLE', testSetGraphHash: stable.graphHash,
    testSetJudgeConfigHash: stable.judgeConfigHash, testSetFencingToken: stable.fencingToken,
  } })
  return { problem, stable, contest, item }
}

async function hold(contestId: number) {
  return prisma.$transaction(tx => ensureContestRejudgeBarrierTx(tx, contestId))
}

async function expectOriginalUnavailable(state: Awaited<ReturnType<typeof fixture>>) {
  const before = await prisma.contestProblem.findUniqueOrThrow({ where: { id: state.item.id } })
  const readers = await prisma.problemTestSetReader.findMany({ where: { problemId: state.problem.id } })
  const slot = await prisma.problemTestSetSlot.findUniqueOrThrow({ where: { problemId_slot: { problemId: state.problem.id, slot: 'STABLE' } } })
  await expect(hold(state.contest.id)).rejects.toBeInstanceOf(ContestRejudgeBarrierError)
  expect(await prisma.contestProblem.findUniqueOrThrow({ where: { id: state.item.id } })).toEqual(before)
  expect(await prisma.problemTestSetReader.findMany({ where: { problemId: state.problem.id } })).toEqual(readers)
  expect(await prisma.problemTestSetSlot.findUniqueOrThrow({ where: { problemId_slot: { problemId: state.problem.id, slot: 'STABLE' } } })).toEqual(slot)
}

describe('比赛当前数据槽屏障，不恢复旧数据版本', () => {
  it('原槽身份未变时可以幂等恢复唯一比赛读者', async () => {
    const state = await fixture()
    expect(await hold(state.contest.id)).toBe(true)
    const first = await prisma.contestProblem.findUniqueOrThrow({ where: { id: state.item.id } })
    expect(first.testSetReaderId).toEqual(expect.any(Number))
    expect(await hold(state.contest.id)).toBe(true)
    expect(await prisma.contestProblem.findUniqueOrThrow({ where: { id: state.item.id } })).toEqual(first)
    expect(await prisma.problemTestSetReader.count({ where: { problemId: state.problem.id, status: 'ACTIVE' } })).toBe(1)
    expect((await prisma.problemTestSetSlot.findUniqueOrThrow({ where: { problemId_slot: { problemId: state.problem.id, slot: 'STABLE' } } })).activeReaderCount).toBe(1)
  })

  it('仅修改评分规则也必须等待比赛读者，不重新指向历史比赛', async () => {
    const state = await fixture('oi')
    await hold(state.contest.id)
    const held = await prisma.contestProblem.findUniqueOrThrow({ where: { id: state.item.id } })
    const spec = (await loadTestSetSlotSpec(state.problem.id, 'STABLE'))!
    const objectIds = spec.subtasks!.flatMap(s => s.groups.flatMap(g => g.cases.map(c => [c.inputObjectId, c.outputObjectId])))
    spec.subtasks![0].groups.find(g => g.kind === 'official')!.type = 'sum'
    const writer = await replaceTestSetSlot({
      problemId: state.problem.id, slot: 'STABLE', source: 'admin_edit',
      baseConfigText: state.stable.judgeConfig, spec, expectedFencingToken: state.stable.fencingToken,
    })
    expect(writer.status).toBe('DRAINING')
    const waiting = await prisma.problemTestSetSlot.findUniqueOrThrow({ where: { problemId_slot: { problemId: state.problem.id, slot: 'STABLE' } } })
    expect(waiting).toMatchObject({ fencingToken: state.stable.fencingToken, graphHash: state.stable.graphHash, judgeConfigHash: state.stable.judgeConfigHash, activeReaderCount: 1, writerGateClosed: true })
    await expect(acquireTestSetReader({ problemId: state.problem.id, slot: 'STABLE', ownerType: 'JUDGE_RUN', ownerId: 'new-run' })).rejects.toBeInstanceOf(TestSetSlotBusyError)
    expect(await prisma.contestProblem.findUniqueOrThrow({ where: { id: state.item.id } })).toEqual(held)
    await releaseTestSetReader(held.testSetReaderId!)
    expect((await prisma.problemTestSetWriter.findUniqueOrThrow({ where: { id: writer.id } })).status).toBe('SUCCEEDED')
    const applied = await loadTestSetSlotSpec(state.problem.id, 'STABLE')
    expect(applied!.subtasks![0].groups.find(g => g.kind === 'official')!.type).toBe('sum')
    expect(applied!.subtasks!.flatMap(s => s.groups.flatMap(g => g.cases.map(c => [c.inputObjectId, c.outputObjectId])))).toEqual(objectIds)
    await expectOriginalUnavailable(state)
  })

  it.each(['checker', 'filename'] as const)('%s 配置改变后不能借相同数据对象恢复旧比赛', async key => {
    const state = await fixture()
    const spec = (await loadTestSetSlotSpec(state.problem.id, 'STABLE'))!
    const config = yaml.load(state.stable.judgeConfig) as Record<string, unknown>
    if (key === 'checker') {
      config.checker_type = 'testlib'
      config.checker = { language: 'cpp17', code: 'int main(){return 0;}' }
    } else config.filename = 'contest-data'
    const writer = await replaceTestSetSlot({
      problemId: state.problem.id, slot: 'STABLE', source: 'admin_edit',
      baseConfigText: yaml.dump(config), spec, expectedFencingToken: state.stable.fencingToken,
    })
    expect(writer.status).toBe('SUCCEEDED')
    const applied = await prisma.problemTestSetSlot.findUniqueOrThrow({ where: { problemId_slot: { problemId: state.problem.id, slot: 'STABLE' } } })
    expect(applied.graphHash).toBe(state.stable.graphHash)
    expect(applied.judgeConfigHash).not.toBe(state.stable.judgeConfigHash)
    expect(applied.fencingToken).toBe(state.stable.fencingToken + 1)
    await expectOriginalUnavailable(state)
  })

  it('输入对象变化不能用管理员编辑来源或相同文件名绕过原快照', async () => {
    const state = await fixture()
    const spec = (await loadTestSetSlotSpec(state.problem.id, 'STABLE'))!
    const replacement = await ingestTestdataObject(state.problem.id, Buffer.from('4 5\n'))
    spec.cases![0].inputObjectId = replacement.id
    const writer = await replaceTestSetSlot({
      problemId: state.problem.id, slot: 'STABLE', source: 'admin_edit',
      baseConfigText: state.stable.judgeConfig, spec, expectedFencingToken: state.stable.fencingToken,
    })
    expect(writer.status).toBe('SUCCEEDED')
    expect((await prisma.problemTestSetSlot.findUniqueOrThrow({ where: { problemId_slot: { problemId: state.problem.id, slot: 'STABLE' } } })).graphHash).not.toBe(state.stable.graphHash)
    await expectOriginalUnavailable(state)
  })

  it('内容完全相同但 fencing 已推进时仍拒绝重挂原比赛', async () => {
    const state = await fixture()
    const writer = await replaceTestSetSlot({
      problemId: state.problem.id, slot: 'STABLE', source: 'admin_edit',
      baseConfigText: state.stable.judgeConfig, spec: (await loadTestSetSlotSpec(state.problem.id, 'STABLE'))!,
      expectedFencingToken: state.stable.fencingToken,
    })
    expect(writer.status).toBe('SUCCEEDED')
    const applied = await prisma.problemTestSetSlot.findUniqueOrThrow({ where: { problemId_slot: { problemId: state.problem.id, slot: 'STABLE' } } })
    expect(applied.graphHash).toBe(state.stable.graphHash)
    expect(applied.judgeConfigHash).toBe(state.stable.judgeConfigHash)
    expect(applied.fencingToken).toBe(state.stable.fencingToken + 1)
    await expectOriginalUnavailable(state)
  })

  it('多题中一题快照无效时整体回滚，不遗留前一题读者或指针', async () => {
    const state = await fixture()
    await prisma.contestProblem.create({ data: {
      contestId: state.contest.id, canonicalProblemId: state.problem.id, orderIndex: 1,
      testSetSlot: 'STABLE', testSetGraphHash: null, testSetFencingToken: null,
    } })
    const before = await prisma.contestProblem.findMany({ where: { contestId: state.contest.id } })
    await expect(hold(state.contest.id)).rejects.toBeInstanceOf(ContestRejudgeBarrierError)
    expect(await prisma.contestProblem.findMany({ where: { contestId: state.contest.id } })).toEqual(before)
    expect(await prisma.problemTestSetReader.count({ where: { problemId: state.problem.id } })).toBe(0)
    expect((await prisma.problemTestSetSlot.findUniqueOrThrow({ where: { problemId_slot: { problemId: state.problem.id, slot: 'STABLE' } } })).activeReaderCount).toBe(0)
  })
})
