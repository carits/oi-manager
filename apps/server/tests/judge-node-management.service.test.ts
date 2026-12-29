import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { JudgeNode, PrismaClient } from '@prisma/client'
import { manageJudgeNode, type JudgeNodeManagementCommand } from '../src/modules/judge/application/judge-node-management.service'

vi.mock('../src/prisma', () => ({ prisma: {} }))
const now = new Date('2026-10-08T12:00:00Z')
const GIB = 1024n ** 3n
let node: JudgeNode
let actor: { role: string; status: string } | null
let reservations: bigint
let homeCount: number
let replicaCount: number
let failAudit: boolean
let audit: Array<Record<string, unknown>>
let tx: ReturnType<typeof transaction>
let database: PrismaClient
let replica: Record<string, unknown>
let home: { problemId: string; judgeId: string; homeEpoch: bigint } | null
let currentManifest: string | null
let writer: Record<string, unknown> | null
function transaction() {
  return {
    $executeRaw: vi.fn(async () => 1), $executeRawUnsafe: vi.fn(async () => 0),
    $queryRaw: vi.fn(async () => [{ judgeId: node.judgeId }]),
    user: { findUnique: vi.fn(async () => actor) },
    judgeNode: {
      findUnique: vi.fn(async () => node),
      update: vi.fn(async ({ data }: { data: Partial<JudgeNode> }) => { node = { ...node, ...data }; return node }),
    },
    problemJudgeHome: { count: vi.fn(async () => homeCount), findUnique: vi.fn(async () => home) },
    problemTestSetReplica: {
      aggregate: vi.fn(async () => ({ _sum: { reservedBytes: reservations } })),
      count: vi.fn(async () => replicaCount), findUnique: vi.fn(async () => replica),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => { replica = { ...replica, ...data }; return replica }),
    },
    problemTestSetSlot: { findUnique: vi.fn(async () => ({ datasetManifestHash: currentManifest })) },
    problemTestSetWriter: { findUnique: vi.fn(async () => writer) },
    platformAuditLog: { create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
      if (failAudit) throw new Error('fixture audit failed')
      audit.push(data)
      return data
    }) },
  }
}
function command(action: JudgeNodeManagementCommand['action'] = 'ENABLE_NEW_HOMES'): JudgeNodeManagementCommand {
  return {
    judgeId: 'judge-a', actorUserId: '10388', reason: '管理员确认固定节点操作',
    confirmation: { confirmed: true, judgeId: 'judge-a', action }, action,
    ...(action === 'CONFIGURE_CAPACITY' ? { capacity: {
      expectedDataVolumeId: 'volume-a', expectedDataMount: '/data/judge-datasets',
      datasetBudgetBytes: String(70n * GIB), physicalReserveBytes: String(5n * GIB),
      runtimeScratchReserveBytes: String(2n * GIB), effectiveJudgeSlots: 2,
    } } : {}),
    ...(action === 'RETRY_HOME_SYNC' ? { problemId: 'problem-a', homeEpoch: '3', replicaId: 'replica-a' } : {}),
    ...(action === 'SET_CONTEST_ELIGIBILITY' ? { contestEligible: true } : {}),
  } as JudgeNodeManagementCommand
}
async function manage(input = command()) { return manageJudgeNode(input, now, database) }
beforeEach(() => {
  vi.unstubAllEnvs()
  actor = { role: 'platform_admin', status: 'active' }
  reservations = 5n * GIB
  homeCount = replicaCount = 1
  failAudit = false
  audit = []
  node = {
    judgeId: 'judge-a', enabled: true, allowStable: true, allowEvolving: true, contestEligible: false,
    draining: false, connected: true, connectionId: 'session-a', runtimeVersion: '1.2.0', protocolVersion: 3,
    capabilities: ['single_home_capacity_v1', 'dataset_replication_v1', 'task_progress_v1'], lastSeenAt: now,
    createdAt: now, updatedAt: now, acceptNewProblems: false,
    expectedDataVolumeId: 'volume-a', expectedDataMount: '/data/judge-datasets',
    datasetBudgetBytes: 70n * GIB, physicalReserveBytes: 5n * GIB, runtimeScratchReserveBytes: 2n * GIB,
    effectiveJudgeSlots: 2, budgetApprovedAt: now, budgetApprovedBy: 'admin',
    processBootId: 'boot-a', reportedConnectionId: 'session-a', reportedProcessBootId: 'boot-a',
    reportedDataVolumeId: 'volume-a', reportedDataMount: '/data/judge-datasets', capacityReportSeq: 1n,
    capacityReportedAt: now, reportedTotalBytes: 100n * GIB, reportedAvailableBytes: 80n * GIB,
    reportedDatasetUsedBytes: 10n * GIB, reportedAvailableInodes: 1000n, capacityWritable: true, capacityHealthy: true,
  }
  home = { problemId: 'problem-a', judgeId: 'judge-a', homeEpoch: 3n }
  currentManifest = 'a'.repeat(64)
  replica = { id: 'replica-a', problemId: 'problem-a', judgeId: 'judge-a', homeEpoch: 3n, slot: 'STABLE',
    manifestHash: currentManifest, writerId: null, status: 'FAILED', reservationToken: 'original-token',
    reservedBytes: 5n * GIB, reservationState: 'HELD', reservationConnectionId: 'session-a',
    reservationProcessBootId: 'boot-a', reservationDataVolumeId: 'volume-a', settledOperationId: null, settledDisposition: null }
  writer = null
  tx = transaction()
  // 模拟事务回滚验证写入/审计原子性；没有创建 Prisma 连接或使用数据库。
  database = { $transaction: async (run: (db: typeof tx) => Promise<unknown>) => {
    const originalNode = node, originalReplica = replica, originalAudit = [...audit]
    try { return await run(tx) }
    catch (error) { node = originalNode; replica = originalReplica; audit = originalAudit; throw error }
  } } as unknown as PrismaClient
})
afterEach(() => vi.unstubAllEnvs())

