import { beforeEach, describe, expect, it, vi } from 'vitest'

// 完全隔离的调度/业务 Promise 夹具，不使用数据库或正式任务。
const mocks = vi.hoisted(() => ({
  tasks: [] as Array<{ run: () => unknown; stop: ReturnType<typeof vi.fn> }>,
  chatWork: vi.fn(), stopFailure: false,
}))
vi.mock('node-cron', () => ({ default: { schedule: (_expression: string, run: () => unknown) => {
  const task = { run, stop: vi.fn(async () => { if (mocks.stopFailure) throw new Error('隔离停止失败') }) }
  mocks.tasks.push(task); return task
} } }))
vi.mock('../src/lib/logger', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('../src/prisma', () => ({ prisma: { testcaseCandidate: { findMany: vi.fn(async () => []), updateMany: vi.fn(async () => ({ count: 0 })) } } }))
vi.mock('../src/lib/testdata-object-gc', () => ({ collectOrphanTestdataObjects: vi.fn(async () => ({})) }))
vi.mock('../src/modules/storage/content-blob.service', () => ({ collectOrphanContentBlobs: vi.fn(async () => ({})), releaseBlobReferences: vi.fn(async () => {}) }))
vi.mock('../src/modules/chat/application/chat-maintenance.service', () => ({ runChatMaintenance: mocks.chatWork }))
vi.mock('../src/modules/chat/application/chat-sticker.service', () => ({ expireStagedStickerImports: vi.fn(async () => 0) }))
vi.mock('../src/modules/problem/problem.candidate-selector.service', () => ({ maybeAutoSelectCandidate: vi.fn(async () => ({ promoted: false })), reconcileSelectedCandidateWriters: vi.fn(async () => 0) }))
vi.mock('../src/modules/problem/problem.data-generation.service', () => ({ reconcileDataGenerationWriters: vi.fn(async () => 0) }))
vi.mock('../src/modules/problem/problem.testset-slot.service', () => ({ expireTestSetReaders: vi.fn(async () => 0), processTestSetWriters: vi.fn(async () => 0), reconcilePromotionWriters: vi.fn(async () => 0), recoverInterruptedTestSetWriters: vi.fn(async () => 0) }))
beforeEach(() => { vi.resetModules(); mocks.tasks.splice(0); mocks.chatWork.mockReset(); mocks.stopFailure = false })

describe('Cron 的领取关闭与在途等待', () => {
  it('关闭后迟到回调不领取，并发停止均等待同一在途写任务', async () => {
    let finish!: () => void; mocks.chatWork.mockReturnValue(new Promise<void>(resolve => { finish = resolve }))
    const { startCronTasks } = await import('../src/lib/cron-tasks'), stop = startCronTasks()
    const work = mocks.tasks[1]!.run(); const first = stop(), second = stop(); expect(second).toBe(first)
    let drained = false; void first.then(() => { drained = true })
    await Promise.resolve(); await Promise.resolve(); expect(drained).toBe(false)
    mocks.tasks[1]!.run(); expect(mocks.chatWork).toHaveBeenCalledTimes(1)
    finish(); await work; await first; expect(drained).toBe(true)
    for (const task of mocks.tasks) expect(task.stop).toHaveBeenCalledTimes(1)
  })
  it('计时器停止失败也等待在途任务，然后拒绝宣称排空', async () => {
    let finish!: () => void; mocks.chatWork.mockReturnValue(new Promise<void>(resolve => { finish = resolve }))
    const { startCronTasks } = await import('../src/lib/cron-tasks'), stop = startCronTasks(); const work = mocks.tasks[1]!.run(); mocks.stopFailure = true
    const stopping = stop(), rejection = expect(stopping).rejects.toThrow('Cron 排空未完成')
    let terminal = false; void stopping.catch(() => { terminal = true })
    await Promise.resolve(); await Promise.resolve(); expect(terminal).toBe(false)
    finish(); await work; await rejection; expect(terminal).toBe(true)
    expect(stop()).toBe(stopping)
  })
  it('前一组完成后才允许建立下一组 Cron，不重用已停止的计时器', async () => {
    const { startCronTasks } = await import('../src/lib/cron-tasks'), first = startCronTasks(); expect(startCronTasks()).toBe(first)
    await first(); const next = startCronTasks(); expect(next).not.toBe(first); expect(mocks.tasks).toHaveLength(6); await next()
  })
})
