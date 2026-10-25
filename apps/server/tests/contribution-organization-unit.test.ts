import { beforeEach, describe, expect, it, vi } from 'vitest'
const member = vi.hoisted(() => vi.fn())
vi.mock('../src/prisma', () => ({ prisma: { organizationMembership: { findFirst: member } } }))
import { resolveContributionOrganization } from '../src/modules/contribution/application/contribution.service'
beforeEach(() => { member.mockReset(); member.mockResolvedValue({ id: 1 }) })
describe('三类组织贡献归因', () => {
  it('个人贡献不虚构组织', async () => { expect(await resolveContributionOrganization(1, null)).toBeNull(); expect(member).not.toHaveBeenCalled() })
  it.each(['x', NaN, 0, -1, 1.2, Infinity])('拒绝非法组织编号 %s', async value => {
    await expect(resolveContributionOrganization(1, value)).rejects.toMatchObject({ statusCode: 422 })
    expect(member).not.toHaveBeenCalled()
  })
  it('验证有效成员及对应资料，学校保留历史隔离，机构与工作室不依赖学校', async () => {
    expect(await resolveContributionOrganization(1, 7)).toBe(7)
    const where = member.mock.calls[0][0].where
    expect(where).toMatchObject({ userId: 1, organizationId: 7, status: 'active', Organization: { status: 'active' } })
    expect(where.Organization.OR).toEqual([
      { type: 'school', School: { is: { directoryStatus: { not: 'legacy' }, status: 'active' } } },
      { type: 'training_institution', InstitutionProfile: { isNot: null } },
      { type: 'coach_studio', CoachStudioProfile: { isNot: null } },
    ])
  })
  it('无效成员、停用组织或缺少对应资料拒绝归因', async () => {
    member.mockResolvedValue(null)
    await expect(resolveContributionOrganization(1, 7)).rejects.toMatchObject({ statusCode: 403 })
  })
})
