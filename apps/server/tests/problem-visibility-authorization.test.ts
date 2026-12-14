import { describe, expect, it } from 'vitest'
import type { JwtPayload } from '@oi-manager/shared'
import {
  canDiscoverPublicPlatformProblem,
  canModifyProblem,
  canUseProblem,
  canViewProblem,
  problemPermissions,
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

  it('组织题支持仅创建者可见（私密态连组织管理员也不可见）与组织内公开，且永不进入平台公开题库', () => {
    const privateSchoolProblem = baseProblem({ libraryScope: 'school', organizationId: 101, ownerId: 3, status: 'published', visibility: 'private' })
    expect(canDiscoverPublicPlatformProblem(privateSchoolProblem)).toBe(false)
    // 创建者本人可看、可用、可编辑、可改可见范围
    expect(canViewProblem(org1Teacher, privateSchoolProblem)).toBe(true)
    expect(canUseProblem(org1Teacher, privateSchoolProblem)).toBe(true)
    expect(canModifyProblem(org1Teacher, privateSchoolProblem)).toBe(true)
    expect(problemPermissions(org1Teacher, privateSchoolProblem).canChangeVisibility).toBe(true)
    // 同组织其他教师与组织管理员默认均看不到、不可用、不可改私密组织题
    expect(canViewProblem(org1PeerTeacher, privateSchoolProblem)).toBe(false)
    expect(canUseProblem(org1PeerTeacher, privateSchoolProblem)).toBe(false)
    expect(canModifyProblem(org1PeerTeacher, privateSchoolProblem)).toBe(false)
    expect(canViewProblem(org1Admin, privateSchoolProblem)).toBe(false)
    expect(canUseProblem(org1Admin, privateSchoolProblem)).toBe(false)
    expect(canModifyProblem(org1Admin, privateSchoolProblem)).toBe(false)
    expect(problemPermissions(org1Admin, privateSchoolProblem).canChangeVisibility).toBe(false)
    // 跨组织与个人用户不可见
    expect(canViewProblem(org2Teacher, privateSchoolProblem)).toBe(false)
    expect(canViewProblem(normalUser, privateSchoolProblem)).toBe(false)

    // 设为组织内公开后：本组织教师与管理员可看可用，管理员可协同维护，仍不跨组织、不进平台公开库
    const publicSchoolProblem = baseProblem({ libraryScope: 'school', organizationId: 101, ownerId: 3, status: 'published', visibility: 'public' })
    expect(canDiscoverPublicPlatformProblem(publicSchoolProblem)).toBe(false)
    expect(canViewProblem(org1PeerTeacher, publicSchoolProblem)).toBe(true)
    expect(canUseProblem(org1PeerTeacher, publicSchoolProblem)).toBe(true)
    expect(canModifyProblem(org1PeerTeacher, publicSchoolProblem)).toBe(false)
    expect(problemPermissions(org1PeerTeacher, publicSchoolProblem).canChangeVisibility).toBe(false)
    expect(canViewProblem(org1Admin, publicSchoolProblem)).toBe(true)
    expect(canUseProblem(org1Admin, publicSchoolProblem)).toBe(true)
    expect(canModifyProblem(org1Admin, publicSchoolProblem)).toBe(true)
    expect(problemPermissions(org1Admin, publicSchoolProblem).canChangeVisibility).toBe(true)
    expect(canViewProblem(org2Teacher, publicSchoolProblem)).toBe(false)
    expect(canViewProblem(normalUser, publicSchoolProblem)).toBe(false)

    // 组织管理员在 SQL 过滤中也不能看到其他人的 private 组织题
    const orgAdminWhere = JSON.stringify(problemViewWhere(org1Admin))
    expect(orgAdminWhere).toContain('"ownerId":7')
    expect(orgAdminWhere).toContain('"visibility":"public"')
  })

  it('个人题支持仅本人可见与链接公开（启用后他人凭链接查看练习，但不可编辑且不进公开列表）', () => {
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

      const linkPublicActive = baseProblem({ libraryScope: 'personal', organizationId: null, ownerId: 2, personalOwnerUserId: 2, status: 'active', visibility: 'public' })
      expect(canDiscoverPublicPlatformProblem(linkPublicActive)).toBe(false)
      expect(canViewProblem(otherPersonalUser, linkPublicActive)).toBe(true)
      expect(canUseProblem(otherPersonalUser, linkPublicActive)).toBe(true)
      expect(canModifyProblem(otherPersonalUser, linkPublicActive)).toBe(false)
      expect(problemPermissions(otherPersonalUser, linkPublicActive).canChangeVisibility).toBe(false)
      expect(canViewProblem(org1Teacher, linkPublicActive)).toBe(false)
      // 列表查询不暴露他人的链接公开个人题
      const bobWhere = JSON.stringify(problemViewWhere(otherPersonalUser))
      expect(bobWhere).toContain('"personalOwnerUserId":8')
      expect(bobWhere).not.toContain('"personalOwnerUserId":2')

      // 草稿状态的链接公开个人题，他人仍不可访问
      const linkPublicDraft = baseProblem({ libraryScope: 'personal', organizationId: null, ownerId: 2, personalOwnerUserId: 2, status: 'draft', visibility: 'public' })
      expect(canViewProblem(otherPersonalUser, linkPublicDraft)).toBe(false)
      expect(canUseProblem(otherPersonalUser, linkPublicDraft)).toBe(false)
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
    expect(JSON.stringify(adminWhere)).toContain('"libraryScope":"platform"')
    expect(JSON.stringify(adminWhere)).not.toContain('"visibility":"public"')
  })
})
