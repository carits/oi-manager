import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { tagDecisionLabel, tagDimensionLabel, tagEvidenceSummary, tagRoleLabel, tagSnapshotStatus, tagStatusLabel } from './problemTagPresentation'

describe('标签评价呈现边界', () => {
  it('六维标签和审核状态使用业务语言', () => {
    expect(tagDimensionLabel('K')).toBe('知识')
    expect(tagDimensionLabel('P')).toBe('思维模式')
    expect(tagStatusLabel('PROPOSED')).toBe('待审核')
    expect(tagDecisionLabel('REQUEST_CHANGES')).toBe('退回修改')
    expect(tagRoleLabel('REQUIRED')).toBe('必需知识')
  })
  it('未知值不得穿透到界面', () => {
    for (const map of [tagDimensionLabel, tagStatusLabel, tagDecisionLabel, tagRoleLabel]) expect(map('FUTURE_INTERNAL_VALUE')).not.toContain('FUTURE_INTERNAL_VALUE')
  })
  it('证据仅展示已知业务字段，不渲染原始JSON或内部字段', () => {
    expect(tagEvidenceSummary({ statement: '题面说明', coreOperation: '状态转移', internalPath: '/data/secret', opaque: { password: 'hidden' } })).toEqual([{ label: '题面依据', text: '题面说明' }, { label: '核心操作', text: '状态转移' }])
    expect(tagEvidenceSummary({ statement: ' ', solution: null })).toEqual([])
  })
  it('前后快照展示审核状态而非内部对象', () => {
    expect(tagSnapshotStatus({ status: 'APPROVED', fencingToken: 123 })).toBe('已通过')
    expect(tagSnapshotStatus(null)).toBeNull()
    expect(tagSnapshotStatus({ revision: 2 })).toBeNull()
  })
  it('管理入口直达标签分区，普通读者有只读入口', () => {
    const source = readFileSync(new URL('../ui/ProblemDetail.tsx', import.meta.url), 'utf8')
    expect(source).toContain("section: 'tags'")
    expect(source).toContain("label: '标签与难度'")
    expect(source).toContain('ProblemPublishedTags')
  })
  it('评价历史和审核复用契约API且无中文转义占位', () => {
    const panel = readFileSync(new URL('../ui/ProblemTagPanel.tsx', import.meta.url), 'utf8')
    const history = readFileSync(new URL('../ui/ProblemTagEvaluations.tsx', import.meta.url), 'utf8')
    expect(panel).toContain('listProblemTagEvaluations')
    expect(panel).toContain('Promise.allSettled')
    expect(panel).not.toMatch(/\\u[0-9a-f]{4}/i)
    expect(panel).not.toContain('证据必须是 JSON')
    expect(history).toContain('evaluateProblemTag')
    expect(history).toContain('currentUserId === assignment.proposedBy')
    expect(history).toContain('暂无评价记录')
    expect(history).toContain('request.current!.key')
  })
  it('自动生成使用独立动作并明确展示自动评价，不伪造人工审核', () => {
    const panel = readFileSync(new URL('../ui/ProblemTagPanel.tsx', import.meta.url), 'utf8')
    const history = readFileSync(new URL('../ui/ProblemTagEvaluations.tsx', import.meta.url), 'utf8')
    expect(panel).toContain('canAutoGenerate &&')
    expect(panel).toContain('await autoGenerateProblemTags(problemId)')
    expect(panel).toContain('if (!response.ok) throw response.error')
    expect(panel).toContain('自动生成标签')
    expect(history).toContain("record.evaluatorRole === 'automatic' ? '自动生成并生效'")
    expect(history).toContain("record.evaluatorRole === 'automatic' ? '自动评价'")
  })
})
