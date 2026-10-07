import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  transition: vi.fn(),
  transaction: vi.fn(async (work: (tx: object) => Promise<unknown>) => work({})),
  info: vi.fn(),
}))
vi.mock('../src/prisma', () => ({ prisma: { $transaction: mocks.transaction } }))
vi.mock('../src/lib/logger', () => ({ logger: { info: mocks.info }, default: { info: mocks.info } }))
vi.mock('../src/modules/contest/contest-command.service', () => ({
  transitionContestLifecycleTx: mocks.transition,
  createContestTx: vi.fn(),
  deleteContestTx: vi.fn(),
  updateContestTx: vi.fn(),
}))
import { synchronizeContestStatus } from '../src/modules/contest/application/contest-crud.service'

const contest = {
  id: 'c30de958-b78d-445c-8bf2-dd1551bce413',
  createdBy: 'manager',
  status: 'upcoming',
  startTime: new Date('2026-10-07T10:00:00Z'),
  endTime: new Date('2026-10-07T12:00:00Z'),
}

describe('比赛详情自动状态同步', () => {
  beforeEach(() => vi.clearAllMocks())

  it('自动开始传递已解析的数字标识，而不是页面字符串身份', async () => {
    mocks.transition.mockResolvedValue({ contest: { status: 'ongoing' }, visibleSubmissionCount: 0 })
    expect(await synchronizeContestStatus(128, contest, new Date('2026-10-07T11:00:00Z'))).toBe('ongoing')
    expect(mocks.transition).toHaveBeenCalledWith(expect.any(Object), expect.objectContaining({
      publicId: 128, expectedStatus: 'upcoming', targetStatus: 'ongoing', actorUserId: 'manager',
    }))
  })

  it('自动结束保留提交公开，并使用数字查询标识', async () => {
    mocks.transition.mockResolvedValue({ contest: { status: 'finished' }, visibleSubmissionCount: 3 })
    expect(await synchronizeContestStatus(128, { ...contest, status: 'ongoing' }, new Date('2026-10-07T13:00:00Z'))).toBe('finished')
    expect(mocks.transition).toHaveBeenCalledWith(expect.any(Object), expect.objectContaining({
      publicId: 128, expectedStatus: 'ongoing', targetStatus: 'finished',
    }))
    expect(mocks.info).toHaveBeenCalledWith('contest_submissions_visible', expect.objectContaining({
      metadata: { contestId: contest.id, updatedCount: 3 },
    }))
  })

  it('状态未变化时不写入，也不触发同步命令', async () => {
    expect(await synchronizeContestStatus(128, { ...contest, status: 'ongoing' }, new Date('2026-10-07T11:00:00Z'))).toBe('ongoing')
    expect(mocks.transaction).not.toHaveBeenCalled()
  })
})
