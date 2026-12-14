import { describe, expect, it } from 'vitest'
import type { JwtPayload } from '@oi-manager/shared'
import { ProblemContracts } from '@oi-manager/contracts'
import { ADMISSION_STATUS_LABELS, canApplyForAdmission, createPlatformAdmission } from '../src/modules/problem/platform-problem-admission.service'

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

describe('platform problem admission MVP rules', () => {
  it('allows only personal owner (in personal context) to apply for personal problem admission', () => {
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
    const publicOrgProblem = {
      id: 2,
      libraryScope: 'school',
      ownerId: 100,
      personalOwnerUserId: null,
      createdByUserId: 100,
      organizationId: 10,
      status: 'published',
      visibility: 'public',
    }
    const privateOrgProblem = { ...publicOrgProblem, id: 3, visibility: 'private' }
    const creator = makeUser({ userId: 100, organizationId: 10, organizationRole: 'teacher' })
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
      organizationRole: 'school_principal',
      organizationCapabilities: ['problem.create', 'problem.manage'],
      organizationCapabilityScopes: { 'problem.manage': 'all' },
    })
    expect(canApplyForAdmission(creator, publicOrgProblem)).toBe(true)
    expect(canApplyForAdmission(orgManager, publicOrgProblem)).toBe(true)
    expect(canApplyForAdmission(creator, privateOrgProblem)).toBe(true)
    expect(canApplyForAdmission(orgManager, privateOrgProblem)).toBe(false)
    expect(canApplyForAdmission(student, publicOrgProblem)).toBe(false)
    expect(canApplyForAdmission(otherOrgTeacher, publicOrgProblem)).toBe(false)
  })

  it('rejects unconfirmed or forged authorization requests at both contract and service layers', async () => {
    expect(ProblemContracts.createPlatformAdmission.body.safeParse({ sourceProblemId: 40 }).success).toBe(false)
    expect(ProblemContracts.createPlatformAdmission.body.safeParse({ sourceProblemId: 40, authorizationConfirmed: false }).success).toBe(false)
    expect(ProblemContracts.submitPlatformAdmission.body.safeParse({ expectedRevision: 1 }).success).toBe(false)
    expect(ProblemContracts.submitPlatformAdmission.body.safeParse({ expectedRevision: 1, authorizationConfirmed: false }).success).toBe(false)

    // Minimal valid MVP payload: no requestReason, no author fields
    const validCreate = ProblemContracts.createPlatformAdmission.body.parse({
      sourceProblemId: 40,
      authorizationConfirmed: true,
    })
    expect(validCreate).toEqual({ sourceProblemId: 40, authorizationConfirmed: true })

    // Direct service call without authorizationConfirmed: true must reject with 422 before touching DB
    const owner = makeUser({ userId: 100, organizationId: null, organizationRole: null })
    await expect(createPlatformAdmission(owner, { sourceProblemId: 40, authorizationConfirmed: false })).rejects.toMatchObject({
      statusCode: 422,
      code: 'PLATFORM_ADMISSION_AUTHORIZATION_REQUIRED',
    })
    await expect(createPlatformAdmission(owner, { sourceProblemId: 40 })).rejects.toMatchObject({
      statusCode: 422,
      code: 'PLATFORM_ADMISSION_AUTHORIZATION_REQUIRED',
    })

    expect(ADMISSION_STATUS_LABELS.APPROVED).toBe('已收录')
    expect(ADMISSION_STATUS_LABELS.NEEDS_WORK).toBe('待修改')
  })
})
