import type { ProblemListEntry } from '../model/types'
import { describe, expect, it } from 'vitest'
import {
  contestProblemCode,
  contestProblemSource,
  contestProblemSectionTitle,
  contestProblemTitle,
} from './problem-label'

describe('contest problem labels', () => {
  const source = { platform: 'carits', platformProblemId: '1037', problemTableId: 'local-problem' } as ProblemListEntry

  it('generates source links from allowed identities in the current workspace', () => {
    expect(contestProblemSource(source, '/org/campus/teams')?.href).toBe('/org/campus/problems/local-problem')
    expect(contestProblemSource(source, '/personal')?.value).toBe('Carits 1037')
    expect(contestProblemSource({ ...source, platform: 'codeforces', platformProblemId: '1493B', problemUrl: null }, '/personal')?.href).toBe('https://codeforces.com/problemset/problem/1493/B')
    expect(contestProblemSource({ ...source, problemTableId: '' }, '/personal')?.href).toBeUndefined()
  })

  it('keeps source text without an inaccessible canonical link', () => {
    expect(contestProblemSource(source, '/org/campus', false)).toEqual({ label: '来源', value: 'Carits 1037' })
    expect(contestProblemSource({ ...source, platform: 'codeforces', platformProblemId: '1493B' }, '/org/campus', false)?.href).toBe('https://codeforces.com/problemset/problem/1493/B')
  })

  it('does not generate source text or links when hidden or incomplete', () => {
    expect(contestProblemSource(undefined, '/personal')).toBeUndefined()
    expect(contestProblemSource({ ...source, problemSourceHidden: true }, '/personal')).toBeUndefined()
    expect(contestProblemSource({ ...source, platform: 'all' }, '/personal')).toBeUndefined()
    expect(contestProblemSource({ ...source, platformProblemId: '' }, '/personal')).toBeUndefined()
  })

  it('keeps a visible activity title', () => {
    expect(contestProblemTitle({ orderIndex: 0, problemTitle: 'Median' })).toBe('Median')
  })

  it('uses a privacy-safe label when source identity is hidden', () => {
    expect(contestProblemTitle({ orderIndex: 0 })).toBe('题目 A')
    expect(contestProblemTitle({ orderIndex: 26 })).toBe('题目 AA')
    expect(contestProblemSectionTitle({ orderIndex: 1 })).toBe('题目')
  })

  it('normalizes invalid order indexes', () => {
    expect(contestProblemCode(undefined)).toBe('A')
    expect(contestProblemCode(-1)).toBe('A')
  })
})
