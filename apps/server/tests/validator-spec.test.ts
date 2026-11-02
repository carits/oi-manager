import { describe, expect, it, vi } from 'vitest'
import { validateAndCompileSpec, ValidatorSpecError } from '../src/modules/problem/problem.validator-spec.service'
import { compileJudgeProgram, verificationDependencyKinds } from '../src/modules/problem/problem.judge-program.service'
import {
  isProblemContributorGrantUsable,
  isProblemContributorPresetAllowed,
  isOwnedProblemProgram,
} from '../src/modules/problem/problem-contributor-access'
import { activatedProgramContributionDedupeKey } from '../src/modules/contribution/application/contribution-reward.service'
import { allowsDirectValidatorActivation } from '../src/modules/problem/problem.judge-program-policy'

describe('Validator DSL compiler', () => {
  it('compiles bounded arrays, EOF and declarative assertions', async () => {
    const result = validateAndCompileSpec({ version: 1, input: [
      { type: 'int', name: 'n', min: 1, max: 100000 },
      { type: 'array', name: 'a', length: 'n', element: { type: 'int', min: 1, max: 1000000000 } },
    ], assertions: [{ builtin: 'array.distinct', args: ['a'] }], strictEof: true })
    expect(result.source).toContain('inf.readLong(1LL,100000LL,"n")')
    expect(result.source).toContain('must be distinct')
    expect(result.source).toContain('inf.readEof()')
    expect(result.specHash).toMatch(/^[a-f0-9]{64}$/)
    await expect(compileJudgeProgram(result.source, 'cpp17', 'Validator DSL test')).resolves.toBeUndefined()
  })

  it('rejects unknown builtins, duplicate names and forward length references', () => {
    for (const spec of [
      { version: 1, input: [{ type: 'int', name: 'n' }, { type: 'int', name: 'n' }] },
      { version: 1, input: [{ type: 'array', name: 'a', length: 'n', element: { type: 'int' } }] },
      { version: 1, input: [{ type: 'int', name: 'n' }], assertions: [{ builtin: 'system.exec', args: ['n'] }] },
    ]) expect(() => validateAndCompileSpec(spec)).toThrow(ValidatorSpecError)
  })

  it('supports trusted graph predicates without embedding arbitrary code', () => {
    const result = validateAndCompileSpec({ version: 1, input: [
      { type: 'int', name: 'n', min: 1, max: 1000 },
      { type: 'int', name: 'm', min: 0, max: 2000 },
      { type: 'edgeList', name: 'edges', count: 'm', vertices: 'n', directed: false },
    ], assertions: [{ builtin: 'graph.isConnected', args: ['edges'] }], strictEof: true })
    expect(result.source).toContain('graph must be connected')
    expect(result.source).not.toContain('system(')
  })
})



describe('judge program verification evidence', () => {
  it('requires pinned verification dependencies by program kind', () => {
    expect(verificationDependencyKinds('generator')).toEqual(['validator', 'standard'])
    expect(verificationDependencyKinds('classifier')).toEqual(['validator'])
    expect(verificationDependencyKinds('validator')).toEqual([])
    expect(verificationDependencyKinds('standard')).toEqual([])
  })
})

describe('administrator Validator activation policy', () => {
  it('allows admin Validator activation after preflight without a review record', () => {
    vi.stubEnv('ADMIN_DIRECT_VALIDATOR_ACTIVATION', 'true')
    expect(allowsDirectValidatorActivation({ accountRole: 'platform_admin' }, 'validator')).toBe(true)
    expect(allowsDirectValidatorActivation({ accountRole: 'super_admin' }, 'validator')).toBe(true)
    expect(allowsDirectValidatorActivation({ accountRole: 'platform_admin' }, 'standard')).toBe(false)
    expect(allowsDirectValidatorActivation({ accountRole: 'user' }, 'validator')).toBe(false)
    vi.unstubAllEnvs()
  })

  it('can restore the review gate with the explicit hardening flag', () => {
    vi.stubEnv('ADMIN_DIRECT_VALIDATOR_ACTIVATION', 'false')
    expect(allowsDirectValidatorActivation({ accountRole: 'platform_admin' }, 'validator')).toBe(false)
    vi.unstubAllEnvs()
  })
})

describe('problem contributor capability matrix', () => {
  it('keeps data and asset contributor capabilities separate', () => {
    expect(isProblemContributorPresetAllowed('data_contributor', 'data.submit')).toBe(true)
    expect(isProblemContributorPresetAllowed('data_contributor', 'program.draft.create')).toBe(false)
    expect(isProblemContributorPresetAllowed('asset_contributor', 'program.draft.create')).toBe(true)
    expect(isProblemContributorPresetAllowed('asset_contributor', 'program.activate')).toBe(false)
    expect(isProblemContributorPresetAllowed('asset_contributor', 'candidate.manage')).toBe(false)
  })
})

describe('problem contributor negative boundaries', () => {
  it('rejects cross-problem, revoked, expired and cross-owner operations', () => {
    const now = new Date('2026-01-01T00:00:00.000Z')
    expect(isProblemContributorGrantUsable({ problemId: 10, status: 'active', expiresAt: null }, 11, now)).toBe(false)
    expect(isProblemContributorGrantUsable({ problemId: 10, status: 'revoked', expiresAt: null }, 10, now)).toBe(false)
    expect(isProblemContributorGrantUsable({ problemId: 10, status: 'active', expiresAt: new Date('2025-12-31T23:59:59.000Z') }, 10, now)).toBe(false)
    expect(isOwnedProblemProgram({ problemId: 10, createdBy: '7' }, 10, 8)).toBe(false)
    expect(isOwnedProblemProgram({ problemId: 10, createdBy: '7' }, 11, 7)).toBe(false)
  })

  it('uses a stable activation dedupe key tied to the version', () => {
    expect(activatedProgramContributionDedupeKey(42)).toBe('program-version:42:activated')
    expect(activatedProgramContributionDedupeKey(42)).toBe(activatedProgramContributionDedupeKey(42))
    expect(activatedProgramContributionDedupeKey(43)).not.toBe(activatedProgramContributionDedupeKey(42))
  })
})