describe('固定审计 Judge 节点管理（纯单测/模拟事务，不连接PG）', () => {
  it.each(['platform_admin', 'super_admin'])('%s批准启用新Home，同事务记录actor和前后策略', async role => {
    actor!.role = role
    node.enabled = false
    const result = await manage()
    expect(result.policy).toMatchObject({ enabled: true, acceptNewProblems: true })
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ actorUserId: 10388, action: 'JUDGE_NODE_ENABLE_NEW_HOMES', targetId: 'judge-a',
      metadata: { confirmed: true, previous: { enabled: false, acceptNewProblems: false }, approved: { enabled: true, acceptNewProblems: true } } })
    expect(tx.$queryRaw.mock.calls[0][0].join('')).toContain('FOR UPDATE')
  })
  it('固定本地严格模式通过在线核验后可由治理命令启用新Home', async () => {
    vi.stubEnv('JUDGE_DATA_MODE', 'single_home_local')
    vi.stubEnv('JUDGE_FIXED_HOME_MODE', 'strict')
    node.capabilities = ['task_progress_v1']
    node.expectedDataVolumeId = null
    node.expectedDataMount = null
    node.datasetBudgetBytes = null
    node.physicalReserveBytes = null
    node.runtimeScratchReserveBytes = null
    node.effectiveJudgeSlots = null
    node.budgetApprovedAt = null
    node.budgetApprovedBy = null
    node.capacityReportedAt = null
    node.capacityWritable = false
    node.capacityHealthy = false
    const result = await manage()
    expect(result.policy).toMatchObject({ enabled: true, acceptNewProblems: true })
    expect(tx.judgeNode.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ enabled: true, acceptNewProblems: true, budgetApprovedBy: '10388' }) }))
    expect(audit[0]).toMatchObject({ action: 'JUDGE_NODE_ENABLE_NEW_HOMES', metadata: { confirmed: true } })
  })
  it.each(['user', 'teacher', 'school_admin'])('%s不能越过服务权限', async role => {
    actor!.role = role
    await expect(manage()).rejects.toThrow('JUDGE_NODE_MANAGEMENT_FORBIDDEN')
    expect(tx.judgeNode.update).not.toHaveBeenCalled()
    expect(audit).toEqual([])
  })
  it.each([null, { role: 'super_admin', status: 'banned' }])('不存在或非active actor拒绝', async value => {
    actor = value
    await expect(manage()).rejects.toThrow('JUDGE_NODE_MANAGEMENT_FORBIDDEN')
  })
  it('管理员核验节点后启用比赛能力，并记录旧值与新值', async () => {
    const result = await manage(command('SET_CONTEST_ELIGIBILITY'))
    expect(result.policy.contestEligible).toBe(true)
    expect(tx.judgeNode.update.mock.calls[0][0].data).toEqual({ contestEligible: true })
    expect(audit[0]).toMatchObject({ action: 'JUDGE_NODE_SET_CONTEST_ELIGIBILITY',
      metadata: { previous: { contestEligible: false }, approved: { contestEligible: true } } })
  })
  it('容量或会话失效时不得开启比赛；关闭比赛不依赖节点在线', async () => {
    node.capacityReportedAt = new Date(now.getTime() - 60_001)
    await expect(manage(command('SET_CONTEST_ELIGIBILITY'))).rejects.toThrow('JUDGE_NODE_CONTEST_NOT_AVAILABLE')
    expect(tx.judgeNode.update).not.toHaveBeenCalled()
    const disable = command('SET_CONTEST_ELIGIBILITY')
    if (disable.action !== 'SET_CONTEST_ELIGIBILITY') throw new Error('fixture')
    disable.contestEligible = false
    expect((await manage(disable)).policy.contestEligible).toBe(false)
  })
  it('比赛能力只能传布尔值，普通用户不能配置', async () => {
    const input = command('SET_CONTEST_ELIGIBILITY')
    Object.assign(input, { contestEligible: 'true' })
    await expect(manage(input)).rejects.toThrow('JUDGE_NODE_MANAGEMENT_INVALID')
    actor!.role = 'user'
    await expect(manage(command('SET_CONTEST_ELIGIBILITY'))).rejects.toThrow('JUDGE_NODE_MANAGEMENT_FORBIDDEN')
  })
  it.each([
    { confirmed: false }, { action: 'DRAIN' }, { judgeId: 'other-judge' },
  ])('缺少原动作/原节点的明确确认不进入事务：%j', async change => {
    const input = command()
    Object.assign(input.confirmation, change)
    await expect(manage(input)).rejects.toThrow('JUDGE_NODE_CONFIRMATION_REQUIRED')
    expect(tx.user.findUnique).not.toHaveBeenCalled()
  })
  it('必须有actor和原因，未知动作拒绝', async () => {
    for (const fields of [{ actorUserId: '' }, { reason: ' ' }, { action: 'MOVE_ALL_HOMES' }]) {
      await expect(manage(Object.assign(command(), fields))).rejects.toThrow('JUDGE_NODE_MANAGEMENT_INVALID')
    }
  })
  it('暂停新Home不关闭已有题执行，不触归属、placement或R', async () => {
    node.acceptNewProblems = true
    const result = await manage(command('PAUSE_NEW_HOMES'))
    expect(result.policy).toMatchObject({ enabled: true, draining: false, acceptNewProblems: false })
    expect(tx.judgeNode.update.mock.calls[0][0].data).toEqual({ acceptNewProblems: false })
    expect(tx.problemTestSetReplica.update).not.toHaveBeenCalled()
  })
  it('预算缩到U+R以下仅关新接纳；effective slots降低不取消在途任务', async () => {
    node.acceptNewProblems = true
    const input = command('CONFIGURE_CAPACITY')
    if (input.action !== 'CONFIGURE_CAPACITY') throw new Error('fixture')
    input.capacity.datasetBudgetBytes = String(14n * GIB)
    input.capacity.effectiveJudgeSlots = 1
    const before = { ...replica }
    const result = await manage(input)
    expect(result.admissionBlocked).toBe(true)
    expect(result.policy).toMatchObject({ datasetBudgetBytes: String(14n * GIB), effectiveJudgeSlots: 1, acceptNewProblems: false, enabled: true, draining: false })
    expect(replica).toEqual(before)
    expect(tx.problemTestSetReplica.update).not.toHaveBeenCalled()
    expect(() => JSON.stringify(audit)).not.toThrow()
  })
  it('未知或过期容量配置可保存但保持新接纳关闭；扩容不自动解除管理员暂停', async () => {
    node.capacityReportedAt = null
    node.acceptNewProblems = true
    const result = await manage(command('CONFIGURE_CAPACITY'))
    expect(result.admissionBlocked).toBe(true)
    expect(node.acceptNewProblems).toBe(false)
    node.capacityReportedAt = now
    expect((await manage(command('CONFIGURE_CAPACITY'))).policy.acceptNewProblems).toBe(false)
  })
  it.each([
    { budgetApprovedAt: null }, { capacityReportedAt: new Date(now.getTime() - 60_001) },
    { reportedDataVolumeId: 'other-volume' }, { reportedProcessBootId: 'old-boot' },
    { draining: true }, { effectiveJudgeSlots: null }, { capacityHealthy: false },
    { capabilities: ['single_home_capacity_v1', 'dataset_replication_v1'] },
  ])('启用必须有实际批准、健康身份、槽位和租约能力：%j', async change => {
    Object.assign(node, change)
    await expect(manage()).rejects.toThrow('JUDGE_NODE_CAPACITY_NOT_APPROVED_OR_AVAILABLE')
    expect(audit).toEqual([])
  })
  it.each([
    { datasetBudgetBytes: '9223372036854775808' }, { datasetBudgetBytes: '101000000000000000' },
    { runtimeScratchReserveBytes: '0' }, { datasetBudgetBytes: '0' }, { physicalReserveBytes: '-1' },
    { effectiveJudgeSlots: 0 }, { effectiveJudgeSlots: 4097 }, { expectedDataMount: '/data/../x' },
  ])('无效预算、挂载和slots拒绝：%j', async change => {
    const input = command('CONFIGURE_CAPACITY')
    if (input.action !== 'CONFIGURE_CAPACITY') throw new Error('fixture')
    Object.assign(input.capacity, change)
    await expect(manage(input)).rejects.toThrow()
    expect(audit).toEqual([])
  })
  it('已有Home或placement时禁止换卷/挂载，不提供迁移或删除', async () => {
    const input = command('CONFIGURE_CAPACITY')
    if (input.action !== 'CONFIGURE_CAPACITY') throw new Error('fixture')
    input.capacity.expectedDataMount = '/data/new'
    await expect(manage(input)).rejects.toThrow('HOME_VOLUME_CHANGE_REQUIRES_MAINTENANCE')
    expect(tx.judgeNode.update).not.toHaveBeenCalled()
  })
  it('drain只请求停新领取，不标记沙箱已结束、不关闭节点身份', async () => {
    const before = { ...node }
    const result = await manage(command('DRAIN'))
    expect(result).toMatchObject({ drainRequested: true, drained: false })
    expect(node).toMatchObject({ draining: true, acceptNewProblems: false, enabled: true,
      connectionId: before.connectionId, processBootId: before.processBootId })
    expect(audit[0]).toMatchObject({ metadata: { drainRequested: true, sandboxStopped: false } })
    expect(tx.problemTestSetReplica.update).not.toHaveBeenCalled()
  })
  it('drain后明确确认resume，只恢复执行不静默启用新Home，预算已收缩也不搬题', async () => {
    await manage(command('DRAIN'))
    node.datasetBudgetBytes = 14n * GIB
    const result = await manage(command('RESUME_EXECUTION'))
    expect(result.policy).toMatchObject({ draining: false, acceptNewProblems: false, enabled: true })
    expect(tx.judgeNode.update.mock.calls.at(-1)![0].data).toEqual({ draining: false })
    expect(audit.at(-1)).toMatchObject({ action: 'JUDGE_NODE_RESUME_EXECUTION' })
  })
  it('固定本地节点排空后可恢复已有题执行，但不会重新开放新Home', async () => {
    vi.stubEnv('JUDGE_DATA_MODE', 'single_home_local')
    vi.stubEnv('JUDGE_FIXED_HOME_MODE', 'strict')
    node.capabilities = ['task_progress_v1', 'single_home_inventory_v1']
    node.expectedDataVolumeId = null
    node.expectedDataMount = null
    node.datasetBudgetBytes = null
    node.runtimeScratchReserveBytes = null
    node.physicalReserveBytes = null
    node.effectiveJudgeSlots = null
    await manage(command('DRAIN'))
    const result = await manage(command('RESUME_EXECUTION'))
    expect(result.policy).toMatchObject({ draining: false, acceptNewProblems: false, enabled: true })
    expect(tx.judgeNode.update.mock.calls.at(-1)![0].data).toEqual({ draining: false })
  })
  it('固定本地节点心跳过期时不能恢复执行', async () => {
    vi.stubEnv('JUDGE_DATA_MODE', 'single_home_local')
    vi.stubEnv('JUDGE_FIXED_HOME_MODE', 'strict')
    node.capabilities = ['task_progress_v1']
    node.draining = true
    node.lastSeenAt = new Date(now.getTime() - 60_001)
    await expect(manage(command('RESUME_EXECUTION'))).rejects.toThrow('JUDGE_NODE_EXECUTION_NOT_APPROVED_OR_AVAILABLE')
    expect(node.draining).toBe(true)
  })
  it.each([
    { reportedConnectionId: 'old-session' }, { reportedDataVolumeId: 'wrong-volume' },
    { budgetApprovedAt: null }, { capacityReportedAt: new Date(now.getTime() - 60_001) },
    { enabled: false },
  ])('resume不能绕过批准和fresh身份：%j', async change => {
    node.draining = true
    Object.assign(node, change)
    await expect(manage(command('RESUME_EXECUTION'))).rejects.toThrow('JUDGE_NODE_EXECUTION_NOT_APPROVED_OR_AVAILABLE')
    expect(node.draining).toBe(true)
    expect(audit).toEqual([])
  })
  it('原Home同步重试保留原token/全R与writer，只清READY并排队，operationId固定', async () => {
    const before = { ...replica }
    const result = await manage(command('RETRY_HOME_SYNC'))
    expect(result.retry).toMatchObject({ operationId: 'sync:original-token', homeEpoch: '3', status: 'PLANNED' })
    expect(replica).toMatchObject({ ...before, status: 'PLANNED', errorCode: null, readyConnectionId: null })
    expect(tx.problemTestSetReplica.update.mock.calls[0][0].data).not.toHaveProperty('reservationToken')
    expect(tx.problemTestSetReplica.update.mock.calls[0][0].data).not.toHaveProperty('reservedBytes')
    expect(audit[0]).toMatchObject({ action: 'JUDGE_NODE_RETRY_HOME_SYNC', metadata: { retry: { reservedBytes: String(5n * GIB) } } })
  })
  it('REPLICATING原Writer不是current也可重试，旧/后继Writer不能借用', async () => {
    currentManifest = 'b'.repeat(64)
    replica.writerId = 'writer-a'
    writer = { problemId: 'problem-a', slot: 'STABLE', status: 'REPLICATING', datasetManifest: { manifestHash: 'a'.repeat(64) } }
    expect((await manage(command('RETRY_HOME_SYNC'))).retry).not.toBeNull()
    writer.status = 'SUCCEEDED'
    await expect(manage(command('RETRY_HOME_SYNC'))).rejects.toThrow('JUDGE_HOME_SYNC_TARGET_NOT_ACTIVE')
  })
  it.each([
    { label: '旧epoch', change: { homeEpoch: 2n } },
    { label: '错节点', change: { judgeId: 'other-judge' } },
    { label: '错题目', change: { problemId: 'other-problem' } },
  ])('错Home placement不能重试：$label', async ({ change }) => {
    Object.assign(replica, change)
    await expect(manage(command('RETRY_HOME_SYNC'))).rejects.toThrow('JUDGE_HOME_RETRY_STALE')
  })
  it.each([
    { status: 'STALE' }, { status: 'CANCELLED' }, { reservationState: 'RELEASED' }, { reservationToken: null },
  ])('终态/缺授权预留明确要求重新规划，不复活旧writer：%j', async change => {
    Object.assign(replica, change)
    await expect(manage(command('RETRY_HOME_SYNC'))).rejects.toThrow('JUDGE_HOME_SYNC_REPLAN_REQUIRED')
    expect(tx.problemTestSetReplica.update).not.toHaveBeenCalled()
  })
  it('旧会话R重绑定必须走容量报告，管理动作不能替换session', async () => {
    replica.reservationConnectionId = 'old-session'
    await expect(manage(command('RETRY_HOME_SYNC'))).rejects.toThrow('CAPACITY_RESERVATION_SESSION_STALE')
  })
  it('未知历史清单不能因重试变成调度根', async () => {
    currentManifest = null
    await expect(manage(command('RETRY_HOME_SYNC'))).rejects.toThrow('JUDGE_HOME_SYNC_TARGET_NOT_ACTIVE')
  })
  it('审计写入失败回滚配置；不能成功返回未审计的预算或drain', async () => {
    failAudit = true
    const before = { ...node }
    await expect(manage(command('DRAIN'))).rejects.toThrow('fixture audit failed')
    expect(node).toEqual(before)
    expect(audit).toEqual([])
  })
  it('同步重试审计失败回滚状态，不留下无审计的READY撤销', async () => {
    failAudit = true
    const before = { ...replica }
    await expect(manage(command('RETRY_HOME_SYNC'))).rejects.toThrow('fixture audit failed')
    expect(replica).toEqual(before)
  })
})
