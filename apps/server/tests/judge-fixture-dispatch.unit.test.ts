import { verificationFilter } from '../src/modules/problem/problem.verification-filter'
import { Prisma } from '@prisma/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FIXTURE_EXECUTION } from '@carits/oi-manager-judge-protocol'
import { pollVerificationQueue, isVerificationQueryTimeout } from '../src/modules/problem/problem.verification-claim'
import {
  executionQueueCandidates, verificationHomeRequired, captureFixtureSession, verificationResultOwned,
  executionHomePredicate, type VerificationScan,
} from '../src/modules/judge/application/judge-home-execution.service'

const session = { judgeId: 'local-a', connectionId: 'a-1', processBootId: 'boot1', hostId: 'host-a',
  languages: ['cpp17'], capabilities: [FIXTURE_EXECUTION] }
const input = { problemId: '71', judgeId: session.judgeId, session, languages: ['cpp17'], config: {} }
const clock = new Date('2026-12-01T00:00:00Z')
const txMock = (query = vi.fn()) => ({ $queryRaw: query }) as unknown as Prisma.TransactionClient
const transient = () => Object.assign(new Error('statement timeout'), { code: 'P2010', meta: { code: '57014', message: 'canceling statement due to statement timeout' } })
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })

describe('验证任务和题目测试数据独立准入', () => {
  it('严格模式老机器必须提前过滤；升级机器按独立快照接单，强制归属可恢复', () => {
    vi.stubEnv('JUDGE_HOME_MODE', 'strict')
    vi.stubEnv('JUDGE_DATA_MODE', 'replicated')
    vi.stubEnv('JUDGE_PROGRAM_VERIFICATION_REQUIRES_HOME', 'false')
    expect(verificationHomeRequired({ capabilities: [] })).toBe(true)
    expect(verificationHomeRequired(session)).toBe(false)
    vi.stubEnv('JUDGE_PROGRAM_VERIFICATION_REQUIRES_HOME', 'true')
    expect(verificationHomeRequired(session)).toBe(true)
  })
  it('无归属快照和固定归属使用相同队列门槛；开关或旧节点要求归属时 SQL 先排除无归属', () => {
    vi.stubEnv('JUDGE_HOME_MODE', 'observe')
    vi.stubEnv('JUDGE_FIXED_HOME_MODE', 'strict')
    vi.stubEnv('JUDGE_PROGRAM_VERIFICATION_REQUIRES_HOME', 'false')
    vi.stubEnv('JUDGE_PROGRAM_VERIFICATION_MIN_CREATED_AT', '2026-01-02')
    const filter = verificationFilter(session.judgeId, session)
    expect(filter.text).not.toContain('ProblemJudgeHome')
    expect(filter.text).toContain('version.language')
    expect(filter.text).toContain('attemptCount')
    expect(filter.text).toContain('job.report')
    expect(filter.text).toContain('job.mode')
    expect(filter.text).toContain('job."createdAt"')
    vi.stubEnv('JUDGE_PROGRAM_VERIFICATION_REQUIRES_HOME', 'true')
    expect(verificationFilter(session.judgeId, session).text).toContain('ProblemJudgeHome')
    expect(verificationFilter('wrong', session).text).toMatch(/(?:WHERE|AND) false/i)
    vi.stubEnv('JUDGE_PROGRAM_VERIFICATION_REQUIRES_HOME', 'false')
    vi.stubEnv('JUDGE_HOME_MODE', 'strict')
    vi.stubEnv('JUDGE_DATA_MODE', 'replicated')
    expect(verificationFilter(session.judgeId, { ...session, capabilities: [] }).text).toContain('ProblemJudgeHome')
    expect(verificationFilter(session.judgeId, session).text).not.toContain('ProblemJudgeHome')
  })
  it('强制归属时固定节点与当前库存、语言在查询时一起筛选', () => {
    vi.stubEnv('JUDGE_HOME_MODE', 'observe')
    vi.stubEnv('JUDGE_FIXED_HOME_MODE', 'strict')
    vi.stubEnv('JUDGE_DATA_MODE', 'single_home_local')
    vi.stubEnv('TESTDATA_INVENTORY_READY_GATE', 'enforce')
    vi.stubEnv('JUDGE_PROGRAM_VERIFICATION_REQUIRES_HOME', 'true')
    const sql = executionHomePredicate({ problem: Prisma.sql`job."problemId"`, judgeId: session.judgeId, session,
      requireHome: verificationHomeRequired(session), language: Prisma.sql`version.language` })
    expect(sql.text).toContain('ProblemJudgeHome')
    expect(sql.text).toContain('verifiedConnectionId')
    expect(sql.text).toContain('inventory.complete')
    expect(sql.text).toContain('version.language')
    expect(sql.values).toContain(session.connectionId)
  })
  it('无归属任务不读归属或数据目录；权限会话和语言仍必须匹配', async () => {
    vi.stubEnv('JUDGE_HOME_MODE', 'observe')
    vi.stubEnv('JUDGE_FIXED_HOME_MODE', 'strict')
    vi.stubEnv('JUDGE_PROGRAM_VERIFICATION_REQUIRES_HOME', 'false')
    const now = new Date()
    const node = { ...session, enabled: true, connected: true, lastSeenAt: now, capabilities: [] }
    const tx = { $queryRaw: vi.fn().mockResolvedValue([{ total: 0n }]),
      judgeNode: { findUnique: vi.fn().mockResolvedValue(node) } } as unknown as Prisma.TransactionClient
    const binding = await captureFixtureSession(tx, input)
    expect(binding).toMatchObject({ scope: 'program-fixtures', connectionId: 'a-1', processBootId: 'boot1' })
    expect(await captureFixtureSession(tx, { ...input, languages: ['python3'] })).toBeNull()
    expect(await captureFixtureSession(tx, { ...input, session: { ...session, connectionId: 'older' } })).toBeNull()
    expect(await captureFixtureSession(tx, { ...input, session: undefined })).toBeNull()
    expect(await captureFixtureSession(tx, { ...input, config: undefined })).toBeNull()
  })
  it('无法独立调度的旧节点无法在严格复本模式取得快照绑定', async () => {
    vi.stubEnv('JUDGE_HOME_MODE', 'strict')
    vi.stubEnv('JUDGE_DATA_MODE', 'replicated')
    const query = vi.fn()
    expect(await captureFixtureSession(txMock(query), { ...input, session: { ...session, capabilities: [] } })).toBeNull()
    expect(query).not.toHaveBeenCalled()
  })
  it('独立预检只接受正确节点和原进程，迟到回执、过期租约和伪造归属无效', async () => {
    const check = vi.fn().mockResolvedValue([{ judgeId: session.judgeId }])
    const tx = txMock(check)
    const request = { ...input, storedHome: { ...session, scope: 'program-fixtures' }, resultHome: undefined,
      executionDeadlineAt: new Date(Date.now() + 100000), executionLeaseUntil: new Date(Date.now() + 30000) }
    expect(await verificationResultOwned(tx, request)).toBe(true)
    for (const other of [{ processBootId: 'new' }, { connectionId: 'new' }, { judgeId: 'b' }, { hostId: 'b' }])
      expect(await verificationResultOwned(tx, { ...request, session: { ...session, ...other } })).toBe(false)
    expect(await verificationResultOwned(tx, { ...request, executionLeaseUntil: clock })).toBe(false)
    expect(await verificationResultOwned(tx, { ...request, resultHome: {} })).toBe(false)
    expect(check).toHaveBeenCalledTimes(1)
    check.mockResolvedValue([])
    expect(await verificationResultOwned(tx, request)).toBe(false)
  })
})

