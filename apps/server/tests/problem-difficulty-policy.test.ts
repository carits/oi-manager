import { describe, expect, it } from 'vitest'
import { ProblemContracts } from '@oi-manager/contracts'
import { assertNoDirectDifficultyMutation, difficultyFilter, externalDifficultyUpdate, publicDifficulty, publicDifficultyDto, withoutDifficultyEvidence } from '../src/modules/problem/problem-difficulty-policy'
import { toContestProblemView } from '../src/modules/contest/contest-view'

describe('problem difficulty policy', () => {
  it('only exposes confirmed canonical levels, including D0', () => {
    for (let level = 0; level <= 14; level++) {
      expect(publicDifficulty({ difficulty: `D${level}`, difficultyStatus: 'CONFIRMED' })).toBe(`D${level}`)
      for (const difficultyStatus of ['PENDING', 'SUGGESTED', 'REVIEW_REQUIRED']) {
        expect(publicDifficulty({ difficulty: `D${level}`, difficultyStatus })).toBeNull()
      }
    }
    for (const difficulty of ['easy', 'D15', 'D01', 'D1\n', '', null]) {
      expect(publicDifficulty({ difficulty, difficultyStatus: 'CONFIRMED' })).toBeNull()
    }
    expect(publicDifficulty({ difficulty: 'D3' })).toBeNull()
  })

  it('查询契约保留单档、区间与待评定，不接受未知等级及伪布尔值', () => {
    for (const query of [{ difficulty: 'D0' }, { difficultyMin: 'D9', difficultyMax: 'D11' }, { difficultyPending: 'true' }, { difficultyPending: false }]) {
      expect(ProblemContracts.listAdmin.query.parse(query)).toMatchObject(query)
    }
    for (const query of [{ difficulty: 'D15' }, { difficultyMin: 'D01' }, { difficultyMax: 'D7\n' }, { difficultyPending: 'yes' }]) {
      expect(ProblemContracts.listAdmin.query.safeParse(query).success).toBe(false)
    }
  })

  it('filters numerically rather than lexicographically', () => {
    expect(difficultyFilter({ difficulty: 'D0' })).toEqual({ difficultyStatus: 'CONFIRMED', difficulty: 'D0' })
    expect(difficultyFilter({ difficulty: 'D14', difficultyMin: 'D9', difficultyMax: 'D14' })).toEqual({ difficultyStatus: 'CONFIRMED', difficulty: 'D14' })
    expect(difficultyFilter({ difficultyMin: 'D9', difficultyMax: 'D11' })).toEqual({
      difficultyStatus: 'CONFIRMED', difficulty: { in: ['D9', 'D10', 'D11'] },
    })
    expect(difficultyFilter({ difficultyMax: 'D0' })).toEqual({ difficultyStatus: 'CONFIRMED', difficulty: { in: ['D0'] } })
    expect(difficultyFilter({ difficultyMin: 'D14' })).toEqual({ difficultyStatus: 'CONFIRMED', difficulty: { in: ['D14'] } })
    expect(difficultyFilter({ difficultyPending: 'true' })).toEqual({ difficultyStatus: { not: 'CONFIRMED' } })
    expect(difficultyFilter({ difficultyPending: false })).toEqual({})
    expect(difficultyFilter({})).toEqual({})
  })

  it('rejects invalid or conflicting filters', () => {
    for (const query of [
      { difficultyMin: 'D15' }, { difficultyMin: 'D01' }, { difficultyMin: 'D1\n' }, { difficultyMax: 3 },
      { difficultyMin: 'D4', difficultyMax: 'D2' }, { difficultyPending: 'yes' },
      { difficultyPending: true, difficultyMin: 'D0' }, { difficulty: 'D15' },
      { difficulty: 'D0', difficultyPending: true }, { difficulty: 'D2', difficultyMin: 'D3' },
      { difficulty: 'D14', difficultyMax: 'D13' },
    ]) expect(() => difficultyFilter(query)).toThrow(Error)
  })

  it('accepts legacy echoes and blank saves without permitting a new difficulty', () => {
    for (const difficulty of [undefined, null, '', 'legacy']) {
      expect(() => assertNoDirectDifficultyMutation({ difficulty }, { difficulty: 'legacy' })).not.toThrow()
    }
    expect(() => assertNoDirectDifficultyMutation({ difficulty: 'D2' })).toThrow()
    expect(() => assertNoDirectDifficultyMutation({ difficulty: 'D2' }, { difficulty: 'legacy' })).toThrow()
    expect(() => assertNoDirectDifficultyMutation({ difficulty: 0 })).toThrow()
    expect(() => assertNoDirectDifficultyMutation({ difficulty: null })).not.toThrow()
  })

  it('preserves existing raw and confirmed values while merging external originals', () => {
    const confirmed = { difficulty: 'D10', difficultyStatus: 'CONFIRMED', difficultyLegacy: 'old', difficultyExternalRatings: { luogu: '5' } }
    expect(externalDifficultyUpdate(confirmed, 'kattis', '3.4')).toEqual({ difficultyExternalRatings: { luogu: '5', kattis: {
      source: 'kattis', value: '3.4', observedAt: expect.any(String),
      observations: [{ source: 'kattis', value: '3.4', observedAt: expect.any(String) }],
    } } })
    expect(confirmed.difficultyExternalRatings).toEqual({ luogu: '5' })
    const pending = externalDifficultyUpdate({ difficulty: 'legacy', difficultyStatus: 'PENDING' }, 'luogu', '6')
    expect(pending).toMatchObject({ difficultyLegacy: 'legacy', difficultyExternalRatings: { luogu: { value: '6' } } })
    expect(pending).not.toHaveProperty('difficulty')
    expect(externalDifficultyUpdate(null, 'luogu', '0')).toMatchObject({ difficulty: '0', difficultyLegacy: '0', difficultyExternalRatings: { luogu: { value: '0' } } })
    expect(externalDifficultyUpdate(confirmed, 'luogu', undefined)).toEqual({})
  })

  it('retains migrated observations and does not duplicate identical fetches', () => {
    const migrated = { luogu: { value: '5', source: 'luogu', observation: 'legacy-migration-v1' } }
    const first = externalDifficultyUpdate({ difficultyExternalRatings: migrated }, 'luogu', '6')
    const rating = first.difficultyExternalRatings!.luogu as { value: string; observations: unknown[] }
    expect(rating.value).toBe('6')
    expect(rating.observations).toEqual([
      { value: '5', source: 'luogu', observedAt: null, observation: 'legacy-migration-v1' },
      { value: '6', source: 'luogu', observedAt: expect.any(String) },
    ])
    const repeated = externalDifficultyUpdate({ difficultyExternalRatings: first.difficultyExternalRatings as never }, 'luogu', '6')
    expect(repeated).toEqual(first)
    const next = externalDifficultyUpdate({ difficultyExternalRatings: repeated.difficultyExternalRatings as never }, 'luogu', '7')
    expect((next.difficultyExternalRatings!.luogu as { observations: unknown[] }).observations).toHaveLength(3)
    expect(migrated.luogu.value).toBe('5')
  })

  it('removes private evidence from public DTOs while preserving management raw values', () => {
    const problem = { id: 1, title: 'example', difficulty: 'legacy', difficultyStatus: 'PENDING', difficultyRevision: 3, difficultyLegacy: 'old', difficultyExternalRatings: { luogu: '5' } }
    expect(publicDifficultyDto(problem)).toEqual({ id: 1, title: 'example', difficulty: null })
    expect(withoutDifficultyEvidence(problem)).toEqual({ id: 1, title: 'example', difficulty: 'legacy' })
    expect(publicDifficultyDto({ ...problem, difficulty: 'D0', difficultyStatus: 'CONFIRMED' })).toEqual({ id: 1, title: 'example', difficulty: 'D0' })
  })

  it('projects canonical contest problems once without leaking status or evidence', () => {
    const problem = { difficulty: 'D7', difficultyStatus: 'CONFIRMED', difficultyRevision: 2, difficultyLegacy: 'legacy', difficultyExternalRatings: { luogu: '4' } }
    expect(toContestProblemView({ CanonicalProblem: problem }).Problem).toEqual({ difficulty: 'D7' })
    expect(toContestProblemView({ CanonicalProblem: { ...problem, difficultyStatus: 'PENDING' } }).Problem).toEqual({ difficulty: null })
  })
})
