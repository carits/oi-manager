import { describe, expect, it } from 'vitest'
import { problemEditorHasBlockingRows } from './problemEditorDraft'

const ready = { status: 'ready', problemId: '1041', alias: '', problem: { id: 40 } }
const blank = { status: 'editing', problemId: '', alias: '' }
describe('连续录题的保存门槛', () => {
  it('已确认题目后的空白尾行不阻止保存', () => {
    expect(problemEditorHasBlockingRows([ready, blank])).toBe(false)
    expect(problemEditorHasBlockingRows([ready, blank, blank])).toBe(false)
    expect(problemEditorHasBlockingRows([blank])).toBe(false)
  })
  it.each([
    { ...blank, problemId: '104' },
    { ...blank, alias: 'A' },
    { ...blank, status: 'resolving' },
    { ...blank, status: 'error' },
    { ...blank, status: 'conflict' },
  ])('部分填写或失败行仍阻止保存 %o', row => {
    expect(problemEditorHasBlockingRows([ready, row])).toBe(true)
  })
  it('列表中间的空行不会被当作尾部输入入口跳过', () => {
    expect(problemEditorHasBlockingRows([blank, ready])).toBe(true)
  })
})