describe('短事务和跨轮扫描', () => {
  const order = { time: Prisma.sql`job."createdAt"`, id: Prisma.sql`job.id`, lock: Prisma.sql`job` }
  const queued = Array.from({ length: 2535 }, (_, i) => ({ queueId: i + 1, queueTime: clock }))
  it('同一时间入队的 2535 个候选每事务最多一页，可越过不可执行的队首且最终回绕', async () => {
    const window: VerificationScan = {}
    const seen: number[] = []
    for (let i = 0; i < 80; i++) {
      const start = window.after?.queueId ?? 0
      const query = vi.fn().mockResolvedValue(queued.slice(start, start + 32))
      for await (const candidate of executionQueueCandidates(txMock(query), Prisma.sql`SELECT 1 WHERE true`, { ...order, window }))
        seen.push(Number(candidate.queueId))
      expect(query).toHaveBeenCalledTimes(1)
      const statement = query.mock.calls[0][0]
      expect(statement.text).toContain('SKIP LOCKED LIMIT 32')
      if (i) expect(statement.values).toContain(start)
    }
    expect(seen).toEqual(queued.map(x => x.queueId))
    expect(window.after).toBeUndefined()
  })
  it('预算耗尽立即释放本页，成功返回后下一轮从头检查', async () => {
    const window: VerificationScan = {}
    const query = vi.fn().mockResolvedValue(queued.slice(0, 32))
    vi.spyOn(Date, 'now').mockReturnValueOnce(100).mockReturnValue(4200)
    const rows = []
    for await (const row of executionQueueCandidates(txMock(query), Prisma.empty, { ...order, window })) rows.push(row)
    expect(rows.length).toBe(1)
    expect(window.after?.queueId).toBe(1)
    for await (const row of executionQueueCandidates(txMock(query), Prisma.empty, { ...order, window })) { expect(row).toBeDefined(); break }
    expect(window.after).toBeUndefined()
  })
  it('只对回调内已回滚超时退避，事务提交结果未知或普通报错继续抛出', async () => {
    const fault = transient()
    const poll = { onTimeout: vi.fn(), retryAt: 0 }
    const transaction = vi.fn(async (inside: (work: () => Promise<never>) => Promise<never>) =>
      inside(async () => { throw fault }))
    expect(await pollVerificationQueue(poll, transaction)).toBeNull()
    expect(poll.onTimeout).toHaveBeenCalledOnce()
    expect(poll.retryAt).toBeGreaterThan(Date.now())
    expect(await pollVerificationQueue(poll, transaction)).toBeNull()
    expect(transaction).toHaveBeenCalledOnce()
    await expect(pollVerificationQueue({}, async () => { throw fault })).rejects.toBe(fault)
    await expect(pollVerificationQueue({}, inside => inside(async () => { throw new Error('write') }))).rejects.toThrow('write')
    expect(isVerificationQueryTimeout(Object.assign(new Error('Transaction expired'), { code: 'P2028', meta: {
      error: 'Transaction already closed: A query cannot be executed on an expired transaction.' } }))).toBe(true)
    expect(isVerificationQueryTimeout(Object.assign(new Error('Transaction commit failed'), { code: 'P2028' }))).toBe(false)
  })
})
