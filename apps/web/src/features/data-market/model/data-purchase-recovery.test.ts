import { describe, expect, it } from 'vitest'
import { buildDataPurchasePayload } from './data-market'
import { completeDataPurchaseAttempt, prepareDataPurchaseAttempt, readDataPurchaseAttempts } from './data-purchase-recovery'

function memoryStorage() {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) },
  }
}
const keyA = '00000000-0000-4000-8000-000000000001'
const keyB = '00000000-0000-4000-8000-000000000002'

describe('购买请求跨刷新恢复', () => {
  it('未知结果刷新后复用原请求，成功后才移除，账号与范围分别隔离', () => {
    const storage = memoryStorage()
    const payload = buildDataPurchasePayload('PERSONAL', '', '')
    const first = prepareDataPurchaseAttempt(storage, 1, '10', payload, () => keyA)
    expect(readDataPurchaseAttempts(storage, 1).size).toBe(1)
    // 模拟重建页面：不保留任何内存 Map。
    expect(prepareDataPurchaseAttempt(storage, 1, '10', payload, () => keyB)).toEqual(first)
    expect(readDataPurchaseAttempts(storage, 2).size).toBe(0)
    expect(prepareDataPurchaseAttempt(storage, 2, '10', payload, () => keyB).idempotencyKey).toBe(keyB)
    prepareDataPurchaseAttempt(storage, 1, '10', buildDataPurchasePayload('ORGANIZATION', '42', ''), () => keyB)
    completeDataPurchaseAttempt(storage, 1, first)
    expect(readDataPurchaseAttempts(storage, 1).size).toBe(1)
    expect(readDataPurchaseAttempts(storage, 2).size).toBe(1)
    expect(prepareDataPurchaseAttempt(storage, 1, '10', payload, () => keyB).idempotencyKey).toBe(keyB)
  })

  it('无法持久保存或回读时拒绝准备，损坏记录不被静默清空', () => {
    const payload = buildDataPurchasePayload('PERSONAL', '', '')
    const unavailable = { ...memoryStorage(), setItem: () => { throw new Error('quota') } }
    expect(() => prepareDataPurchaseAttempt(unavailable, 1, '10', payload, () => keyA)).toThrow()
    const ignored = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
    expect(() => prepareDataPurchaseAttempt(ignored, 1, '10', payload, () => keyA)).toThrow()
    const storage = memoryStorage()
    storage.setItem('oi:data-purchases:v1:1', 'broken')
    expect(() => readDataPurchaseAttempts(storage, 1)).toThrow()
    expect(storage.getItem('oi:data-purchases:v1:1')).toBe('broken')
    expect(() => prepareDataPurchaseAttempt(storage, 1, '10', payload, () => keyA)).toThrow()
  })

  it('拒绝跨账号伪造、非法范围、未知属性及无效请求编号', () => {
    const storage = memoryStorage()
    for (const row of [
      [JSON.stringify([2, '10', { license: 'PERSONAL' }]), keyA],
      [JSON.stringify([1, '10', { license: 'CONTEST', contestId: -1 }]), keyA],
      [JSON.stringify([1, '10', { license: 'PERSONAL', amountCarits: 1 }]), keyA],
      [JSON.stringify([1, '10', { license: 'PERSONAL' }]), 'bad-key'],
    ]) {
      storage.setItem('oi:data-purchases:v1:1', JSON.stringify([row]))
      expect(() => readDataPurchaseAttempts(storage, 1)).toThrow()
    }
  })

  it('不会因容量限制丢弃未知结果，同一请求仍可恢复', () => {
    const storage = memoryStorage()
    const payload = buildDataPurchasePayload('PERSONAL', '', '')
    for (let id = 1; id <= 100; id++) prepareDataPurchaseAttempt(storage, 1, String(id), payload, () => keyA)
    expect(() => prepareDataPurchaseAttempt(storage, 1, '101', payload, () => keyB)).toThrow()
    expect(prepareDataPurchaseAttempt(storage, 1, '1', payload, () => keyB).idempotencyKey).toBe(keyA)
    expect(readDataPurchaseAttempts(storage, 1).size).toBe(100)
  })
})
