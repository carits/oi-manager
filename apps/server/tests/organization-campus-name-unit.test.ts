import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const school = { id: 42, name: '原学校名称', directoryStatus: 'verified' }
  const tx = {
    $executeRaw: vi.fn(),
    school: { findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    organization: { update: vi.fn() },
  }
  return { school, tx, transaction: vi.fn(), findSchool: vi.fn() }
})
vi.mock('../src/prisma', () => ({
  prisma: { school: { findUnique: mocks.findSchool }, $transaction: mocks.transaction },
}))
vi.mock('../src/modules/contest/contest-query.facade', () => ({ listContestsForDashboard: vi.fn() }))
vi.mock('../src/modules/contest/contest-command.service', () => ({ createContestTx: vi.fn() }))
vi.mock('../src/modules/contest/application/contest-roster.service', () => ({
  materializeContestParticipantIntents: vi.fn(), notifyContestInvitees: vi.fn(), validateContestParticipantIntents: vi.fn(),
}))
vi.mock('../src/modules/authorization/membership-role-assignment', () => ({ syncOrganizationMembershipBaseRole: vi.fn() }))
vi.mock('../src/modules/organization/application/organization-branding.service', () => ({ attachNewOrganizationBranding: vi.fn() }))

import { updateCampus, type OrganizationActor } from '../src/modules/organization/application/organization-member.service'
const actor: OrganizationActor = { organizationId: '42', userId: '1', organizationMembershipId: '2', capabilities: new Set(['organization.settings']) }

describe('校园资料名称一致性（模拟事务，不连接数据库）', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.findSchool.mockResolvedValue({ ...mocks.school })
    mocks.tx.school.findFirst.mockResolvedValue(null)
    mocks.tx.school.findMany.mockResolvedValue([])
    mocks.transaction.mockImplementation(async callback => callback(mocks.tx))
  })
  it('学校名称、组织名称和规范键在同一 Serializable 事务更新', async () => {
    await updateCampus(actor, { name: '  新学校名称  ', shortName: '新校', description: '简介' })
    expect(mocks.transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: 'Serializable' })
    expect(mocks.tx.$executeRaw).toHaveBeenCalledOnce()
    expect(mocks.tx.school.update).toHaveBeenCalledWith({ where: { id: 42 }, data: expect.objectContaining({ name: '新学校名称', nameKey: '新学校名称', shortName: '新校', description: '简介' }) })
    expect(mocks.tx.organization.update).toHaveBeenCalledWith({ where: { id: 42 }, data: { name: '新学校名称' } })
  })
  it('已有正式名称冲突时返回 409 且不执行写入', async () => {
    mocks.tx.school.findFirst.mockResolvedValue({ id: 99 })
    await expect(updateCampus(actor, { name: '重复学校' })).rejects.toMatchObject({ statusCode: 409, code: 'SCHOOL_NAME_CONFLICT' })
    expect(mocks.tx.school.update).not.toHaveBeenCalled()
    expect(mocks.tx.organization.update).not.toHaveBeenCalled()
  })
  it('规范键为空的存量名称仍参与冲突检查', async () => {
    mocks.tx.school.findMany.mockResolvedValue([{ id: 99, name: '重复学校' }])
    await expect(updateCampus(actor, { name: '重复学校' })).rejects.toMatchObject({ statusCode: 409 })
    expect(mocks.tx.school.update).not.toHaveBeenCalled()
  })
  it('隔离学校保持空规范键，不重新进入名称目录', async () => {
    mocks.findSchool.mockResolvedValue({ ...mocks.school, directoryStatus: 'legacy' })
    await updateCampus(actor, { name: '隔离学校' })
    expect(mocks.tx.school.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ nameKey: null }) }))
    expect(mocks.tx.school.findFirst).not.toHaveBeenCalled()
  })
  it('组织更新失败向事务调用者传播，不吞掉失败', async () => {
    mocks.tx.organization.update.mockRejectedValue(new Error('事务失败'))
    await expect(updateCampus(actor, { name: '新校名' })).rejects.toThrow('事务失败')
  })
  it('空名称和非法组织 ID 在写入前拒绝', async () => {
    await expect(updateCampus(actor, { name: ' ' })).rejects.toMatchObject({ statusCode: 400 })
    await expect(updateCampus({ ...actor, organizationId: 'invalid' }, { name: '新校名' })).rejects.toMatchObject({ statusCode: 400 })
    expect(mocks.transaction).not.toHaveBeenCalled()
  })
})
