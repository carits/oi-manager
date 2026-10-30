import fs from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('assignment productization contract', () => {
  const workspace = fs.readFileSync(new URL('./ui/AssignmentWorkspace.tsx', import.meta.url), 'utf8')

  it('uses explicit draft section saves with advanced settings kept optional', () => {
    expect(workspace).toContain('保存基本信息</Button>')
    expect(workspace).toContain('保存草稿</Button>')
    expect(workspace).toContain('saveAllDraft')
    expect(workspace).toContain('保存并检查</Button>')
    expect(workspace).toContain('assignmentValidationMessage(issue)')
    expect(workspace).toContain('保存题目</Button>')
    expect(workspace).toContain('保存学生名单</Button>')
    expect(workspace).toContain('saveBasicsChecked')
    expect(workspace).toContain('saveProblemsChecked')
    expect(workspace).toContain('saveRosterChecked')
    expect(workspace).toContain('展开高级设置')
    expect(workspace).toContain('发布后立即可见')
  })

  it('keeps close time visible and linked to due time when late work is disabled', () => {
    expect(workspace).toContain('关闭时间自动等于截止时间')
    expect(workspace).toContain("if (latePolicy === 'DISALLOW') setCloseAt(event.target.value)")
    expect(workspace).toContain("closeAt: localDateTimeToIso(latePolicy === 'DISALLOW' ? dueAt : closeAt)")
  })

  it('shows who assigned the work in both list cards and the workspace header', () => {
    const list = fs.readFileSync(new URL('./ui/AssignmentListPage.tsx', import.meta.url), 'utf8')
    expect(list).toContain('布置人：{item.creator.displayName}')
    expect(list).toContain('编辑题目')
    expect(list).toContain('item.problemsEditable')
    expect(workspace).toContain('布置人：{assignment.creator.displayName}')
  })

  it('edits problem references as one replaceable table without restoring step navigation', () => {
    expect(workspace).toContain('ProblemListEditor')
    expect(workspace).toContain('onReplace={replaceProblems}')
    expect(workspace).not.toContain('designStep')
    expect(workspace).not.toContain('saveCurrentStep')
    expect(workspace).not.toContain('changeStep')
    expect(workspace).not.toContain('作业设计步骤')
    expect(workspace).not.toContain('点击“下一步”')
    expect(workspace).not.toContain('当前步骤已自动保存')
  })

  it('allows active assignments to edit problems while reusing the shared reader', () => {
    const activeEditor = fs.readFileSync(new URL('./ui/ActiveAssignmentProblemEditor.tsx', import.meta.url), 'utf8')
    const reader = fs.readFileSync(new URL('./ui/AssignmentProblemWorkspace.tsx', import.meta.url), 'utf8')
    expect(workspace).toContain('AssignmentProblemCatalog')
    expect(workspace).toContain('ActiveAssignmentProblemEditor')
    expect(workspace).toContain('problemsEditable')
    expect(workspace).toContain("'CLOSED', 'REVIEWING', 'RELEASED'")
    expect(workspace).toContain('编辑题目')
    expect(reader).toContain('ActivityProblemReader')
    expect(workspace).toContain('ActivityContentTabs')
    expect(workspace).toContain('materialsLabel="作业资料"')
    expect(workspace).not.toContain('题目已固定')
    expect(workspace).not.toContain('不能再添加、删除或调整')
    expect(workspace).toContain('只能添加已发布且具备正式评测数据的题目')
    expect(workspace).toContain('成绩已经公布；仍可修订题目清单')
    expect(workspace).toContain('String(problem.Problem.id) === reference.problem.id')
    expect(activeEditor).toContain('ProblemListEditor')
    expect(activeEditor).not.toContain('ProblemReferenceSelector')
  })

  it('keeps problem rows compact and opens the title directly', () => {
    const editor = fs.readFileSync(new URL('../problem-selection/ui/ProblemListEditor.tsx', import.meta.url), 'utf8')
    const catalog = fs.readFileSync(new URL('./ui/AssignmentProblemCatalog.tsx', import.meta.url), 'utf8')
    expect(editor).toContain('activityProblemLabel(index)')
    expect(editor).not.toContain('✓ 已发布')
    expect(catalog).toContain('className={styles.problemLinkButton}')
    expect(catalog).not.toContain('查看题目</Button>')
    expect(fs.readFileSync(new URL('./ui/ActiveAssignmentProblemEditor.tsx', import.meta.url), 'utf8')).toContain('showBatchEdit={false}')
    expect(workspace).toContain("problemEditorOpen ? '取消编辑'")
  })

  it('submits the displayed correction target and narrows filtered matrix columns', () => {
    expect(workspace).toContain('setCorrectionRequiredScore(assignment.Problems.find(problem => Number(problem.id) === cell.assignmentProblemId)?.targetScore || 0)')
    expect(workspace).toContain('requiredScore: correctionRequiredScore')
    expect(workspace).toContain('const matrixProblems = problemFilter')
    expect(workspace).toContain('matrixProblems.map(problem =>')
  })

  it('renders an explicit student-by-problem matrix and manual completion action', () => {
    expect(workspace).toContain('学生完成情况</TableCaption>')
    expect(workspace).toContain('className={styles.matrixSticky}')
    expect(workspace).toContain('label: \'完成情况\'')
    expect(workspace).toContain("useState<'submitted' | 'unsubmitted' | 'all'>('all')")
    expect(workspace).toContain('batchMode && !readOnly')
    expect(workspace).toContain('UserAvatar')
    expect(workspace).toContain('SubmissionDetailModal')
    expect(workspace).not.toContain('title="作业控制"')
    expect(workspace).not.toContain('进入批改')
    expect(workspace).toContain('等待学生首次提交后')
    expect(workspace).toContain('manualCompletionVersion')
    expect(workspace).toContain('撤销确认')
  })

  it('uses the shared code editor and gives the student a next action', () => {
    expect(workspace).toContain('<SubmissionCodeDialog')
    expect(workspace).toContain('title="待完成"')
    expect(workspace).toContain('待订正')
    expect(workspace).toContain('statementsSnapshot')
    expect(workspace).toContain('<AssignmentProblemWorkspace')
    expect(workspace).toContain('提交代码')
    expect(workspace).toContain('源码草稿会保留')
    expect(workspace).toContain("toast.success('提交成功，评测详情已打开')")
    expect(workspace).toContain('setSubmissionDetailId(result.data.id)')
    expect(workspace).toContain('onClose={() => setSubmissionDetailId(null)}')
    expect(workspace).not.toContain('clearSubmissionDraft')
    expect(workspace).not.toContain("setCode('')")
  })
})
