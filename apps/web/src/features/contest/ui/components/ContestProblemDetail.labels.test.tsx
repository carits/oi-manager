import type { ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ContestProblemDetail } from './ContestProblemDetail'

vi.mock('@/features/activity-content', () => ({ ActivityProblemReader: () => null }))
vi.mock('@/components/ui/MarkdownRenderer', () => ({ MarkdownRenderer: () => null }))
vi.mock('./ContestHackSyncAction', () => ({ ContestHackSyncAction: () => null }))
vi.mock('./ContestProblemFiles', () => ({ ContestProblemFiles: () => null }))

function render(type: 'contest' | 'homework', mode: 'edit' | 'preview' | 'split' = 'edit') {
  const props: ComponentProps<typeof ContestProblemDetail> = {
    problems: [], selectedProblemId: null, setSelectedProblemId: vi.fn(),
    problemDetail: null, problemDetailState: { state: 'pending' }, retryProblemDetail: vi.fn(),
    selectedStatementId: null, setSelectedStatementId: vi.fn(),
    contest: {
      id: 1, teamId: null, title: '编辑验收', description: null, type, format: 'oi',
      startTime: '2026-10-25T00:00:00Z', endTime: '2026-10-26T00:00:00Z', status: 'ongoing',
      createdBy: '1', problemIdVisible: false, solutionVisible: false,
      includeAdminInRanking: false, problemCount: 0, isAdmin: false,
    },
    noteContent: '未保存的思路', setNoteContent: vi.fn(), noteSaving: false,
    noteLastSaved: null, noteEditMode: mode, setNoteEditMode: vi.fn(),
    recordContent: '未保存的比赛记录', setRecordContent: vi.fn(), recordSaving: false,
    recordLastSaved: null, recordEditMode: mode, setRecordEditMode: vi.fn(),
    editModeActive: true, setEditModeActive: vi.fn(), trainingStatus: 'ongoing',
    onSubmitClick: vi.fn(), onManageContentClick: vi.fn(), onConfigureIo: vi.fn(), onEditStatement: vi.fn(),
    saveNoteNow: vi.fn(), saveRecordNow: vi.fn(),
  }
  return renderToStaticMarkup(<ContestProblemDetail {...props} />)
}

describe('活动记录编辑区名称', () => {
  it('比赛记录具有名称且保留用户内容和保存动作', () => {
    const html = render('contest')
    expect(html).toContain('aria-label="比赛记录"')
    expect(html).toContain('未保存的比赛记录')
    expect(html).toContain('保存')
    expect(html).not.toContain('未保存的思路')
  })

  it('思路编辑分支具有独立名称，不复用比赛记录名称', () => {
    const html = render('homework')
    expect(html).toContain('aria-label="解题思路"')
    expect(html).toContain('未保存的思路')
    expect(html).not.toContain('aria-label="比赛记录"')
  })

  it('分栏模式保留字段名称，纯预览不渲染编辑控件', () => {
    expect(render('contest', 'split')).toContain('aria-label="比赛记录"')
    expect(render('homework', 'split')).toContain('aria-label="解题思路"')
    expect(render('contest', 'preview')).not.toContain('aria-label="比赛记录"')
    expect(render('homework', 'preview')).not.toContain('aria-label="解题思路"')
  })
})
