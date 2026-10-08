import { describe, expect, it } from 'vitest'
import { parseDatasetReferenceInventory, parseDatasetReferenceSnapshot, DATASET_REFERENCES_CAPABILITY } from './index'

const hash = 'a'.repeat(64), leaseId = '11111111-1111-1111-1111-111111111111'
const snapshot = () => ({ complete: true, sessionId: 'session-a', processBootId: 'boot-a', dataVolumeId: 'volume-a',
  sequence: 1, expiresAt: Date.now() + 45_000, protectedManifestHashes: [hash], unreferencedManifestHashes: [],
  protectedObjects: [{ problemId: 'p', sha256: hash }], releasedTaskLeaseIds: [] })
describe('数据引用授权契约', () => {
  it('能力独立协商，库存白名单不透传 PID 或路径', () => {
    expect(DATASET_REFERENCES_CAPABILITY).toBe('dataset_references_v1')
    const parsed = parseDatasetReferenceInventory({ connectionId: 's', processBootId: 'b', dataVolumeId: 'v',
      taskPins: [{ leaseId, problemId: 'p', slot: 'STABLE', manifestHash: hash, ownerStopped: false, pid: 1, path: '/secret' }] })
    expect(parsed.taskPins[0]).toEqual({ leaseId, problemId: 'p', slot: 'STABLE', manifestHash: hash, ownerStopped: false })
  })
  it('完整和撤销快照都可解析，由执行端决定是否允许 GC', () => {
    expect(parseDatasetReferenceSnapshot(snapshot()).complete).toBe(true)
    expect(parseDatasetReferenceSnapshot({ ...snapshot(), complete: false }).complete).toBe(false)
  })
  it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])('拒绝非法序号 %s', sequence => {
    expect(() => parseDatasetReferenceSnapshot({ ...snapshot(), sequence })).toThrow('DATA_GC_UNCERTAIN')
  })
  it.each([0, -1, 60_001])('拒绝过期或过长授权 %s', offset => {
    const now = Date.now()
    expect(() => parseDatasetReferenceSnapshot({ ...snapshot(), expiresAt: now + offset }, now)).toThrow('DATA_GC_UNCERTAIN')
  })
  it('同一清单不能同时受保护和允许删除', () => {
    expect(() => parseDatasetReferenceSnapshot({ ...snapshot(), unreferencedManifestHashes: [hash] })).toThrow('DATA_GC_UNCERTAIN')
  })
  it.each([
    { protectedManifestHashes: ['A'.repeat(64)] }, { releasedTaskLeaseIds: ['../task'] },
    { protectedObjects: [{ problemId: '../p', sha256: hash }] }, { protectedObjects: [{ problemId: 'p', sha256: 'bad' }] },
    { protectedManifestHashes: [hash, hash] }, { sessionId: '' }, { complete: 1 },
  ])('拒绝异常引用 %j', changes => {
    expect(() => parseDatasetReferenceSnapshot({ ...snapshot(), ...changes })).toThrow('DATA_GC_UNCERTAIN')
  })
  it('不接受重复 pin 和推测性 ownerStopped 值', () => {
    const pin = { leaseId, problemId: 'p', slot: 'EVOLVING', manifestHash: hash, ownerStopped: true }
    const inventory = { connectionId: 's', processBootId: 'b', dataVolumeId: 'v', taskPins: [pin] }
    expect(() => parseDatasetReferenceInventory({ ...inventory, taskPins: [pin, pin] })).toThrow('DATA_GC_UNCERTAIN')
    expect(() => parseDatasetReferenceInventory({ ...inventory, taskPins: [{ ...pin, ownerStopped: 'true' }] })).toThrow('DATA_GC_UNCERTAIN')
  })
})
