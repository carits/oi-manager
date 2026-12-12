import { describe, expect, it } from 'vitest'
import type { JwtPayload } from '@oi-manager/shared'
import { ProblemContracts } from '@oi-manager/contracts'
import { ADMISSION_STATUS_LABELS, canApplyForAdmission } from '../src/modules/problem/platform-problem-admission.service'

const makeUser = (overrides: Partial<JwtPayload>): JwtPayload => ({
  userId: 100,
  username: 'teacher_a',
  accountRole: 'user',
  role: 'teacher',
  organizationId: 10,
  organizationRole: 'teacher',
  organizationCapabilities: ['problem.create', 'problem.manage'],
  organizationCapabilityScopes: { 'problem.manage': 'own' },
  ...overrides,
})

describe('platform problem admission authorization & contract rules', () => {
  it('allows only personal owner to apply for personal problem admission', () => {
    const personalProblem = {
      id: 1,
      libraryScope: 'personal',
      ownerId: 100,
      personalOwnerUserId: 100,
      createdByUserId: 100,
      organizationId: null,
      status: 'active',
      visibility: 'private',
    }
    const owner = makeUser({ userId: 100, organizationId: null, organizationRole: null })
    const otherUser = makeUser({ userId: 200, organizationId: null, organizationRole: null })
    const ownerInOrgContext = makeUser({ userId: 100, organizationId: 10, organizationRole: 'teacher' })
    expect(canApplyForAdmission(owner, personalProblem)).toBe(true)
    expect(canApplyForAdmission(otherUser, personalProblem)).toBe(false)
    expect(canApplyForAdmission(ownerInOrgContext, personalProblem)).toBe(false)
  })

  it('allows org creator and org problem manager, denies student and other-org teacher', () => {
    const orgProblem = {
      id: 2,
      libraryScope: 'school',
      ownerId: 100,
      personalOwnerUserId: null,
      createdByUserId: 100,
      organizationId: 10,
      status: 'published',
      visibility: 'private',
    }
    const creator = makeUser({ userId: 100, organizationId: 10 })
    const orgManager = makeUser({
      userId: 101,
      organizationId: 10,
      organizationRole: 'school_principal',
      organizationCapabilities: ['problem.create', 'problem.manage'],
      organizationCapabilityScopes: { 'problem.manage': 'all' },
    })
    const student = makeUser({
      userId: 102,
      organizationId: 10,
      role: 'student',
      organizationRole: 'student',
      organizationCapabilities: [],
      organizationCapabilityScopes: {},
    })
    const otherOrgTeacher = makeUser({
      userId: 103,
      organizationId: 20,
      organizationCapabilities: ['problem.create', 'problem.manage'],
      organizationCapabilityScopes: { 'problem.manage': 'all' },
    })
    expect(canApplyForAdmission(creator, orgProblem)).toBe(true)
    expect(canApplyForAdmission(orgManager, orgProblem)).toBe(true)
    expect(canApplyForAdmission(student, orgProblem)).toBe(false)
    expect(canApplyForAdmission(otherOrgTeacher, orgProblem)).toBe(false)
  })

  it('validates create/precheck contracts and exposes Chinese status labels', () => {
    const precheckQuery = ProblemContracts.precheckPlatformAdmission.query.parse({ sourceProblemId: '150' })
    expect(precheckQuery.sourceProblemId).toBe(150)

    const createBody = ProblemContracts.createPlatformAdmission.body.parse({
      sourceProblemId: 150,
      requestReason: '适合入门练习',
      authorName: '教师 A',
      contributors: '助教 B',
      organizationCredit: '示范中学',
      authorizationConfirmed: true,
    })
    expect(createBody.authorizationConfirmed).toBe(true)
    expect(ADMISSION_STATUS_LABELS.APPROVED).toBe('已收录')
    expect(ADMISSION_STATUS_LABELS.NEEDS_WORK).toBe('待修改')
  })
})
