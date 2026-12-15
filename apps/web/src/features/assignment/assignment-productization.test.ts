import fs from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('assignment practice v1 contract', () => {
  const workspace = fs.readFileSync(new URL('./ui/AssignmentWorkspace.tsx', import.meta.url), 'utf8')
  const editor = fs.readFileSync(new URL('./ui/AssignmentEditorModal.tsx', import.meta.url), 'utf8')
  const list = fs.readFileSync(new URL('./ui/AssignmentListPage.tsx', import.meta.url), 'utf8')

  it('uses one modal editor with direct publishing at creation', () => {
    expect(editor).toContain('<FormDialog')
    expect(editor).not.toContain('保存并发布')
    expect(editor).toContain('deadlineAt')
    expect(editor).toContain('updateAssignmentEditor')
    expect(editor).not.toContain('publishAssignment')
    expect(editor).toContain('StudentPicker')
    expect(editor).toContain('ProblemListEditor')
    expect(workspace).toContain('AssignmentEditorPanel')
  })

  it('keeps the student journey on the shared activity reader', () => {
    expect(workspace).toContain('<AssignmentProblemWorkspace')
    expect(workspace).toContain('<SubmissionCodeDialog')
    expect(workspace).toContain('提交代码')
    expect(workspace).toContain('draftKey=')
    expect(workspace).toContain("toast.success('提交成功，评测详情已打开')")
    expect(workspace).not.toContain('评测提交中…')
    expect(workspace).not.toContain('提交中…')
    expect(workspace).not.toContain('查看本题提交')
  })

  it('does not expose legacy correction and score operations', () => {
    expect(workspace).not.toContain('布置订正')
    expect(workspace).not.toContain('人工调分')
    expect(workspace).not.toContain('保存并检查')
    expect(workspace).not.toContain('发布成绩')
  })

  it('uses the shared list card and hides outer edit links', () => {
    expect(list).toContain('ActivityListCard')
    expect(list).toContain('router.push(`${base}/${item.id}`)')
    expect(list).toContain('router.replace(`${base}/${item.id}`)')
    expect(list).not.toContain('?edit=assignment')
    expect(list).toContain('&personal=1')
    expect(list).not.toContain('assignments.filter(')
    expect(workspace.match(/<AssignmentEditorPanel\b/g)).toHaveLength(1)
    expect(workspace).toContain('const editOpen = canEditAssignment && editRequested')
    expect(workspace).toContain("next.delete('edit')")
    expect(list).not.toContain('编辑</Button>')
    expect(workspace).toContain('学生完成情况</TableCaption>')
    expect(workspace).toContain('ActivityContentTabs')
    expect(workspace).toContain('materialsLabel="作业资料"')
  })

  it('keeps matrix filtering, details and submission records available', () => {
    expect(workspace).toContain('const matrixProblems = problemFilter')
    expect(workspace).toContain('matrixProblems.map(problem =>')
    expect(workspace).toContain('SubmissionDetailModal')
    expect(workspace).toContain('查看提交 #')
    expect(list).toContain('参与人数')
  })
})