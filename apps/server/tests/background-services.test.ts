import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  stopCron: vi.fn(),
  stopAutoVerify: vi.fn(),
  startCron: vi.fn(),
  startAutoVerify: vi.fn(),
  listPendingPlatforms: vi.fn(),
  reconcileExistingOjFetchJobs: vi.fn(),
  recoverStaleJobs: vi.fn(),
  processOjFetchQueue: vi.fn(),
}))

vi.mock('../src/lib/cron-tasks', () => ({
  startCronTasks: mocks.startCron.mockImplementation(() => mocks.stopCron),
}))
vi.mock('../src/modules/oj-account/application/oj-account.service', () => ({
  startAutoVerifyScheduler: mocks.startAutoVerify.mockImplementation(() => mocks.stopAutoVerify),
}))
vi.mock('../src/lib/logger', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('../src/modules/oj-fetcher/application/oj-fetcher-queue.service', () => ({
  listPendingOjFetchPlatforms: mocks.listPendingPlatforms.mockResolvedValue([]),
  reconcileExistingOjFetchJobs: mocks.reconcileExistingOjFetchJobs.mockResolvedValue({ reconciled: 0 }),
  recoverStaleOjFetchJobs: mocks.recoverStaleJobs.mockResolvedValue(0),
}))
vi.mock('../src/modules/oj-fetcher/application/oj-fetcher-worker.service', () => ({
  processOjFetchQueue: mocks.processOjFetchQueue,
}))

import { startExecutorServices, startOjFetchQueueScheduler, startSchedulerServices } from '../src/lib/background-services'

describe('singleton background service orchestration', () => {
  beforeEach(() => vi.clearAllMocks())

  it('keeps leader-only schedulers out of parallel executors', async () => {
    const services = startSchedulerServices()
    expect(mocks.startCron).toHaveBeenCalledTimes(1)
    expect(mocks.startAutoVerify).toHaveBeenCalledTimes(1)

    await services.stop()
    await services.stop()
    expect(mocks.stopAutoVerify).toHaveBeenCalledTimes(1)
    expect(mocks.stopCron).toHaveBeenCalledTimes(1)
  })

  it('waits for the auto verifier to finish during scheduler shutdown', async () => {
    let release!: () => void
    const pending = new Promise<void>(resolve => { release = resolve })
    mocks.stopAutoVerify.mockReturnValueOnce(pending)

    const services = startSchedulerServices()
    let stopped = false
    const stopping = services.stop().then(() => { stopped = true })

    await Promise.resolve()
    expect(stopped).toBe(false)

    release()
    await stopping
    expect(stopped).toBe(true)
  })

  it('starts only parallel-safe work in an executor', async () => {
    const services = startExecutorServices()
    expect(mocks.startCron).not.toHaveBeenCalled()
    expect(mocks.startAutoVerify).not.toHaveBeenCalled()
    await services.stop()
    await services.stop()
  })

  it('并发停止均等待同一 Cron 与自动验证排空', async () => {
    let release!: () => void
    mocks.stopCron.mockReturnValueOnce(new Promise<void>(resolve => { release = resolve }))
    const services = startSchedulerServices(), first = services.stop(), second = services.stop()
    expect(second).toBe(first)
    let drained = false; void second.then(() => { drained = true })
    await Promise.resolve(); expect(drained).toBe(false)
    expect(mocks.stopCron).toHaveBeenCalledTimes(1); expect(mocks.stopAutoVerify).toHaveBeenCalledTimes(1)
    release(); await first; expect(drained).toBe(true)
  })

  it('does not block stale recovery behind a long-running platform queue', async () => {
    let release!: () => void
    const platformJob = new Promise<void>(resolve => { release = resolve })
    mocks.listPendingPlatforms.mockResolvedValueOnce(['qoj']).mockResolvedValue([])
    mocks.processOjFetchQueue.mockReturnValueOnce(platformJob)

    const stop = startOjFetchQueueScheduler(10)
    await new Promise(resolve => setTimeout(resolve, 35))
    expect(mocks.recoverStaleJobs.mock.calls.length).toBeGreaterThan(1)
    expect(mocks.processOjFetchQueue).toHaveBeenCalledWith('qoj', 3)

    release()
    await stop()
  })
})
