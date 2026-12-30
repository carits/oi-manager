import { describe, expect, it, vi } from 'vitest'
import type { JwtPayload } from '@oi-manager/shared'
import {
  canDiscoverPublicPlatformProblem,
  canModifyProblem,
  canUseProblem,
  canViewProblem,
  problemPermissions,
  problemDiscoveryWhere,
  problemViewWhere,
  type ProblemAccessRecord,
} from '../src/modules/problem/problem.authorization'

const platformAdmin: JwtPayload = {
  userId: 1,
  username: 'platform_admin',
  accountRole: 'platform_admin',
  organizationId: undefined,
}

const normalUser: JwtPayload = {
  userId: 2,
  username: 'alice',
  accountRole: 'user',
  organizationId: undefined,
}

const org1Teacher: JwtPayload = {
  userId: 3,
  username: 'teacher1',
  accountRole: 'user',
  organizationId: 101,
  organizationRole: 'teacher',
  organizationCapabilities: ['problem.create', 'problem.manage'],
} as unknown as JwtPayload

const org1PeerTeacher: JwtPayload = {
  userId: 6,
  username: 'teacher1_peer',
  accountRole: 'user',
  organizationId: 101,
  organizationRole: 'teacher',
  organizationCapabilities: ['problem.create', 'problem.manage'],
} as unknown as JwtPayload

const org1Admin: JwtPayload = {
  userId: 7,
  username: 'org1_admin',
  accountRole: 'user',
  organizationId: 101,
  organizationRole: 'school_principal',
  organizationCapabilities: ['problem.create', 'problem.manage'],
} as unknown as JwtPayload

const otherPersonalUser: JwtPayload = {
  userId: 8,
  username: 'bob',
  accountRole: 'user',
  organizationId: undefined,
}

const org2Teacher: JwtPayload = {
  userId: 4,
  username: 'teacher2',
  accountRole: 'user',
  organizationId: 202,
  organizationRole: 'teacher',
  organizationCapabilities: ['problem.create', 'problem.manage'],
} as unknown as JwtPayload

const org1Student: JwtPayload = {
  userId: 5,
  username: 'student1',
  accountRole: 'user',
  organizationId: 101,
  organizationCapabilities: [],
} as unknown as JwtPayload

const baseProblem = (overrides: Partial<ProblemAccessRecord>): ProblemAccessRecord => ({
  id: 100,
  libraryScope: 'platform',
  organizationId: null,
  ownerId: 1,
  status: 'published',
  visibility: 'public',
  personalOwnerUserId: null,
  targetPendingTransferId: null,
  migratedToProblemId: null,
  transferWriteFence: null,
  ...overrides,
})

