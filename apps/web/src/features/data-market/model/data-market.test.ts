import { describe, expect, it } from 'vitest'
import { buildDataPurchasePayload, canManageDataMarketplace, dataAccessPolicyDescription, dataPurchaseAttempt } from './data-market'

describe('data marketplace web policy', () => {
  it('builds scope-only purchase payloads without accepting a client price', () => {
    expect(buildDataPurchasePayload('PERSONAL', '', '')).toEqual({ license: 'PERSONAL' })
    expect(buildDataPurchasePayload('ORGANIZATION', 'org-1', '')).toEqual({ license: 'ORGANIZATION', organizationId: 'org-1' })
    expect(buildDataPurchasePayload('CONTEST', '', '42')).toEqual({ license: 'CONTEST', contestId: 42 })
    expect(buildDataPurchasePayload('PERSONAL', '', '')).not.toHaveProperty('amountCarits')
  })

  it('uses global capability plus organization manager role', () => {
    expect(canManageDataMarketplace('platform_admin')).toBe(true)
    expect(canManageDataMarketplace('student', 'teacher')).toBe(true)
    expect(canManageDataMarketplace('student', 'student')).toBe(false)
  })
  it('区分新访问方式和保留的历史承诺，不伪装历史权益已完成转换', () => {
    expect(dataAccessPolicyDescription('CURRENT_SLOT')).toContain('当前数据访问权')
    for (const policy of ['SNAPSHOT', 'UPDATE_90D', 'LIFETIME_UPDATES']) {
      expect(dataAccessPolicyDescription(policy)).toContain('旧版购买承诺')
      expect(dataAccessPolicyDescription(policy)).toContain('不自动改为')
    }
    expect(dataAccessPolicyDescription('UNKNOWN')).toContain('待确认')
  })
  it('未知购买结果复用原键，切换范围后返回不丢失原请求，不跨账号共用', () => {
    const pending = new Map<string, string>()
    let count = 0
    const nextId = () => `request-${++count}`
    const personal = buildDataPurchasePayload('PERSONAL', '', '')
    const first = dataPurchaseAttempt(pending, 1, '10', personal, nextId)
    expect(dataPurchaseAttempt(pending, 1, '10', personal, nextId)).toEqual(first)
    expect(dataPurchaseAttempt(pending, 1, '10', buildDataPurchasePayload('ORGANIZATION', '42', ''), nextId)).not.toEqual(first)
    expect(dataPurchaseAttempt(pending, 1, '10', personal, nextId)).toEqual(first)
    expect(dataPurchaseAttempt(pending, 2, '10', personal, nextId)).not.toEqual(first)
    pending.delete(first.fingerprint)
    expect(dataPurchaseAttempt(pending, 1, '10', personal, nextId)).not.toEqual(first)
    expect(count).toBe(4)
  })
})
