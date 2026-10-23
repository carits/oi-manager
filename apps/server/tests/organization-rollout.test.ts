import { afterEach, describe, expect, it, vi } from 'vitest'
import { isOrganizationV3Enabled } from '../src/modules/organization/application/organization-rollout'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('组织 V3 灰度策略', () => {
  it('生产环境默认关闭通用组织，但学校行为不受影响', () => {
    vi.stubEnv('NODE_ENV', 'production')
    delete process.env.ORGANIZATION_V3_ROLLOUT
    expect(isOrganizationV3Enabled('school', 42)).toBe(true)
    expect(isOrganizationV3Enabled('training_institution', 44)).toBe(false)
    expect(isOrganizationV3Enabled('coach_studio', 45)).toBe(false)
  })

  it('支持按组织类型或组织编号开启', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('ORGANIZATION_V3_ROLLOUT', 'type:training_institution,organization:45')
    expect(isOrganizationV3Enabled('training_institution', 44)).toBe(true)
    expect(isOrganizationV3Enabled('coach_studio', 45)).toBe(true)
    expect(isOrganizationV3Enabled('coach_studio', 46)).toBe(false)
  })

  it('未知组织类型和无效配置失败关闭', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('ORGANIZATION_V3_ROLLOUT', 'type:unknown,organization:not-a-number')
    expect(isOrganizationV3Enabled('unknown', 1)).toBe(false)
    expect(isOrganizationV3Enabled('training_institution', 1)).toBe(false)
    vi.stubEnv('ORGANIZATION_V3_ROLLOUT', 'all,off')
    expect(isOrganizationV3Enabled('training_institution', 1)).toBe(false)
    vi.stubEnv('ORGANIZATION_V3_ROLLOUT', 'type:training_institution,type:unknown')
    expect(isOrganizationV3Enabled('training_institution', 1)).toBe(false)
  })

  it('测试环境默认全开，便于隔离回归', () => {
    vi.stubEnv('NODE_ENV', 'test')
    delete process.env.ORGANIZATION_V3_ROLLOUT
    expect(isOrganizationV3Enabled('training_institution', 44)).toBe(true)
    expect(isOrganizationV3Enabled('coach_studio', 45)).toBe(true)
  })
})