describe('题目发布状态与可见范围分离权限矩阵', () => {
  it('统一找题把归属和使用状态叠加在既有可见权限之上', () => {
    const where = problemDiscoveryWhere(org1Teacher, 'organization')
    expect(where.AND).toContainEqual(problemViewWhere(org1Teacher))
    expect(where.AND).toContainEqual({ libraryScope: 'school' })
    expect(where.AND).toContainEqual({ transferWriteFence: null })
    expect(where.AND[1]).toMatchObject({ OR: expect.arrayContaining([
      { libraryScope: 'platform', status: 'published', visibility: 'public' },
    ]) })
    expect(problemDiscoveryWhere(org1Student, 'platform').AND[0]).toEqual({ id: { in: [] } })
    expect(problemDiscoveryWhere(org1Teacher, 'mine').AND).toContainEqual({ libraryScope: 'personal', personalOwnerUserId: org1Teacher.userId })
  })

  it('个人私有题仅在允许本人练习的上下文进入找题范围', () => {
    vi.stubEnv('OI_PERSONAL_LIBRARY_ENABLED', '1')
    try {
      const own = { personalOwnerUserId: normalUser.userId }
      const where = problemDiscoveryWhere(normalUser, 'mine')
      expect(where.AND).toContainEqual({ libraryScope: 'personal', ...own })
      expect(where.AND[1]).toMatchObject({ OR: expect.arrayContaining([
        { libraryScope: 'personal', status: 'active', OR: [{ visibility: 'public' }, own] },
      ]) })
      vi.stubEnv('OI_PERSONAL_LIBRARY_ENABLED', '0')
      expect(problemDiscoveryWhere(normalUser).AND[1]).toMatchObject({ OR: expect.arrayContaining([
        { libraryScope: 'personal', status: 'active', OR: [{
          visibility: 'public', OR: [{ personalOwnerUserId: null }, { personalOwnerUserId: { not: normalUser.userId } }],
        }] },
      ]) })
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('只有 status=published 且 visibility=public 的平台题进入公开题库', () => {
    expect(canDiscoverPublicPlatformProblem(baseProblem({ status: 'published', visibility: 'public' }))).toBe(true)
    expect(canDiscoverPublicPlatformProblem(baseProblem({ status: 'published', visibility: 'private' }))).toBe(false)
    expect(canDiscoverPublicPlatformProblem(baseProblem({ status: 'draft', visibility: 'public' }))).toBe(false)
    expect(canDiscoverPublicPlatformProblem(baseProblem({ status: 'draft', visibility: 'private' }))).toBe(false)
    expect(canDiscoverPublicPlatformProblem(baseProblem({ status: 'archived', visibility: 'public' }))).toBe(false)
    expect(canDiscoverPublicPlatformProblem(baseProblem({ libraryScope: 'school', status: 'published', visibility: 'private' }))).toBe(false)
    expect(canDiscoverPublicPlatformProblem(baseProblem({ libraryScope: 'personal', status: 'active', visibility: 'private' }))).toBe(false)
  })

  it('已发布 + 公开平台题：普通用户、教师、平台管理员均可查看与使用，仅平台管理员可修改可见范围', () => {
    const p = baseProblem({ status: 'published', visibility: 'public' })
    expect(canViewProblem(normalUser, p)).toBe(true)
    expect(canUseProblem(normalUser, p)).toBe(true)
    expect(canViewProblem(org1Teacher, p)).toBe(true)
    expect(canUseProblem(org1Teacher, p)).toBe(true)
    expect(canViewProblem(org1Student, p)).toBe(false)
    expect(canModifyProblem(org1Teacher, p)).toBe(false)
    expect(problemPermissions(org1Teacher, p).canChangeVisibility).toBe(false)
    expect(problemPermissions(platformAdmin, p).canChangeVisibility).toBe(true)
  })

  it('已发布 + 仅授权使用（private）平台题：未授权用户和未授权教师不可见也不可用，获授权组织教师可见可用', () => {
    const p = baseProblem({ status: 'published', visibility: 'private' })

    expect(canViewProblem(platformAdmin, p)).toBe(true)
    expect(canUseProblem(platformAdmin, p)).toBe(true)
    expect(canModifyProblem(platformAdmin, p)).toBe(true)

    expect(canViewProblem(normalUser, p)).toBe(false)
    expect(canUseProblem(normalUser, p)).toBe(false)

    expect(canViewProblem(org1Teacher, p)).toBe(false)
    expect(canUseProblem(org1Teacher, p)).toBe(false)
    expect(canViewProblem(org2Teacher, p, { hasPlatformGrant: false })).toBe(false)
    expect(canUseProblem(org2Teacher, p, { hasPlatformGrant: false })).toBe(false)

    expect(canViewProblem(org1Teacher, p, { hasPlatformGrant: true })).toBe(true)
    expect(canUseProblem(org1Teacher, p, { hasPlatformGrant: true })).toBe(true)
    expect(canModifyProblem(org1Teacher, p)).toBe(false)
    expect(problemPermissions(org1Teacher, p, { hasPlatformGrant: true }).canChangeVisibility).toBe(false)

    expect(canViewProblem(org1Student, p, { hasPlatformGrant: true })).toBe(false)
    expect(canUseProblem(org1Student, p, { hasPlatformGrant: true })).toBe(false)
  })

  it('草稿状态无论 visibility 为 public 还是 private，仅平台管理员可访问且均不可用于业务', () => {
    for (const visibility of ['public', 'private'] as const) {
      const p = baseProblem({ status: 'draft', visibility })
      expect(canViewProblem(platformAdmin, p)).toBe(true)
      expect(canUseProblem(platformAdmin, p)).toBe(false)
      expect(canViewProblem(normalUser, p)).toBe(false)
      expect(canViewProblem(org1Teacher, p, { hasPlatformGrant: true })).toBe(false)
      expect(canUseProblem(org1Teacher, p, { hasPlatformGrant: true })).toBe(false)
    }
  })

  it('组织题支持关闭公开（创建者与组织管理员可见可管）与组织内公开，可见范围不改变编辑权限，且永不进入平台公开题库', () => {
    const privateSchoolProblem = baseProblem({ libraryScope: 'school', organizationId: 101, ownerId: 3, status: 'published', visibility: 'private' })
    expect(canDiscoverPublicPlatformProblem(privateSchoolProblem)).toBe(false)
    // 创建者与组织管理员均可见、可用、可管、可切换可见范围
    expect(canViewProblem(org1Teacher, privateSchoolProblem)).toBe(true)
    expect(canUseProblem(org1Teacher, privateSchoolProblem)).toBe(true)
    expect(canModifyProblem(org1Teacher, privateSchoolProblem)).toBe(true)
    expect(problemPermissions(org1Teacher, privateSchoolProblem).canChangeVisibility).toBe(true)
    expect(canViewProblem(org1Admin, privateSchoolProblem)).toBe(true)
    expect(canUseProblem(org1Admin, privateSchoolProblem)).toBe(true)
    expect(canModifyProblem(org1Admin, privateSchoolProblem)).toBe(true)
    expect(problemPermissions(org1Admin, privateSchoolProblem).canChangeVisibility).toBe(true)
    // 同组织其他普通教师看不到、不可用、不可改关闭公开的组织题
    expect(canViewProblem(org1PeerTeacher, privateSchoolProblem)).toBe(false)
    expect(canUseProblem(org1PeerTeacher, privateSchoolProblem)).toBe(false)
    expect(canModifyProblem(org1PeerTeacher, privateSchoolProblem)).toBe(false)
    // 跨组织、校园学生与个人用户不可见
    expect(canViewProblem(org2Teacher, privateSchoolProblem)).toBe(false)
    expect(canViewProblem(org1Student, privateSchoolProblem)).toBe(false)
    expect(canViewProblem(normalUser, privateSchoolProblem)).toBe(false)

    // 开启组织内公开后：本校教师可看可用但不能编辑；其他学校仍不可见
    const publicSchoolProblem = baseProblem({ libraryScope: 'school', organizationId: 101, ownerId: 3, status: 'published', visibility: 'public' })
    expect(canDiscoverPublicPlatformProblem(publicSchoolProblem)).toBe(false)
    expect(canViewProblem(org1PeerTeacher, publicSchoolProblem)).toBe(true)
    expect(canUseProblem(org1PeerTeacher, publicSchoolProblem)).toBe(true)
    expect(canModifyProblem(org1PeerTeacher, publicSchoolProblem)).toBe(false)
    expect(problemPermissions(org1PeerTeacher, publicSchoolProblem).canChangeVisibility).toBe(false)
    expect(canViewProblem(org1Admin, publicSchoolProblem)).toBe(true)
    expect(canModifyProblem(org1Admin, publicSchoolProblem)).toBe(true)
    expect(canViewProblem(org2Teacher, publicSchoolProblem)).toBe(false)
    expect(canViewProblem(org1Student, publicSchoolProblem)).toBe(false)
    expect(canViewProblem(normalUser, publicSchoolProblem)).toBe(false)

    // 草稿态即使组织内公开，其他普通教师也看不到
    const draftPublicSchool = baseProblem({ libraryScope: 'school', organizationId: 101, ownerId: 3, status: 'draft', visibility: 'public' })
    expect(canViewProblem(org1PeerTeacher, draftPublicSchool)).toBe(false)
    expect(canViewProblem(org1Teacher, draftPublicSchool)).toBe(true)
    expect(canViewProblem(org1Admin, draftPublicSchool)).toBe(true)

    // 同组织普通教师 SQL 过滤不包含其他人的 private 组织题
    const peerWhere = JSON.stringify(problemViewWhere(org1PeerTeacher))
    expect(peerWhere).toContain('"ownerId":6')
    expect(peerWhere).toContain('"visibility":"public","status":"published"')
  })

  it('个人题支持仅自己可见与公开（已发布且公开时全站用户和组织教师可发现使用，归属不变且他人不可改）', () => {
    const prevFlag = process.env.OI_PERSONAL_LIBRARY_ENABLED
    process.env.OI_PERSONAL_LIBRARY_ENABLED = '1'
    try {
      const privatePersonal = baseProblem({ libraryScope: 'personal', organizationId: null, ownerId: 2, personalOwnerUserId: 2, status: 'active', visibility: 'private' })
      expect(canDiscoverPublicPlatformProblem(privatePersonal)).toBe(false)
      expect(canViewProblem(normalUser, privatePersonal)).toBe(true)
      expect(canUseProblem(normalUser, privatePersonal)).toBe(true)
      expect(problemPermissions(normalUser, privatePersonal).canChangeVisibility).toBe(true)
      expect(canViewProblem(otherPersonalUser, privatePersonal)).toBe(false)
      expect(canUseProblem(otherPersonalUser, privatePersonal)).toBe(false)
      expect(canViewProblem(platformAdmin, privatePersonal)).toBe(false)
      expect(canViewProblem(org1Teacher, privatePersonal)).toBe(false)

      const publicPersonalActive = baseProblem({ libraryScope: 'personal', organizationId: null, ownerId: 2, personalOwnerUserId: 2, status: 'active', visibility: 'public' })
      // 不进入平台官方题库，但允许其他个人用户和组织教师发现、查看和使用（不可编辑）
      expect(canDiscoverPublicPlatformProblem(publicPersonalActive)).toBe(false)
      expect(canViewProblem(otherPersonalUser, publicPersonalActive)).toBe(true)
      expect(canUseProblem(otherPersonalUser, publicPersonalActive)).toBe(true)
      expect(canModifyProblem(otherPersonalUser, publicPersonalActive)).toBe(false)
      expect(problemPermissions(otherPersonalUser, publicPersonalActive).canChangeVisibility).toBe(false)
      expect(canViewProblem(org1Teacher, publicPersonalActive)).toBe(true)
      expect(canUseProblem(org1Teacher, publicPersonalActive)).toBe(true)
      expect(canModifyProblem(org1Teacher, publicPersonalActive)).toBe(false)
      // 校园学生仍不能直接浏览公开个人题
      expect(canViewProblem(org1Student, publicPersonalActive)).toBe(false)
      expect(canUseProblem(org1Student, publicPersonalActive)).toBe(false)
      // SQL 过滤允许个人用户与组织教师发现公开个人题
      expect(JSON.stringify(problemViewWhere(otherPersonalUser))).toContain('"libraryScope":"personal","status":"active","visibility":"public"')
      expect(JSON.stringify(problemViewWhere(org1Teacher))).toContain('"libraryScope":"personal","status":"active","visibility":"public"')

      // 草稿状态的公开个人题，他人不可访问也不可使用
      const publicPersonalDraft = baseProblem({ libraryScope: 'personal', organizationId: null, ownerId: 2, personalOwnerUserId: 2, status: 'draft', visibility: 'public' })
      expect(canViewProblem(otherPersonalUser, publicPersonalDraft)).toBe(false)
      expect(canUseProblem(otherPersonalUser, publicPersonalDraft)).toBe(false)
      expect(canViewProblem(org1Teacher, publicPersonalDraft)).toBe(false)
    } finally {
      if (prevFlag === undefined) delete process.env.OI_PERSONAL_LIBRARY_ENABLED
      else process.env.OI_PERSONAL_LIBRARY_ENABLED = prevFlag
    }
  })

  it('problemViewWhere SQL 过滤条件不会泄露私有平台题', () => {
    const userWhere = problemViewWhere(normalUser)
    expect(JSON.stringify(userWhere)).toContain('"visibility":"public"')

    const teacherWhere = problemViewWhere(org1Teacher)
    expect(JSON.stringify(teacherWhere)).toContain('"AccessGrants":{"some":{"organizationId":101}}')
    expect(JSON.stringify(teacherWhere)).toContain('"visibility":"public"')

    const adminWhere = problemViewWhere(platformAdmin)
    expect(adminWhere.OR).toContainEqual({ libraryScope: 'platform' })
  })
})
