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
  organizationCapabilities: ['problem.create', 'problem.manage'],
  organizationCapabilityScopes: { 'problem.manage': 'own' },
} as unknown as JwtPayload

const org2Teacher: JwtPayload = {
  userId: 4,
  username: 'teacher2',
  accountRole: 'user',
  organizationId: 202,
  organizationCapabilities: ['problem.create', 'problem.manage'],
  organizationCapabilityScopes: { 'problem.manage': 'own' },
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

  it('组织题与个人题保持原有隔离边界', () => {
    const schoolProblem = baseProblem({ libraryScope: 'school', organizationId: 101, ownerId: 3, status: 'published', visibility: 'private' })
    expect(canViewProblem(org1Teacher, schoolProblem)).toBe(true)
    expect(canUseProblem(org1Teacher, schoolProblem)).toBe(true)
    expect(canViewProblem(org2Teacher, schoolProblem)).toBe(false)
    expect(canUseProblem(org2Teacher, schoolProblem)).toBe(false)
    expect(canViewProblem(normalUser, schoolProblem)).toBe(false)
    expect(problemPermissions(org1Teacher, schoolProblem).canChangeVisibility).toBe(false)

    const personalProblem = baseProblem({ libraryScope: 'personal', organizationId: null, ownerId: 2, personalOwnerUserId: 2, status: 'active', visibility: 'private' })
    expect(canViewProblem(normalUser, personalProblem)).toBe(true)
    expect(canViewProblem(platformAdmin, personalProblem)).toBe(false)
    expect(canViewProblem(org1Teacher, personalProblem)).toBe(false)
    expect(problemPermissions(normalUser, personalProblem).canChangeVisibility).toBe(false)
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
