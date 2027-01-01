import { describe, it, expect, vi } from 'vitest'
import type { Prisma } from '@prisma/client'
import { judgeRegistry, claimSnapshot } from '../src/modules/judge/domain/judge-host.policy'
import { authenticateJudgeNode } from '../src/modules/judge/domain/judge-node-auth.policy'
import { attemptTrace, traceFilter, caseVerdicts } from '../src/modules/judge/application/judge-trace.policy'
import { lockClaimSession, ownsClaim } from '../src/modules/judge/application/judge-session.service'

const hosts = { a: { hostId: 'a-01', label: '东区', publicIp: '192.0.2.10' }, b: { hostId: 'b-02', label: '西区' } }
const tokens = { a: 'a'.repeat(40), b: 'b'.repeat(40) }
const registry = (data: object) => judgeRegistry({ NODE_ENV: 'production',
  JUDGE_HOSTS_JSON: JSON.stringify(data), JUDGE_NODE_TOKENS_JSON: JSON.stringify(tokens) })!
const session = { judgeId: 'a', hostId: 'a-01', connectionId: 'conn', processBootId: 'boot', languages: [] }

describe('评测机凭据和会话归属', () => {
  it('节点离线时也拒绝其他节点凭据，不能使用共用凭据兜底', () => {
    const r = registry(hosts)
    expect(authenticateJudgeNode(r.credentials, { judgeId: 'a', token: tokens.b })).toBeNull()
    expect(authenticateJudgeNode(r.credentials, { judgeId: 'a', token: tokens.a })).toBe('a')
    expect(() => judgeRegistry({ NODE_ENV: 'production', JUDGE_TOKEN: tokens.a })).toThrow()
  })
  it('登记信息必须完整、唯一，不接受主机名冒充地址', () => {
    expect(() => registry({ a: hosts.a })).toThrow()
    expect(() => registry({ ...hosts, b: hosts.a })).toThrow()
    expect(() => registry({ ...hosts, a: { ...hosts.a, publicIp: 'alias' } })).toThrow()
    expect(registry(hosts).hosts.get('b')?.hostPublicIp).toBeNull()
  })
  it('旧连接无法领取任务或确认新连接的任务', async () => {
    const query = vi.fn().mockResolvedValue([])
    const tx = { $queryRaw: query } as unknown as Prisma.TransactionClient
    expect(await lockClaimSession(tx, 'b', session)).toBeNull()
    expect(await ownsClaim(tx, { claimConnectionId: 'new' }, session)).toBe(false)
    expect(query).not.toHaveBeenCalled()
    expect(await lockClaimSession(tx, 'a', session)).toBeNull()
    expect(await ownsClaim(tx, { claimConnectionId: 'conn' }, session)).toBe(false)
    query.mockResolvedValue([{ ...session, ...registry(hosts).hosts.get('a') }])
    expect((await lockClaimSession(tx, 'a', session))?.claimPublicIp).toBe('192.0.2.10')
    expect(await ownsClaim(tx, { claimConnectionId: 'conn' }, session)).toBe(true)
  })
  it('更换地址后两次领取各自保留登记信息，查询条件同属一次尝试', () => {
    const node = { ...session, ...registry(hosts).hosts.get('a')! }
    const old = claimSnapshot(node)
    node.hostPublicIp = '192.0.2.11'
    expect(old.claimPublicIp).toBe('192.0.2.10')
    expect(claimSnapshot(node).claimPublicIp).toBe('192.0.2.11')
    expect(traceFilter('a', '192.0.2.10')).toEqual({ judgeId: 'a',
      OR: [{ claimPublicIp: old.claimPublicIp }, { claimPrivateIp: old.claimPublicIp }] })
    expect(Object.keys(old).some(k => /token|secret|credential/i.test(k))).toBe(false)
  })
})

describe('执行证据', () => {
  it('领取时的内部运行态不等于执行证据，回传晚于进度', () => {
    const a = { ...claimSnapshot({ ...session, ...registry(hosts).hosts.get('a')! }),
      state: 'RUNNING' as const, claimedAt: new Date(), finalizedAt: null, createdAt: new Date(),
      id: 8, attemptNumber: 1, judgeId: 'a', result: null, score: null, progressReceivedAt: null, resultReceivedAt: null }
    expect(attemptTrace(a).phase).toBe('已领取')
    expect(attemptTrace({ ...a, progressReceivedAt: new Date() }).phase).toBe('已收到进度')
    expect(attemptTrace({ ...a, resultReceivedAt: new Date() }).phase).toBe('已回传结果')
    expect(attemptTrace({ ...a, claimConnectionId: null, claimHostId: null }).phase).toBe('历史证据未记录')
    expect(attemptTrace({ ...a, claimedAt: null, state: 'QUEUED' }).phase).toBe('待分配')
  })
  it('按用例白名单返回结果，旧记录损坏时不推测结论', () => {
    expect(caseVerdicts(JSON.stringify([{ caseId: 1, result: 'accepted', output: 'private' }, { result: 'unknown' }])))
      .toEqual([{ caseId: 1, result: 'accepted' }])
    expect(caseVerdicts('[')).toEqual([])
    expect(caseVerdicts(null)).toEqual([])
  })
})
