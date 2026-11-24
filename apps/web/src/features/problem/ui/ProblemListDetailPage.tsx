'use client'
import { formatProblemDifficulty, type TeamSummary } from '@oi-manager/contracts'
import { difficultyColorStyle } from '../model/problemDifficultyColors'
import { listTeams } from '@/features/team/api/teamApi'
import { LoadError } from '@/components/ui/LoadError'

import { publicErrorMessage } from '@/lib/humanErrors'
import { ContextualLearningTags } from './ContextualLearningTags'
import React, { useState, useEffect, useCallback, useRef } from 'react'
import { TableRoot, TableHead, TableBody, TableRow, TableHeaderCell, TableCell } from '@/components/ui/TablePrimitives'
import unifiedStyles from './ProblemListDetailPage.unified.module.css'
import { Checkbox, Input, Select, Textarea } from '@/components/ui/FormControls'
import { FormField } from '@/components/ui/FormField'
import Link from 'next/link'
import dynamic from 'next/dynamic'
import { usePathname, useRouter, useParams, useSearchParams } from 'next/navigation'
import { useAuth } from '@/features/auth'
import { currentWorkspacePrefix, isPersonalPath } from '@/lib/workspacePath'
import { DetailDialog, FormDialog } from '@/components/ui/Dialogs'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import apiClient from '@/lib/apiClient'
import { useToast } from '@/components/ui/Toast'
import { OJ_PLATFORMS_NO_ALL, ojPlatformDisplayName } from '@/lib/oj-platforms'
import { getAssetUrl } from '@/lib/assets'
import { Edit3, Send, Share2 } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Empty } from '@/components/ui/Empty'
import { ProblemListEditor, ProblemReferenceLink, ProblemReferenceSelector, type SelectedCanonicalProblem, type SelectedProblemReference } from '@/features/problem-selection'
import { getProblemReadiness } from '@/features/problem-selection/api/problemSelectionApi'
import { createProblemListAssignment, getProblemListDetail, getProblemListEntryProblem, preflightProblemListAssignment } from '@/features/problem-selection/api/problemListApi'
import type { ProblemReadinessSummary } from '@/features/problem-selection'

const avatarStyle = (avatar?: string | null): React.CSSProperties => ({
  '--problem-list-avatar': avatar ? `url(${getAssetUrl(avatar)})` : 'none',
} as React.CSSProperties)
import { PageFrame } from '@/components/ui/PageFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import { SkeletonRegion } from '@/components/ui/AsyncRegion'
import { Toolbar, ToolbarGroup } from '@/components/ui/Toolbar'
import styles from './ProblemListDetail.module.css'

const MarkdownRenderer = dynamic(
  () => import('@/components/ui/MarkdownRenderer').then(module => module.MarkdownRenderer),
  { loading: () => <SkeletonRegion rows={4} label="题面正在排版" /> },
)

// ==================== 类型定义 ====================

export interface EntryInfo {
  id: string
  sectionId: string
  problemId: string
  sortOrder: number
  alias: string | null
  notes: string | null
  ojName: string | null
  Problem: {
    id: string
    platform: string
    problemId: string
    title: string
    difficulty: string | null
    ojBindings: string | null
  }
}

export interface SectionInfo {
  id: string
  problemListId: string
  title: string
  sortOrder: number
  Entries: EntryInfo[]
}

export interface ShareInfo {
  id: string
  targetType: string
  targetId: string
  permission: string
  targetName: string
  targetAvatar: string | null
  targetUsername: string
}

export interface ListDetail {
  id: string
  title: string
  description: string | null
  ownerId: string
  visibility: string
  updatedAt: string
  Sections: SectionInfo[]
  Shares: ShareInfo[]
  _permission: string
}

interface ContextProblem {
  id: string
  title: string
  difficulty: string | null
  timeLimit: number | null
  memoryLimit: number | null
  description: string | null
  statementPdfUrl: string | null
  statements: Array<{ id: string; format: string; language: string | null; content: string | null; fileUrl: string | null }>
  attachments: Array<{ id: string; fileName: string; fileSize: number; description: string | null; fileUrl: string | null }>
}

interface OjBindingSummary { platform?: string }
interface ProblemListWire extends Partial<ListDetail> {
  sections?: SectionInfo[]
  ProblemListSection?: Array<Partial<SectionInfo> & { ProblemListEntry?: EntryInfo[] }>
  shares?: ShareInfo[]
  ProblemListShare?: ShareInfo[]
}

const errorMessage = (error: unknown, fallback: string) => publicErrorMessage(error, fallback)

// ==================== 工具函数 ====================

function getOjPlatformLabel(ojBindings: string | null, ojName?: string | null): string {
  // 优先使用条目存储的 ojName
  if (ojName) {
    const found = OJ_PLATFORMS_NO_ALL.find(oj => oj.value === ojName)
    return found?.label || ojPlatformDisplayName(ojName)
  }
  if (!ojBindings) return '-'
  try {
    const bindings: unknown = JSON.parse(ojBindings)
    if (Array.isArray(bindings) && bindings.length > 0) {
      return bindings.map((value: unknown) => {
        const binding = typeof value === 'object' && value !== null ? value as OjBindingSummary : {}
        const found = OJ_PLATFORMS_NO_ALL.find(oj => oj.value === binding.platform)
        return found?.label || ojPlatformDisplayName(binding.platform)
      }).join(', ')
    }
  } catch { /* skip */ }
  return '-'
}

// ==================== 新行类型 ====================

interface NewRow {
  id: string
  sectionId: string
  problem: SelectedCanonicalProblem
  alias: string
  notes: string
  saving: boolean
}

function problemReferencesForSection(section: SectionInfo): SelectedProblemReference[] {
  return section.Entries.map(entry => ({
    problem: {
      id: String(entry.Problem.id || entry.problemId),
      platform: entry.Problem.platform,
      problemId: entry.Problem.problemId,
      title: entry.Problem.title,
      difficulty: entry.Problem.difficulty,
    },
    alias: entry.alias || undefined,
  }))
}

let tempIdCounter = 0

// ==================== 主组件 ====================

interface ProblemListDetailPageProps {
  listIdOverride?: string
}

