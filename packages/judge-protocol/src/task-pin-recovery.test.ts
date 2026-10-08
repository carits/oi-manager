import { describe, expect, it } from 'vitest'
import { parseDatasetReferenceInventory, parseDatasetReferenceSnapshot } from './index'
const hash = 'a'.repeat(64)
const home = { homeJudgeId: 'judge-a', homeEpoch: '1', connectionId: 'old-session', processBootId: 'old-boot', dataVolumeId: 'volume-a' }
const binding = { taskType: 'submission', taskId: '42', judgeAttemptId: 'attempt', fencingToken: 'fence', home }
const pin = { leaseId: '11111111-1111-1111-1111-111111111111', problemId: 'p', slot: 'STABLE', manifestHash: hash,
  ownerStopped: true, binding, sandboxGenerationId: 'b'.repeat(64), pinDigest: 'c'.repeat(64) }
const currentHome = { ...home, connectionId: 'new-session', processBootId: 'new-boot' }
const snapshot = () => ({ complete: true, sessionId: currentHome.connectionId, processBootId: currentHome.processBootId,
  dataVolumeId: currentHome.dataVolumeId, sequence: 1, expiresAt: Date.now() + 45_000,
  protectedManifestHashes: [hash], unreferencedManifestHashes: [], protectedObjects: [], releasedTaskLeaseIds: [],
  releasedTaskPins: [{ ...pin, currentHome }] })
describe('原任务精确 pin 授权契约', () => {
  it('保留原领取绑定和停止证据，不透传 PID/路径或额外字段', () => {
    const parsed = parseDatasetReferenceInventory({ connectionId: 'new-session', processBootId: 'new-boot',
      dataVolumeId: 'volume-a', taskPins: [{ ...pin, pid: 1, path: '/secret', binding: { ...binding, source: 'secret' } }] })
    expect(parsed.taskPins[0]).toEqual(pin)
  })
  it('解除原任务 pin 不授予当前清单删除权限', () => {
    const parsed = parseDatasetReferenceSnapshot(snapshot())
    expect(parsed.protectedManifestHashes).toEqual([hash])
    expect(parsed.unreferencedManifestHashes).toEqual([])
    expect(parsed.releasedTaskPins?.[0].binding.home).toEqual(home)
    expect(parsed.releasedTaskPins?.[0].currentHome).toEqual(currentHome)
  })
  it.each(['binding', 'sandboxGenerationId', 'pinDigest'])('缺少 %s 时拒绝半份证据', key => {
    const incomplete = { ...pin } as Record<string, unknown>
    delete incomplete[key]
    expect(() => parseDatasetReferenceInventory({ connectionId: 's', processBootId: 'b', dataVolumeId: 'v', taskPins: [incomplete] })).toThrow()
  })
  it.each([
    { taskType: 'other' }, { taskId: '' }, { fencingToken: '' }, { judgeAttemptId: undefined },
    { home: { ...home, homeEpoch: '0' } }, { home: { ...home, homeEpoch: '9223372036854775808' } },
  ])('拒绝无原领取身份 %j', changes => {
    expect(() => parseDatasetReferenceInventory({ connectionId: 's', processBootId: 'b', dataVolumeId: 'v',
      taskPins: [{ ...pin, binding: { ...binding, ...changes } }] })).toThrow()
  })
  it.each(['connectionId', 'processBootId', 'dataVolumeId'])('授权不能跨当前 %s', key => {
    expect(() => parseDatasetReferenceSnapshot({ ...snapshot(), releasedTaskPins: [{ ...pin, currentHome: { ...currentHome, [key]: 'other' } }] })).toThrow()
  })
  it.each(['homeJudgeId', 'homeEpoch', 'dataVolumeId'])('不允许原 %s 被新 Home 替换', key => {
    expect(() => parseDatasetReferenceSnapshot({ ...snapshot(), releasedTaskPins: [{
      ...pin, binding: { ...binding, home: { ...home, [key]: key === 'homeEpoch' ? '2' : 'other' } }, currentHome,
    }] })).toThrow()
  })
  it('拒绝重复原 pin 授权及非法摘要', () => {
    expect(() => parseDatasetReferenceSnapshot({ ...snapshot(), releasedTaskPins: [snapshot().releasedTaskPins[0], snapshot().releasedTaskPins[0]] })).toThrow()
    expect(() => parseDatasetReferenceSnapshot({ ...snapshot(), releasedTaskPins: [{ ...pin, pinDigest: 'bad', currentHome }] })).toThrow()
  })
})
