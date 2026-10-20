import { beforeEach, describe, expect, it, vi } from 'vitest'
import { OrganizationContracts } from '@oi-manager/contracts'
import { getOrganizationBranding, updateOrganizationBranding } from './organizationBrandingApi'

const clients = vi.hoisted(() => ({
  organization: { queryContract: vi.fn(), mutateContract: vi.fn() },
  platform: { queryContract: vi.fn(), mutateContract: vi.fn() },
  organizationClient: vi.fn(),
}))
vi.mock('@/lib/apiClient', () => ({
  accountClient: { postFile: vi.fn() },
  platformClient: clients.platform,
  organizationClient: clients.organizationClient,
}))

describe('学校品牌的显式身份上下文', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    clients.organizationClient.mockReturnValue(clients.organization)
  })
  it.each(['organization', 'platform'] as const)('%s 读取使用对应客户端且保留原契约', async scope => {
    const value = { slug: 'school-example' }
    clients[scope].queryContract.mockResolvedValue(value)
    expect(await getOrganizationBranding(42, scope)).toBe(value)
    expect(clients[scope].queryContract).toHaveBeenCalledWith(OrganizationContracts.brandingGet, '/api/organizations/42/branding')
    if (scope === 'platform') expect(clients.organizationClient).not.toHaveBeenCalled()
    else expect(clients.organizationClient).toHaveBeenCalledWith('42')
  })
  for (const scope of ['organization', 'platform'] as const) {
    it.each([{ avatarFileId: 7, expectedVersion: 3 }, { slug: 'school-example', expectedVersion: 3 }])('%s 更新不丢失版本及部分修改字段：' + scope, async body => {
      const result = { ok: true, data: {} }
      clients[scope].mutateContract.mockResolvedValue(result)
      expect(await updateOrganizationBranding(42, body, scope)).toBe(result)
      expect(clients[scope].mutateContract).toHaveBeenCalledWith(OrganizationContracts.brandingUpdate, '/api/organizations/42/branding', body)
      if (scope === 'platform') expect(clients.organizationClient).not.toHaveBeenCalled()
    })
  }
  it('未指定时仍使用校园上下文，不改变原校园调用方', async () => {
    await getOrganizationBranding(42)
    await updateOrganizationBranding(42, { logoFileId: 8, expectedVersion: 2 })
    expect(clients.organizationClient).toHaveBeenCalledTimes(2)
    expect(clients.organizationClient).toHaveBeenCalledWith('42')
    expect(clients.platform.queryContract).not.toHaveBeenCalled()
    expect(clients.platform.mutateContract).not.toHaveBeenCalled()
  })
})
