import fs from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (path: string) => fs.readFileSync(new URL(path, import.meta.url), 'utf8')

describe('训练课堂教师工作区', () => {
  it('uses one stage and group scope for both problem content and progress', () => {
    const workspace = read('./ui/TrainingSessionWorkspace.tsx')
    expect(workspace).toContain('正在查看：')
    expect(workspace).toContain('aria-label="查看分组"')
    expect(workspace).toContain('题目')
    expect(workspace).toContain('排名与进度')
    expect(workspace).toContain('<TrainingProblemReader')
    expect(workspace).toContain('<TrainingProgressMatrix')
    expect(workspace).not.toContain('课堂概览')
    expect(workspace).not.toContain('聚焦题目（全体）')
  })

  it('renders complete snapshot content and explicit matrix states', () => {
    const reader = read('./ui/TrainingProblemReader.tsx')
    const matrix = read('./ui/TrainingProgressMatrix.tsx')
    expect(reader).toContain('选择题面版本')
    expect(reader).toContain('选择题解版本')
    expect(reader).toContain('附件')
    expect(reader).toContain('<MarkdownRenderer')
    expect(reader).toContain('trainingProblemFileUrl')
    expect(reader).toContain('downloadTrainingProblemFile')
    expect(read('./ui/TrainingSessionWorkspace.tsx')).toContain('key={selected.id}')
    expect(matrix).toContain('未提交')
    expect(matrix).toContain('评测中')
    expect(matrix).toContain('计分沿用此前提交')
    expect(matrix).toContain('本阶段未提交')
    expect(matrix).toContain('查看本阶段未提交名单')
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
