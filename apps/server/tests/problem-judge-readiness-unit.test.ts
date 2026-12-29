import crypto from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  slot: {} as Record<string, any>, fence: 1, gateClosed: false, spec: {} as Record<string, any>,
  findUnique: vi.fn(), findProblem: vi.fn(), findHome: vi.fn(), validateSpec: vi.fn(), realpath: vi.fn(), lstat: vi.fn(), stat: vi.fn(), access: vi.fn(),
}))
vi.mock('../src/prisma', () => ({ prisma: { problem: { findUnique: mocks.findProblem }, problemTestSetSlot: { findUnique: mocks.findUnique }, problemJudgeHome: { findUnique: mocks.findHome } } }))
vi.mock('../src/modules/problem/problem.testset-slot.service', () => ({
  loadTestSetSlotSpec: async () => mocks.spec,
  testSetSlotAbsolutePath: () => '/tmp/readiness',
  validateSpec: mocks.validateSpec,
}))
vi.mock('fs', () => ({
  default: {
    constants: { R_OK: 4 }, promises: { realpath: mocks.realpath, lstat: mocks.lstat, stat: mocks.stat, access: mocks.access },
    createReadStream: async function* () { yield Buffer.from('x') },
  },
}))
import { getLocalJudgeReadiness } from '../src/modules/problem/problem.judge-readiness.service'

const testcase = () => ({
  inputName: '1.in', outputName: '1.out',
  InputObject: { sha256: crypto.createHash('sha256').update('x').digest('hex') },
  OutputObject: { sha256: crypto.createHash('sha256').update('x').digest('hex') },
})

describe('实际本地评测就绪检查（无数据库）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.findProblem.mockResolvedValue({ judgeConfig: null })
    mocks.fence = 1; mocks.gateClosed = false
    mocks.slot = { mode: 'acm', judgeConfig: 'mode: acm', fencingToken: 1, Cases: [testcase()], Groups: [] }
    mocks.spec = { mode: 'acm', cases: [{}] }
    mocks.validateSpec.mockImplementation(() => {})
    mocks.realpath.mockImplementation(async (value: string) => value)
    mocks.lstat.mockResolvedValue({ isSymbolicLink: () => false, isFile: () => true })
    mocks.stat.mockResolvedValue({ isFile: () => true })
    mocks.access.mockResolvedValue(undefined)
    mocks.findUnique.mockImplementation(async (query: any) => query.include ? mocks.slot : { fencingToken: mocks.fence, writerGateClosed: mocks.gateClosed })
  })
  it('有配置、实际测试文件和稳定编辑基准才可提交', async () => {
    expect(await getLocalJudgeReadiness(42, 1)).toMatchObject({ ready: true, pending: false })
  })
  it('OI 从实际分组测试点读取，不能把平铺列表为空判为无数据', async () => {
    mocks.slot = { ...mocks.slot, mode: 'oi', judgeConfig: 'mode: oi', Cases: [], Groups: [{ Cases: [testcase()] }] }
    mocks.spec = { mode: 'oi', subtasks: [{ score: 100 }] }
    expect(await getLocalJudgeReadiness(42, 1)).toMatchObject({ ready: true })
  })
  it('没有正式配置不自动创建或回退', async () => {
    mocks.slot = null as any
    expect(await getLocalJudgeReadiness(42)).toMatchObject({ ready: false, checks: [{ code: 'CONFIG_REQUIRED', passed: false }] })
  })
  it('有配置但尚未应用时提示检查配置', async () => {
    mocks.slot = null as any
    mocks.findProblem.mockResolvedValue({ judgeConfig: 'mode: acm' })
    expect(await getLocalJudgeReadiness(42)).toMatchObject({ ready: false, checks: [{ code: 'CONFIG_NOT_APPLIED' }] })
  })
  it('损坏文件、写入等待与陈旧基准分别阻止提交', async () => {
    mocks.slot.Cases[0].InputObject.sha256 = 'invalid'
    expect((await getLocalJudgeReadiness(42, 1)).ready).toBe(false)
    mocks.slot.Cases = [testcase()]; mocks.gateClosed = true
    expect(await getLocalJudgeReadiness(42, 1)).toMatchObject({ ready: false, pending: true })
    mocks.gateClosed = false
    expect((await getLocalJudgeReadiness(42, 0)).ready).toBe(false)
  })
  it('评分结构非法或题型程序缺失不能仅凭配置存在就放行', async () => {
    mocks.validateSpec.mockImplementation(() => { throw new Error('invalid') })
    expect((await getLocalJudgeReadiness(42)).ready).toBe(false)
    mocks.validateSpec.mockImplementation(() => {})
    mocks.slot.judgeConfig = 'mode: acm\ntype: interactive'
    expect((await getLocalJudgeReadiness(42)).ready).toBe(false)
  })
  it('拒绝指向测试目录外部的符号链接', async () => {
    mocks.realpath.mockImplementation(async (value: string) => value.endsWith('1.in') ? '/etc/passwd' : value)
    expect((await getLocalJudgeReadiness(42)).ready).toBe(false)
  })

  it('固定本地库存必须匹配当前认证会话和该节点的标识', async () => {
    vi.stubEnv('JUDGE_DATA_MODE', 'single_home_local')
    vi.stubEnv('TESTDATA_INVENTORY_READY_GATE', 'enforce')
    try {
      const fileSha = testcase().InputObject.sha256
      const node = { judgeId: 'judge-a', enabled: true, connected: true, draining: false, capabilities: ['single_home_inventory_v1'],
        connectionId: 'connection-a', processBootId: 'boot-a', expectedDataVolumeId: null, reportedDataVolumeId: null }
      mocks.findHome.mockResolvedValue({
        dataState: 'READY', dataManifestHash: 'digest', currentInventorySnapshotId: 'snapshot-a', verifiedObjectCount: 1,
        verifiedConnectionId: 'connection-a', verifiedProcessBootId: 'boot-a', verifiedDataVolumeId: 'legacy-local:judge-a', JudgeNode: node,
        CurrentInventory: { id: 'snapshot-a', status: 'VERIFIED', complete: true, inventoryManifestHash: 'digest',
          connectionId: 'connection-a', processBootId: 'boot-a', dataVolumeId: 'legacy-local:judge-a',
          Entries: ['1.in', '1.out'].map(filename => ({ filename, sha256: fileSha })) },
      })
      expect((await getLocalJudgeReadiness(42)).checks).toContainEqual(expect.objectContaining({ code: 'TESTDATA_HOME_READY', passed: true }))
      node.connectionId = 'connection-b'
      expect((await getLocalJudgeReadiness(42)).checks).toContainEqual(expect.objectContaining({ code: 'TESTDATA_HOME_READY', passed: false }))
    } finally { vi.unstubAllEnvs() }
  })
})
