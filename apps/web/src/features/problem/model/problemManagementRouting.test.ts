import { describe, expect, it } from 'vitest'
import { parseProblemManagementLocation, problemManagementHref, safeProblemReturnTo, testdataViewForFocus } from './problemManagementRouting'

describe('题目管理导航', () => {
  it('精确兼容旧程序与题解定位，并优先合法新分区', () => {
    expect(parseProblemManagementLocation(new URLSearchParams('section=judge-assets'), '/personal')).toMatchObject({ section: 'testdata', focus: 'programs' })
    expect(parseProblemManagementLocation(new URLSearchParams('section=judge&focus=validator'), '/personal')).toMatchObject({ section: 'testdata', focus: 'validator' })
    expect(parseProblemManagementLocation(new URLSearchParams('section=publish&focus=promotion'), '/personal')).toMatchObject({ section: 'testdata', focus: undefined })
    expect(testdataViewForFocus('promotion')).toBe('files')
    expect(testdataViewForFocus('classifier')).toBe('generation')
    expect(testdataViewForFocus('groups')).toBe('files')
    expect(parseProblemManagementLocation(new URLSearchParams('tab=solution'), '/org/school-1')).toMatchObject({ section: 'content', focus: 'solution' })
    expect(parseProblemManagementLocation(new URLSearchParams('section=testdata&tab=solution&focus=groups'), '/personal')).toMatchObject({ section: 'testdata', focus: 'groups' })
  })
  it('未知分区与任意定位选择器不穿透到页面', () => {
    expect(parseProblemManagementLocation(new URLSearchParams('section=future&focus=body'), '/personal')).toMatchObject({ section: 'content', focus: undefined })
    expect(problemManagementHref('/personal', 'p 1', { section: 'judge', focus: 'body' })).toBe('/personal/problems/p%201/manage?section=judge')
  })
  it.each(['https://evil.invalid', '//evil.invalid', '/org/other/problems', '/personal/%2e%2e/platform-admin', '/personal/%5cother', '/personal/%252fother'])('拒绝越界返回地址 %s', value => {
    expect(safeProblemReturnTo(value, '/personal')).toBeNull()
  })
  it('仅保留当前工作区的安全返回地址', () => {
    expect(safeProblemReturnTo('/org/school-1/problem-lists/2?page=3#task', '/org/school-1')).toBe('/org/school-1/problem-lists/2?page=3#task')
    expect(safeProblemReturnTo('/org/school-2/problem-lists/2', '/org/school-1')).toBeNull()
    expect(safeProblemReturnTo('/org/school-1/problems?status=draft#list', '/org/school-1')).toBe('/org/school-1/problems?status=draft#list')
    expect(() => problemManagementHref('/unsupported-workspace', 'p')).toThrow()
    expect(() => problemManagementHref('/personal', 'undefined')).toThrow()
  })
})