export default function ProblemListDetailPage({ listIdOverride }: ProblemListDetailPageProps = {}) {
  const router = useRouter()
  const params = useParams()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const { user } = useAuth()
  const listId = listIdOverride || (params.id as string)
  const pathPrefix = currentWorkspacePrefix(pathname, user?.accountRole === 'platform_admin' ? '/platform-admin' : '/personal')
  const requestedReturn = searchParams.get('returnTo')
  const listReturnHref = requestedReturn?.startsWith(`${pathPrefix}/problem-lists`) ? requestedReturn : `${pathPrefix}/problem-lists`
  const problemHref = (problemId: string) => `${pathPrefix}/problems/${problemId}?returnTo=${encodeURIComponent(pathname + (searchParams.size ? `?${searchParams}` : ''))}`

  const [detail, setDetail] = useState<ListDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const toast = useToast()
  const [showSharePanel, setShowSharePanel] = useState(false)
  const [sectionProblemDrafts, setSectionProblemDrafts] = useState<Record<string, SelectedProblemReference[]>>({})
  const [savingSectionProblems, setSavingSectionProblems] = useState<string | null>(null)

  const [newRows, setNewRows] = useState<NewRow[]>([])
  const [deleteEntryConfirm, setDeleteEntryConfirm] = useState<string | null>(null)
  const [deleteSectionConfirm, setDeleteSectionConfirm] = useState<string | null>(null)

  const [editingEntry, setEditingEntry] = useState<string | null>(null)
  const [editNotes, setEditNotes] = useState('')

  const [editingSection, setEditingSection] = useState<string | null>(null)
  const [sectionTitleDraft, setSectionTitleDraft] = useState('')

  const [newSectionTitle, setNewSectionTitle] = useState('')
  const [showNewSection, setShowNewSection] = useState(false)

  const [editingTitle, setEditingTitle] = useState(false)
  const [titleDraft, setTitleDraft] = useState('')

  const [readinessByProblem, setReadinessByProblem] = useState<Record<string, ProblemReadinessSummary>>({})
  const [showPublishModal, setShowPublishModal] = useState(false)
  const [contextEntryId, setContextEntryId] = useState<string | null>(null)
  const [contextProblem, setContextProblem] = useState<ContextProblem | null>(null)
  const [contextLoading, setContextLoading] = useState(false)
  const [contextError, setContextError] = useState<string | null>(null)

  const canEdit = detail?._permission === 'admin' || detail?._permission === 'edit'
  const isAdmin = detail?._permission === 'admin'
  const isStudentView = user?.organizationRole === 'student' && !isPersonalPath(pathname)

  const fetchDetail = useCallback(async () => {
    setLoading(true)
    try {
      const res = await getProblemListDetail<ProblemListWire>(listId)
      if (res.success && res.data) {
        const data = res.data
        const sections = data.Sections || data.sections || data.ProblemListSection || []
        const normalizedSections = sections.map(s => ({
          ...s,
          Entries: s.Entries || ('ProblemListEntry' in s ? s.ProblemListEntry : undefined) || [],
        } as SectionInfo))
        setDetail({
          ...(data as ListDetail),
          Sections: normalizedSections,
          Shares: data.Shares || data.shares || data.ProblemListShare || [],
        })
        setSectionProblemDrafts(Object.fromEntries(normalizedSections.map(section => [section.id, problemReferencesForSection(section)])))
        const ids = normalizedSections.flatMap(section => section.Entries).map(entry => Number(entry.problemId)).filter(Number.isSafeInteger)
        if (ids.length) {
          const readiness = await getProblemReadiness({ problemIds: [...new Set(ids)], purpose: 'teaching' })
          if (readiness.ok) setReadinessByProblem(Object.fromEntries(readiness.data.items.map(item => [String(item.problemId), item])))
        }
      }
    } catch (e) {
      console.error('Failed', e)
    } finally {
      setLoading(false)
    }
  }, [listId])

  useEffect(() => { void fetchDetail() }, [fetchDetail])

  const replaceSectionProblems = (sectionId: string, references: SelectedProblemReference[]) => {
    setSectionProblemDrafts(current => ({ ...current, [sectionId]: references }))
    return { acceptedIds: references.map(reference => reference.problem.id) }
  }

  const saveSectionProblems = async (sectionId: string) => {
    if (!detail || savingSectionProblems) return
    const section = detail.Sections.find(item => item.id === sectionId)
    const references = sectionProblemDrafts[sectionId] || []
    if (!section) return
    setSavingSectionProblems(sectionId)
    try {
      const existingByProblem = new Map(section.Entries.map(entry => [String(entry.Problem.id || entry.problemId), entry]))
      const nextIds = new Set(references.map(reference => reference.problem.id))
      for (const entry of section.Entries) {
        const key = String(entry.Problem.id || entry.problemId)
        if (!nextIds.has(key)) {
          const response = await apiClient.delete(`/api/problem-lists/entries/${entry.id}`)
          if (!response.success) throw new Error('题目删除失败')
        }
      }

      const entryIds = new Map<string, string>()
      for (const reference of references) {
        const existing = existingByProblem.get(reference.problem.id)
        if (existing) {
          entryIds.set(reference.problem.id, existing.id)
          if ((existing.alias || '') !== (reference.alias || '')) {
            const response = await apiClient.put(`/api/problem-lists/entries/${existing.id}`, {
              alias: reference.alias?.trim() || null,
            })
            if (!response.success) throw new Error('题目别名保存失败')
          }
          continue
        }
        const response = await apiClient.post<{ id?: string }>(`/api/problem-lists/sections/${sectionId}/entries/single`, {
          platform: reference.problem.platform,
          problemId: reference.problem.problemId,
          alias: reference.alias?.trim() || null,
          notes: null,
          canonicalProblemId: reference.problem.id,
        })
        if (!response.success || !response.data?.id) throw new Error('题目保存失败')
        entryIds.set(reference.problem.id, response.data.id)
      }

      const orderedEntryIds = references.map(reference => entryIds.get(reference.problem.id)).filter((id): id is string => Boolean(id))
      if (orderedEntryIds.length === references.length && orderedEntryIds.length > 1) {
        const response = await apiClient.put(`/api/problem-lists/sections/${sectionId}/entries/reorder`, { entryIds: orderedEntryIds })
        if (!response.success) throw new Error('题目顺序保存失败')
      }
      await fetchDetail()
      toast.success('题目列表已保存')
    } catch (error) {
      toast.error(errorMessage(error, '题目列表保存失败'))
    } finally {
      setSavingSectionProblems(null)
    }
  }

  // ---------- 新行操作 ----------

  const addResolvedRows = (sectionId: string, references: SelectedProblemReference[]) => {
    setNewRows(current => [...current, ...references.map(({ problem, alias }) => ({
      id: `temp-${++tempIdCounter}`,
      sectionId,
      problem,
      alias: alias || '',
      notes: '',
      saving: false,
    }))])
  }

  const updateNewRow = (rowId: string, updates: Partial<NewRow>) => {
    setNewRows(prev => prev.map(r => r.id === rowId ? { ...r, ...updates } : r))
  }

  const removeNewRow = (rowId: string) => {
    setNewRows(prev => prev.filter(r => r.id !== rowId))
  }

  /** 批量保存某章节所有已解析的新行 */
  const saveAllSectionRows = async (sectionId: string) => {
    const rowsToSave = newRows.filter(r => r.sectionId === sectionId && !r.saving)
    if (rowsToSave.length === 0) return

    // 标记所有行为 saving
    for (const row of rowsToSave) {
      updateNewRow(row.id, { saving: true })
    }

    let saved = 0
    for (const row of rowsToSave) {
      try {
        const body: { platform: string; problemId: string; alias: string | null; notes: string | null; canonicalProblemId: string } = {
          platform: row.problem.platform,
          problemId: row.problem.problemId,
          alias: row.alias.trim() || null,
          notes: row.notes.trim() || null,
          canonicalProblemId: row.problem.id,
        }
        const res = await apiClient.post(`/api/problem-lists/sections/${row.sectionId}/entries/single`, body)
        if (res.success || res.status === 409) {
          removeNewRow(row.id)
          saved++
        } else {
          updateNewRow(row.id, { saving: false })
        }
      } catch {
        updateNewRow(row.id, { saving: false })
      }
    }

    if (saved > 0) fetchDetail()
  }

  // ---------- 已有条目操作 ----------

  const handleDeleteEntry = async (entryId: string) => {
    await apiClient.delete(`/api/problem-lists/entries/${entryId}`)
    setDeleteEntryConfirm(null)
    fetchDetail()
  }

  const handleUpdateEntry = async (entryId: string, data: { alias?: string | null; notes?: string | null }) => {
    const res = await apiClient.put(`/api/problem-lists/entries/${entryId}`, {
      ...data,
      expectedUpdatedAt: detail?.updatedAt,
    })
    if (res.status === 409) {
      toast.warning('题单已被其他人修改，已自动刷新')
      fetchDetail()
      return
    }
    setEditingEntry(null)
    fetchDetail()
  }

  const handleMoveEntry = async (sectionId: string, entryId: string, direction: 'up' | 'down') => {
    if (!detail) return
    const section = detail.Sections.find(s => s.id === sectionId)
    if (!section) return
    const entries = section.Entries
    const idx = entries.findIndex(e => e.id === entryId)
    if (idx < 0) return
    if (direction === 'up' && idx === 0) return
    if (direction === 'down' && idx === entries.length - 1) return
    const newOrder = [...entries]
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1
    ;[newOrder[idx], newOrder[swapIdx]] = [newOrder[swapIdx], newOrder[idx]]
    await apiClient.put(`/api/problem-lists/sections/${sectionId}/entries/reorder`, { entryIds: newOrder.map(e => e.id) })
    fetchDetail()
  }

  // ---------- 章节操作 ----------

  const handleAddSection = async () => {
    if (!newSectionTitle.trim()) return
    await apiClient.post(`/api/problem-lists/${listId}/sections`, { title: newSectionTitle.trim() })
    setNewSectionTitle('')
    setShowNewSection(false)
    fetchDetail()
  }

  const handleRenameSection = async (sectionId: string) => {
    if (!sectionTitleDraft.trim()) return
    const res = await apiClient.put(`/api/problem-lists/sections/${sectionId}`, {
      title: sectionTitleDraft.trim(),
      expectedUpdatedAt: detail?.updatedAt,
    })
    if (res.status === 409) {
      toast.warning('题单已被其他人修改，已自动刷新')
      fetchDetail()
      return
    }
    setEditingSection(null)
    fetchDetail()
  }

  const handleDeleteSection = async (sectionId: string) => {
    await apiClient.delete(`/api/problem-lists/sections/${sectionId}`)
    setDeleteSectionConfirm(null)
    fetchDetail()
  }

  // ---------- 标题编辑 ----------

  const handleSaveTitle = async () => {
    if (!titleDraft.trim()) return
    const res = await apiClient.put(`/api/problem-lists/${listId}`, {
      title: titleDraft.trim(),
      expectedUpdatedAt: detail?.updatedAt,
    })
    if (res.status === 409) {
      toast.warning('题单已被其他人修改，已自动刷新')
      fetchDetail()
      return
    }
    setEditingTitle(false)
    fetchDetail()
  }

  const totalEntries = detail?.Sections.reduce((sum, s) => sum + s.Entries.length, 0) || 0

  const openContextProblem = async (entryId: string) => {
    setContextEntryId(entryId)
    setContextProblem(null)
    setContextError(null)
    setContextLoading(true)
    try {
      const response = await getProblemListEntryProblem<ContextProblem>(listId, entryId)
      if (response.success && response.data) setContextProblem(response.data)
      else { console.error('Problem context response:', response); setContextError('题面暂时不可用') }
    } catch (error: unknown) {
      setContextError(errorMessage(error, '题面暂时不可用'))
    } finally {
      setContextLoading(false)
    }
  }

  const closeContextProblem = () => {
    setContextEntryId(null)
    setContextProblem(null)
    setContextError(null)
  }

  // ==================== 渲染 ====================

  if (loading) return <PageFrame width="workbench"><PageHeader title="题单详情" breadcrumbs={[{ label: '题单', href: `${pathPrefix}/problem-lists` }, { label: '详情' }]} /><SkeletonRegion rows={7} label="题单详情正在准备" /></PageFrame>
  if (!detail) return <PageFrame><PageHeader title="题单详情" breadcrumbs={[{ label: '题单', href: `${pathPrefix}/problem-lists` }, { label: '详情' }]} /><Empty title="题单不存在或无权访问" description="题单可能已删除，或当前账号没有查看权限。" /></PageFrame>

  return (
    <>
      <PageFrame width="workbench">
        <PageHeader
          title={detail.title}
          description={detail.description || `${detail.Sections.length} 个章节，共 ${totalEntries} 题`}
          breadcrumbs={[{ label: '题单', href: listReturnHref }, { label: detail.title }]}
          actions={canEdit && !isStudentView ? <><Button variant="secondary" icon={<Edit3 size={16} />} onClick={() => { setEditingTitle(true); setTitleDraft(detail.title) }}>编辑标题</Button>{isAdmin && <Button variant="secondary" icon={<Share2 size={16} />} onClick={() => setShowSharePanel(true)}>权限</Button>}{isAdmin && <Button icon={<Send size={16} />} onClick={() => setShowPublishModal(true)}>创建作业草稿</Button>}</> : undefined}
        />
        {Object.keys(readinessByProblem).length > 0 && (() => {
          const values = Object.values(readinessByProblem)
          const readyCount = values.filter(item => item.status === 'ready').length
          const pendingCount = values.filter(item => item.status === 'pending').length
          return <div role="status" aria-live="polite">教学可用性：可用于教学 {readyCount} 题 · 待准备 {pendingCount} 题 · 暂不可用 {values.length - readyCount - pendingCount} 题</div>
        })()}
        {editingTitle && (
          <Toolbar>
            <ToolbarGroup className={unifiedStyles.u1}><label htmlFor="problem-list-title">题单标题</label><Input id="problem-list-title" type="text" value={titleDraft} onChange={event => setTitleDraft(event.target.value)} onKeyDown={event => event.key === 'Enter' && handleSaveTitle()} autoFocus className={unifiedStyles.u2} /></ToolbarGroup>
            <ToolbarGroup><Button variant="secondary" onClick={() => setEditingTitle(false)}>取消</Button><Button onClick={handleSaveTitle}>保存</Button></ToolbarGroup>
          </Toolbar>
        )}

          {/* 章节列表 */}
          {detail.Sections.map((section) => {
            const sectionNewRows = newRows.filter(r => r.sectionId === section.id)
            const sectionProblemCount = (sectionProblemDrafts[section.id] || problemReferencesForSection(section)).length
            return (
              <div key={section.id} className={unifiedStyles.u3}>
                {/* 章节标题 */}
                <div className={unifiedStyles.u4}>
                  {editingSection === section.id ? (
                    <div className={unifiedStyles.u5}>
                      <Input type="text" value={sectionTitleDraft} onChange={e => setSectionTitleDraft(e.target.value)} onKeyDown={e => e.key === 'Enter' && handleRenameSection(section.id)} autoFocus
                        className={unifiedStyles.u6}
                      />
                      <Button variant="ghost" onClick={() => handleRenameSection(section.id)} className={unifiedStyles.u7}>保存</Button>
                      <Button variant="ghost" onClick={() => setEditingSection(null)} className={unifiedStyles.u8}>取消</Button>
                    </div>
                  ) : (
                    <>
                      <h2 onClick={() => { if (canEdit && !isStudentView) { setEditingSection(section.id); setSectionTitleDraft(section.title) } }}
                        className={unifiedStyles.sectionTitle} data-editable={canEdit && !isStudentView}>
                        {section.title}
                      </h2>
                      <span className={unifiedStyles.u9}>({sectionProblemCount} 题)</span>
                    </>
                  )}
                  {canEdit && !isStudentView && editingSection !== section.id && (
                    <div className={unifiedStyles.u10}>
                      {detail.Sections.length > 1 && (
                        <Button variant="ghost" onClick={() => setDeleteSectionConfirm(section.id)} className={unifiedStyles.u11} title="删除章节">✕</Button>
                      )}
                    </div>
                  )}
                </div>

                {canEdit && !isStudentView ? <div className={unifiedStyles.u12}>
                  <ProblemListEditor
                    references={sectionProblemDrafts[section.id] || problemReferencesForSection(section)}
                    onReplace={references => replaceSectionProblems(section.id, references)}
                    contextKey={`problem-list-section:${section.id}`}
                    dataRequirement="none"
                    aliasLabel="别名"
                    emptyText="本章节还没有题目"
                  />
                  <div className={unifiedStyles.u49}>
                    <Button variant="primary" loading={savingSectionProblems === section.id} disabled={savingSectionProblems !== null} onClick={() => void saveSectionProblems(section.id)}>
                      保存题目列表
                    </Button>
                    <span className={unifiedStyles.u9}>修改会在点击保存后写入题单。</span>
                  </div>
                </div> : <>
                {/* 题目表格 */}
                {(section.Entries.length > 0 || sectionNewRows.length > 0) ? (
                  <div className={unifiedStyles.u12}>
                    <TableRoot className={unifiedStyles.u13}>
                      <colgroup>
                        <col className={unifiedStyles.u14} />
                        {!isStudentView && <col className={unifiedStyles.u15} />}
                        {!isStudentView && <col className={unifiedStyles.u16} />}
                        <col />
                        {!isStudentView && <col className={unifiedStyles.u17} />}
                        {canEdit && !isStudentView && <col className={unifiedStyles.u18} />}
                      </colgroup>
                      <TableHead>
                        <TableRow className={unifiedStyles.u19}>
                          <TableHeaderCell className={unifiedStyles.u20}>#</TableHeaderCell>
                          {!isStudentView && <TableHeaderCell className={unifiedStyles.u21}>OJ</TableHeaderCell>}
                          {!isStudentView && <TableHeaderCell className={unifiedStyles.u21}>题号</TableHeaderCell>}
                          <TableHeaderCell className={unifiedStyles.u21}>标题</TableHeaderCell>
                          {!isStudentView && <TableHeaderCell className={unifiedStyles.u21}>备注</TableHeaderCell>}
                          {canEdit && !isStudentView && <TableHeaderCell className={unifiedStyles.u20}>操作</TableHeaderCell>}
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {section.Entries.map((entry, idx) => (
                          <TableRow key={entry.id} className={unifiedStyles.u22}>
                            <TableCell className={unifiedStyles.u23}>{idx + 1}</TableCell>
                            {!isStudentView && <TableCell className={unifiedStyles.u24}>{getOjPlatformLabel(entry.Problem.ojBindings, entry.ojName)}</TableCell>}
                            {!isStudentView && <TableCell className={unifiedStyles.u25}>
                              <Link href={problemHref(entry.problemId)} className={unifiedStyles.u26}>
                                {entry.Problem.problemId}
                              </Link>
                            </TableCell>}
                            <TableCell className={unifiedStyles.u27}>
                              <span className={unifiedStyles.u28}>✓</span>
                              {!isStudentView ? (
                                <Link href={problemHref(entry.problemId)} className={unifiedStyles.u29} title={entry.Problem.title}>
                                  {entry.Problem.title}
                                </Link>
                              ) : (
                                <Button variant="ghost"
                                  type="button"
                                  onClick={() => openContextProblem(entry.id)}
                                  className={unifiedStyles.u30}
                                  title={`查看「${entry.Problem.title}」题面`}
                                >
                                  {entry.Problem.title}
                                </Button>
                              )}
                              <ContextualLearningTags problemListId={Number(listId)} scope={{ problemId: Number(entry.problemId), problemListEntryId: entry.id }} />
                            </TableCell>
                            {!isStudentView && <TableCell className={unifiedStyles.u31}>
                              {editingEntry === entry.id ? (
                                <div className={unifiedStyles.u32}
                                  onBlur={(e) => {
                                    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                                      handleUpdateEntry(entry.id, { notes: editNotes || null })
                                    }
                                  }}
                                >
                                  <Textarea value={editNotes} onChange={e => setEditNotes(e.target.value)}
                                    autoFocus rows={2} wrap="soft"
                                    className={unifiedStyles.u33}
                                  />
                                  <Button variant="ghost" onClick={() => handleUpdateEntry(entry.id, { notes: editNotes || null })}
                                    className={unifiedStyles.u34}>
                                    ✓
                                  </Button>
                                </div>
                              ) : (
                                <Button variant="ghost" type="button" onClick={() => { if (!canEdit) return; setEditingEntry(entry.id); setEditNotes(entry.notes || '') }} disabled={!canEdit}
                                  className={`${unifiedStyles.notesButton} ${entry.notes ? unifiedStyles.notesPresent : unifiedStyles.notesEmpty}`}>
                                  {entry.notes || (canEdit ? '点击添加' : '-')}
                                </Button>
                              )}
                            </TableCell>}
                            {canEdit && !isStudentView && (
                              <TableCell className={unifiedStyles.u35}>
                                <div className={unifiedStyles.u36}>
                                  <Button variant="ghost" onClick={() => handleMoveEntry(section.id, entry.id, 'up')} disabled={idx === 0}
                                    className={unifiedStyles.moveEntryButton}>↑</Button>
                                  <Button variant="ghost" onClick={() => handleMoveEntry(section.id, entry.id, 'down')} disabled={idx === section.Entries.length - 1}
                                    className={unifiedStyles.moveEntryButton}>↓</Button>
                                  <Button variant="ghost" onClick={() => setDeleteEntryConfirm(entry.id)}
                                    className={unifiedStyles.u37}>✕</Button>
                                </div>
                              </TableCell>
                            )}
                          </TableRow>
                        ))}

                        {/* 新行 */}
                        {canEdit && !isStudentView && sectionNewRows.map((row) => (
                          <TableRow key={row.id} className={unifiedStyles.u38}>
                            <TableCell className={unifiedStyles.u23}>{section.Entries.length + sectionNewRows.indexOf(row) + 1}</TableCell>
                            <TableCell className={unifiedStyles.u25}>
                              {getOjPlatformLabel(null, row.problem.platform)}
                            </TableCell>
                            <TableCell className={unifiedStyles.u25}>
                              {row.problem.problemId}
                            </TableCell>
                            <TableCell className={unifiedStyles.u27}>
                              {row.saving
                                ? <span className={unifiedStyles.u41}>保存中...</span>
                                : <span><span className={unifiedStyles.u28}>✓</span><span className={unifiedStyles.u29}><ProblemReferenceLink problem={row.problem} showIdentity={false} /></span></span>}
                            </TableCell>
                            <TableCell className={unifiedStyles.u25}>
                              <Textarea value={row.notes} onChange={e => updateNewRow(row.id, { notes: e.target.value })}
                                placeholder="备注" disabled={row.saving} rows={2} wrap="soft"
                                className={unifiedStyles.u44} />
                            </TableCell>
                            <TableCell className={unifiedStyles.u35}>
                              <div className={unifiedStyles.u36}>
                                {row.saving ? <span className={unifiedStyles.u45}>保存中...</span> : <span className={unifiedStyles.u46}>待保存</span>}
                                {!row.saving && <Button variant="ghost" onClick={() => removeNewRow(row.id)} className={unifiedStyles.u37}>✕</Button>}
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </TableRoot>
                  </div>
                ) : (
                  <div className={unifiedStyles.u48}>暂无题目</div>
                )}

                {/* 添加题目 + 保存按钮 */}
                {canEdit && !isStudentView && (
                  <div className={unifiedStyles.u49}>
                    <ProblemReferenceSelector
                      existingProblemIds={[...section.Entries.map(entry => entry.problemId), ...sectionNewRows.map(row => row.problem.id)]}
                      onAdd={(references) => addResolvedRows(section.id, references)}
                      autoFocus={false}
                      dataRequirement="none"
                    />
                    {sectionNewRows.length > 0 && (
                      <Button variant="primary"
                        onClick={() => saveAllSectionRows(section.id)}
                        disabled={!sectionNewRows.some(r => !r.saving)}
                        className={unifiedStyles.saveRowsButton}
                      >
                        保存 ({sectionNewRows.filter(r => !r.saving).length} 题)
                      </Button>
                    )}
                  </div>
                )}
                </>}
              </div>
            )
          })}

          {/* 添加章节 */}
          {canEdit && (
            <div className={unifiedStyles.u51}>
              {showNewSection ? (
                <div className={unifiedStyles.u52}>
                  <Input type="text" value={newSectionTitle} onChange={e => setNewSectionTitle(e.target.value)} onKeyDown={e => e.key === 'Enter' && handleAddSection()} placeholder="章节标题" autoFocus
                    className={unifiedStyles.u53} />
                  <Button variant="ghost" onClick={handleAddSection} className={unifiedStyles.u54}>确认</Button>
                  <Button variant="ghost" onClick={() => { setShowNewSection(false); setNewSectionTitle('') }} className={unifiedStyles.u55}>取消</Button>
                </div>
              ) : (
                <Button variant="ghost" onClick={() => setShowNewSection(true)}
                  className={unifiedStyles.u56}>
                  + 添加章节
                </Button>
              )}
            </div>
          )}

          <div className={unifiedStyles.u57}>
            共 {detail.Sections.length} 个章节，{totalEntries} 题
          </div>
      </PageFrame>

      {showPublishModal && detail && (
        <PublishHomeworkModal
          listId={listId}
          sections={detail.Sections}
          onClose={() => setShowPublishModal(false)}
          onCreated={assignmentId => { setShowPublishModal(false); toast.success('作业草稿已创建，请确认配置后发布'); router.push(`${pathPrefix}/homeworks/${assignmentId}`) }}
        />
      )}

      {showSharePanel && detail && (
        <SharePanelModal listId={listId} shares={detail.Shares} onClose={() => setShowSharePanel(false)} onUpdate={fetchDetail} />
      )}

      <DetailDialog
        isOpen={!!contextEntryId}
        onClose={closeContextProblem}
        title={contextProblem?.title || '题目详情'}
        size="xl"
      >
        {contextLoading ? (
          <SkeletonRegion rows={7} label="题面正在准备" />
        ) : contextError ? (
          <Empty
            title="无法显示题面"
            description={contextError}
            action={<Button onClick={() => contextEntryId && openContextProblem(contextEntryId)}>重试</Button>}
          />
        ) : contextProblem ? (
          <div className={unifiedStyles.u58}>
            <div className={unifiedStyles.u59}>
              <span>难度：<span style={difficultyColorStyle(contextProblem.difficulty)}>{formatProblemDifficulty(contextProblem.difficulty)}</span></span>
              {contextProblem.timeLimit && <span>时间限制：{contextProblem.timeLimit} ms</span>}
              {contextProblem.memoryLimit && <span>内存限制：{contextProblem.memoryLimit} MB</span>}
            </div>
            {contextProblem.statements.find(item => item.content)?.content || contextProblem.description ? (
              <MarkdownRenderer content={contextProblem.statements.find(item => item.content)?.content || contextProblem.description || ''} />
            ) : contextProblem.statementPdfUrl ? (
              <a href={getAssetUrl(contextProblem.statementPdfUrl)} target="_blank" rel="noreferrer">打开 PDF 题面</a>
            ) : (
              <Empty title="题面暂无文本内容" description="请联系教师补充题面。" />
            )}
            {contextProblem.attachments.length > 0 && (
              <section>
                <h3 className={unifiedStyles.u60}>附件</h3>
                <div className={unifiedStyles.u61}>
                  {contextProblem.attachments.map(attachment => (
                    <a key={attachment.id} href={getAssetUrl(attachment.fileUrl)} target="_blank" rel="noreferrer">
                      {attachment.fileName}
                    </a>
                  ))}
                </div>
              </section>
            )}
          </div>
        ) : null}
      </DetailDialog>

      <ConfirmModal isOpen={!!deleteEntryConfirm} onClose={() => setDeleteEntryConfirm(null)}
        onConfirm={() => { if (deleteEntryConfirm) handleDeleteEntry(deleteEntryConfirm) }}
        title="确认删除" message="确认删除此题目？" confirmText="删除" danger />

      <ConfirmModal isOpen={!!deleteSectionConfirm} onClose={() => setDeleteSectionConfirm(null)}
        onConfirm={() => { if (deleteSectionConfirm) handleDeleteSection(deleteSectionConfirm) }}
        title="确认删除章节" message="删除章节将同时删除其下所有题目，确认继续？" confirmText="删除" danger />
    </>
  )
}

// ==================== 发布为作业弹窗 ====================

function PublishHomeworkModal({ listId, sections, onClose, onCreated }: {
  listId: string
  sections: SectionInfo[]
  onClose: () => void
  onCreated: (assignmentId: string) => void
}) {
  const [teams, setTeams] = useState<TeamSummary[]>([])
  const [teamsLoading, setTeamsLoading] = useState(true)
  const [teamsError, setTeamsError] = useState<string | null>(null)
  const [teamsReload, setTeamsReload] = useState(0)
  const [selectedTeamId, setSelectedTeamId] = useState('')
  const [title, setTitle] = useState('')
  const [startTime, setStartTime] = useState('')
  const [endTime, setEndTime] = useState('')
  const [selectedSections, setSelectedSections] = useState(() => sections.map(section => Number(section.id)))
  const [entryCategories, setEntryCategories] = useState<Record<string, 'REQUIRED' | 'OPTIONAL' | 'CHALLENGE'>>({})
  const selectedEntries = sections.filter(section => selectedSections.includes(Number(section.id))).flatMap(section => section.Entries)
  const [submitting, setSubmitting] = useState(false)
  const [preflightIssues, setPreflightIssues] = useState<string[]>([])
  const toast = useToast()

  useEffect(() => {
    let active = true
    setTeamsLoading(true)
    setTeamsError(null)
    void listTeams({ view: 'managed', pageSize: 100 }).then(result => {
      if (!active) return
      setTeams(result.data)
      setSelectedTeamId(current => result.data.some(team => String(team.id) === current) ? current : String(result.data[0]?.id || ''))
    }).catch(error => {
      if (!active) return
      setTeamsError(errorMessage(error, '团队加载失败，请重试'))
      setTeams([])
      setSelectedTeamId('')
    }).finally(() => { if (active) setTeamsLoading(false) })
    return () => { active = false }
  }, [teamsReload])

  const handleSubmit = async () => {
    if (!selectedTeamId || !startTime || !endTime || !selectedEntries.length) {
      toast.warning('请填写完整信息')
      return
    }
    setSubmitting(true)
    setPreflightIssues([])
    try {
      const selection = { sectionIds: selectedSections, entryCategories: selectedEntries.map(entry => ({ entryId: entry.id, category: entryCategories[entry.id] || 'REQUIRED' as const })) }
      const preflight = await preflightProblemListAssignment(listId, selection)
      if (!preflight.ok) {
        setPreflightIssues([preflight.error.userMessage])
        return
      }
      if (!preflight.data.valid) {
        const issues = (preflight.data?.items || []).filter(item => item.status !== 'ready').map(item => `${item.problemCode} ${item.title}：${item.message}`)
        setPreflightIssues(issues.length ? issues : ['题单中没有可用于创建作业的题目'])
        return
      }
      const res = await createProblemListAssignment(listId, {
        ...selection,
        teamId: Number(selectedTeamId),
        title: title.trim() || undefined,
        startTime,
        endTime,
      })
      if (res.ok) {
        onCreated(String(res.data.assignmentId))
      } else {
        setPreflightIssues([res.error.userMessage])
      }
    } catch (error: unknown) {
      toast.error(errorMessage(error, '创建失败'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <FormDialog isOpen={true} onClose={onClose} title="从题单创建作业草稿"
      description="选择章节和完成要求，按题单原顺序创建草稿；名单、评分和发布规则仍需在作业工作台确认。"
      size="lg" loading={submitting} onSubmit={() => void handleSubmit()} submitText="创建并配置"
      submitDisabled={!selectedEntries.length || !selectedTeamId || !startTime || !endTime}
      dirty={Boolean(title || startTime || endTime || Object.keys(entryCategories).length || selectedSections.length !== sections.length)}>
      <fieldset className={unifiedStyles.assignmentSelection} disabled={submitting}>
        {preflightIssues.length > 0 && <div role="alert" className={unifiedStyles.assignmentIssues}>发布前检查未通过：{preflightIssues.map(issue => <div key={issue}>{issue}</div>)}</div>}
        <h3>章节与完成要求</h3>
        <p>未设置的题目默认为必做；分类只写入本次作业，不修改题单。</p>
        {sections.map(section => <div key={section.id} className={unifiedStyles.assignmentSection}>
          <Checkbox label={section.title} description={`${section.Entries.length} 道题`} checked={selectedSections.includes(Number(section.id))} onChange={event => {
            setPreflightIssues([])
            setSelectedSections(current => event.target.checked ? [...current, Number(section.id)] : current.filter(id => id !== Number(section.id)))
          }} />
          {selectedSections.includes(Number(section.id)) && section.Entries.map(entry => <div className={unifiedStyles.assignmentEntry} key={entry.id}>
            <span>{entry.alias || entry.Problem.problemId} · {entry.Problem.title}</span>
            <FormField label={`${entry.alias || entry.Problem.problemId} 的完成要求`}><Select value={entryCategories[entry.id] || 'REQUIRED'} onChange={event => {
              const category = event.target.value as 'REQUIRED' | 'OPTIONAL' | 'CHALLENGE'
              setEntryCategories(current => ({ ...current, [entry.id]: category })); setPreflightIssues([])
            }}><option value="REQUIRED">必做</option><option value="OPTIONAL">选做</option><option value="CHALLENGE">挑战</option></Select></FormField>
          </div>)}
        </div>)}
        <p role="status">已选 {selectedSections.length} 个章节、{selectedEntries.length} 道题；将保留章节和题目顺序。</p>
        {teamsError && <LoadError compact title="团队暂时无法加载" message={teamsError} onRetry={() => setTeamsReload(current => current + 1)} />}
        <FormField label="目标团队" required hint={!teamsLoading && !teamsError && teams.length === 0 ? '暂无可管理的团队，请先创建团队或取得团队管理权限。' : undefined}>
          <Select value={selectedTeamId} disabled={teamsLoading || Boolean(teamsError)} aria-busy={teamsLoading} onChange={e => setSelectedTeamId(e.target.value)} className={unifiedStyles.u64}>
            <option value="">{teamsLoading ? '正在加载团队…' : '请选择团队'}</option>
            {teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
          </Select>
        </FormField>
        <FormField label="作业标题" hint="留空则使用题单标题">
          <Input type="text" value={title} onChange={e => setTitle(e.target.value)} />
        </FormField>
        <div className={unifiedStyles.u66}>
          <FormField label="开始时间" required>
            <Input type="datetime-local" value={startTime} onChange={e => setStartTime(e.target.value)} />
          </FormField>
          <FormField label="结束时间" required>
            <Input type="datetime-local" value={endTime} onChange={e => setEndTime(e.target.value)} />
          </FormField>
        </div>
      </fieldset>
    </FormDialog>
  )
}

// ==================== 权限管理弹窗 ====================

interface Candidate {
  id: string
  name: string
  type: 'teacher' | 'student'
  username: string
  avatar: string | null
}

function SharePanelModal({ listId, shares, onClose, onUpdate }: {
  listId: string
  shares: ShareInfo[]
  onClose: () => void
  onUpdate: () => void
}) {
  const [candidates, setCandidates] = useState<Candidate[]>([])
  const [keyword, setKeyword] = useState('')
  const [searching, setSearching] = useState(false)
  const [showDropdown, setShowDropdown] = useState(false)
  const [selectedCandidate, setSelectedCandidate] = useState<Candidate | null>(null)
  const [permission, setPermission] = useState<'view' | 'edit'>('view')
  const [submitting, setSubmitting] = useState(false)
  const searchTimerRef = useRef<NodeJS.Timeout | null>(null)
  const dropdownRef = useRef<HTMLDivElement>(null)

  // 搜索候选人
  const fetchCandidates = useCallback((kw: string) => {
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current)
    if (!kw.trim()) { setCandidates([]); return }
    setSearching(true)
    searchTimerRef.current = setTimeout(async () => {
      try {
        const [tRes, sRes] = await Promise.all([
          apiClient.get<Candidate[]>(`/api/problem-lists/${listId}/share-candidates?type=teacher&keyword=${encodeURIComponent(kw)}`),
          apiClient.get<Candidate[]>(`/api/problem-lists/${listId}/share-candidates?type=student&keyword=${encodeURIComponent(kw)}`),
        ])
        const teachers = (tRes.success && tRes.data) ? tRes.data : []
        const students = (sRes.success && sRes.data) ? sRes.data : []
        // 排除已分享的
        const sharedIds = new Set(shares.map(s => s.targetId))
        setCandidates([...teachers, ...students].filter(c => !sharedIds.has(c.id)))
      } catch { /* skip */ } finally {
        setSearching(false)
      }
    }, 300)
  }, [listId, shares])

  // 点击外部关闭下拉
  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setShowDropdown(false)
      }
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [])

  const handleKeywordChange = (kw: string) => {
    setKeyword(kw)
    setSelectedCandidate(null)
    if (kw.trim()) {
      setShowDropdown(true)
      fetchCandidates(kw)
    } else {
      setShowDropdown(false)
      setCandidates([])
    }
  }

  const handleSelectCandidate = (c: Candidate) => {
    setSelectedCandidate(c)
    setKeyword(c.name)
    setShowDropdown(false)
  }

  const handleSubmit = async () => {
    if (!selectedCandidate) return
    setSubmitting(true)
    try {
      await apiClient.post(`/api/problem-lists/${listId}/shares`, {
        targetType: selectedCandidate.type,
        targetId: selectedCandidate.id,
        permission,
      })
      setSelectedCandidate(null)
      setKeyword('')
      setCandidates([])
      onUpdate()
    } catch { /* skip */ } finally {
      setSubmitting(false)
    }
  }

  const handleTogglePermission = async (shareId: string, currentPerm: string) => {
    const newPerm = currentPerm === 'view' ? 'edit' : 'view'
    try {
      // 找到对应的 share 信息
      const share = shares.find(s => s.id === shareId)
      if (!share) return
      await apiClient.post(`/api/problem-lists/${listId}/shares`, {
        targetType: share.targetType,
        targetId: share.targetId,
        permission: newPerm,
      })
      onUpdate()
    } catch { /* skip */ }
  }

  const handleRemove = async (shareId: string) => {
    await apiClient.delete(`/api/problem-lists/${listId}/shares/${shareId}`)
    onUpdate()
  }

  return (
    <FormDialog isOpen={true} onClose={onClose} title="权限管理" size="xl">
      <div className={unifiedStyles.u69}>
        {/* 表头行 */}
        <div className={unifiedStyles.u70}>
          <span className={unifiedStyles.u1}>用户</span>
          <span className={unifiedStyles.u71}>权限</span>
          <span className={unifiedStyles.u72} />
        </div>

        {/* 操作行：搜索 + 权限下拉 + 提交 */}
        <div className={unifiedStyles.u73} ref={dropdownRef}>
          {/* 搜索框 */}
          <div className={unifiedStyles.u74}>
            <Input
              type="text" value={keyword} onChange={e => handleKeywordChange(e.target.value)}
              onFocus={() => { if (keyword.trim() && candidates.length > 0) setShowDropdown(true) }}
              placeholder="搜索用户"
              className={unifiedStyles.candidateSearch}
              aria-invalid={false}
              data-selected={Boolean(selectedCandidate)}
            />
            {/* 候选人下拉浮层 */}
            {showDropdown && (candidates.length > 0 || searching) && (
              <div className={unifiedStyles.u75}>
                {searching ? (
                  <div className={unifiedStyles.u76}>搜索中...</div>
                ) : candidates.map(c => (
                  <Button variant="ghost"
                    type="button"
                    key={c.id}
                    onClick={() => handleSelectCandidate(c)}
                    className={`${styles.candidate} ${selectedCandidate?.id === c.id ? styles.candidateSelected : ''}`}
                  >
                    {/* 头像 */}
                    <div className={unifiedStyles.identityAvatar} style={avatarStyle(c.avatar)}>
                      {!c.avatar && (c.name || '?').charAt(0)}
                    </div>
                    <div className={unifiedStyles.u77}>
                      <span className={unifiedStyles.u78}>{c.name}</span>
                      <span className={unifiedStyles.u79}>({c.username})</span>
                    </div>
                    <span className={`${unifiedStyles.identityType} ${c.type === 'teacher' ? unifiedStyles.teacherType : unifiedStyles.studentType}`}>
                      {c.type === 'teacher' ? '教师' : '学生'}
                    </span>
                  </Button>
                ))}
              </div>
            )}
          </div>

          {/* 权限下拉 */}
          <Select aria-label="选择" value={permission} onChange={e => setPermission(e.target.value as 'view' | 'edit')}
            className={unifiedStyles.u80}>
            <option value="view">只读</option>
            <option value="edit">可读写</option>
          </Select>

          {/* 提交按钮 */}
          <Button variant="primary"
            onClick={handleSubmit}
            disabled={!selectedCandidate || submitting}
            className={unifiedStyles.shareSubmit}
          >
            {submitting ? '...' : '提交'}
          </Button>
        </div>

        {/* 已分享列表 — 可滚动 */}
        <div className={unifiedStyles.u81}>
          {shares.length > 0 ? shares.map(share => (
            <div key={share.id} className={unifiedStyles.u82}>
              {/* 头像 */}
              <div className={unifiedStyles.identityAvatar} style={avatarStyle(share.targetAvatar)}>
                {!share.targetAvatar && (share.targetName || '?').charAt(0)}
              </div>
              <div className={unifiedStyles.u77}>
                <span className={unifiedStyles.u78}>{share.targetName}</span>
                {share.targetUsername && (
                  <span className={unifiedStyles.u79}>({share.targetUsername})</span>
                )}
              </div>
              <span className={unifiedStyles.u83}>
                {share.permission === 'edit' ? '可读写' : '只读'}
              </span>
              {/* 编辑图标 — 切换权限 */}
              <Button variant="ghost" onClick={() => handleTogglePermission(share.id, share.permission)} title="切换权限"
                className={unifiedStyles.u84}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/>
                </svg>
              </Button>
              {/* 删除图标 */}
              <Button variant="ghost" onClick={() => handleRemove(share.id)} title="移除"
                className={unifiedStyles.u84}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                </svg>
              </Button>
            </div>
          )) : (
            <div className={unifiedStyles.u85}>
              暂无分享
            </div>
          )}
        </div>
      </div>
    </FormDialog>
  )
}
