import fs from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (path: string) => fs.readFileSync(new URL(path, import.meta.url), 'utf8')

describe('训练课堂教师工作区', () => {
  it('uses one stage and group scope for both problem content and progress', () => {
    const workspace = read('./ui/TrainingSessionWorkspace.tsx')
    const tabs = read('../activity-content/model.ts')
    expect(workspace).toContain('正在查看：')
    expect(workspace).toContain('aria-label="查看分组"')
    expect(workspace).toContain('<ActivityContentTabs')
    expect(tabs).toContain("{ value: 'problems', label: '题目' }")
    expect(tabs).toContain("{ value: 'submissions', label: '提交记录' }")
    expect(tabs).toContain("{ value: 'solutions', label: '题解' }")
    expect(tabs).toContain("{ value: 'attachments', label: '附件' }")
    expect(tabs).toContain("{ value: 'ranking', label: '排名' }")
    expect(workspace).toContain('<TrainingProblemList')
    expect(workspace).toContain('problemListVisible')
    expect(workspace).toContain('activeSubmissionFilter')
    expect(workspace).toContain('focusJustStarted')
    expect(workspace).toContain('<TrainingProblemPanel')
    expect(workspace).toContain('<TrainingProgressMatrix')
    expect(workspace).toContain('stageId={displayedStage.id}')
    expect(workspace).toContain('groupId={displayedGroup.id}')
    expect(workspace).not.toContain('课堂概览')
    expect(workspace).not.toContain('聚焦题目（全体）')
  })

  it('renders complete snapshot content and explicit matrix states', () => {
    const reader = read('./ui/TrainingActivityContent.tsx')
    const matrix = read('./ui/TrainingProgressMatrix.tsx')
    expect(reader).toContain('getTrainingGroupContent')
    expect(reader).toContain('<ActivityProblemReader')
    expect(reader).toContain('<ActivitySolutionPanel')
    expect(reader).toContain('<ActivityAttachmentPanel')
    expect(reader).toContain('downloadTrainingProblemFile')
    expect(read('./ui/TrainingSessionWorkspace.tsx')).toContain('key={selected.id}')
    expect(matrix).toContain('未提交')
    expect(matrix).toContain('评测中')
    expect(matrix).toContain('沿用 · 本阶段')
    expect(matrix).toContain('getTrainingProblemNonSubmitters')
    expect(matrix).not.toContain('noSubmissionUsers')
  })

  it('binds focus to a group or the current-stage group intersection', () => {
    const workspace = read('./ui/TrainingSessionWorkspace.tsx')
    expect(workspace).toContain('本阶段全部分组')
    expect(workspace).toContain('本阶段各组没有共同题目，请选择一个分组进行聚焦。')
    expect(workspace).toContain("targetType: focusScope")
    expect(workspace).toContain("targetType: 'GROUP'")
    expect(workspace).toContain('将影响 {focusAffectedCount} 名已确认且仍有训练访问权的学生')
  })
})
