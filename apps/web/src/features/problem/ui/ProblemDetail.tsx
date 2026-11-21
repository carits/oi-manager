'use client'
import { formatProblemDifficulty } from '@oi-manager/contracts'
import { LOCAL_JUDGE_LANGUAGES } from '@oi-manager/shared'

import { publicErrorMessage } from '@/lib/humanErrors'

import { useCallback, useState, useEffect, useRef } from 'react'
import type { ProblemStatementVersion } from '@oi-manager/contracts'
import { ProblemReadingHeader, type ActivityMetadataItem } from '@/features/activity-content'
import collisionStyles from './ProblemDetail.collision.module.css'
import { TableRoot, TableHead, TableBody, TableRow, TableHeaderCell, TableCell } from '@/components/ui/TablePrimitives'
import unifiedStyles from './ProblemDetail.unified.module.css'
import { Button } from '@/components/ui/Button'
import { JudgeResultBadge } from '@/components/ui/JudgeResultBadge'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import { Pagination } from '@/components/ui/Pagination'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useAuth } from '@/features/auth'
import { currentWorkspacePrefix } from '@/lib/workspacePath'
import { libraryLabel, type LibraryScope } from '../model/problemLibraries'
import { ProblemTransferGrants } from './ProblemTransferGrants'
import { ProblemTransferDialog } from './ProblemTransferDialog'
import { problemManagementHref, safeProblemReturnTo } from '../model/problemManagementRouting'
import { MarkdownRenderer } from '@/components/ui/MarkdownRenderer'
import { useToast } from '@/components/ui/Toast'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { DetailDialog } from '@/components/ui/Dialogs'
import { ProblemPublishedTags } from './ProblemPublishedTags'
import { archiveProblem } from '../api/problemEditorApi'
import { downloadProblemAttachment, listProblemAttachments } from '../api/problemFilesApi'
import {
  formatProblemStatement,
  getProblemAiUsage,
  getProblemDetail,
  listProblemSubmissions,
  translateProblemStatement,
} from '../api/problemDetailApi'
import { createClientUUID } from '@/lib/uuid'
import { saveBlobDownload } from '@/lib/download'
import { getOjProblemUrl, ojPlatformDisplayName, normalizeOjPlatformKey } from '@/lib/oj-platforms'
import { LANGUAGE_OPTIONS, JUDGE_RESULT_OPTIONS, LANGUAGE_LABEL_MAP, getLanguageLabel } from '@/lib/judge-constants'
import { TranslateModal } from './TranslateModal'
import { SubmissionDetailModal, SubmissionCodeDialog, submitProblem } from '@/features/submission'
import { UserProblemContentPanel } from './UserProblemContentPanel'
import { StatementVersionWorkspace } from './StatementVersionWorkspace'
import { officialStatementAiId } from './statement-ai-target'
import { ProblemHackPanel } from './ProblemHackPanel'
import { ProblemJudgeAssetsPanel } from './ProblemJudgeAssetsPanel'
import { ProblemCollaborators } from './ProblemCollaborators'
import { SolutionEditorialPanel } from '@/features/solution-review'
import { ProblemRelatedBlogs } from '@/features/blog'
import { Menu as ActionMenu } from '@/components/ui/OverlayPrimitives'
import { ProblemAdmissionHistoryPanel } from './ProblemAdmissionHistoryPanel'

interface Statement {
  id: string
  format: 'markdown' | 'pdf'
  language: 'zh' | 'en' | null
  content: string | null
  fileUrl: string | null
  isVisible: boolean
}

interface PlatformLanguage {
  id: string
  name: string
}

interface Problem {
  id: number
  problemId: string
  platform: string
  title: string
  difficulty: string | null
  timeLimit: number | null
  memoryLimit: number | null
  status: string
  visibility: string
  libraryScope: LibraryScope
  migration?: {targetProblemId: number | null} | null
  readiness: {stable:boolean;published:boolean}
  ownerId: number
  ownerType: string
  ownerName: string
  ojBindings: string | null
  allowedLanguages: string | null  // JSON string: PlatformLanguage[]
  createdAt: string
  permissions: {
    canEdit: boolean
    canPublish: boolean
    canArchive: boolean
    canCopyWithinPersonalLibrary?: boolean
    canStartTransfer?: boolean
    canSubmit?: boolean
    canCollaborate?: boolean
    canContributePrograms?: boolean
    canContributeData?: boolean
  }
  hack?: { enabled: boolean; acceptedCount: number; canHack: boolean; mode: 'acm' | 'oi' }
  // 多版本字段
  statements: Statement[]
  solutions: Statement[]
}

interface OjBinding {
  platform: string
  problemId: string
  url?: string  // 后端存储的原题 URL，优先使用
}

interface Attachment {
  id: number
  problemId: number
  fileName: string
  fileSize: number
  fileUrl: string
  description: string | null
  uploadedAt: string
}

interface ProblemSubmission {
  id: number
  username: string
  result: string
  timeUsed?: number | null
  memoryUsed?: number | null
  codeLength?: number | null
  language: string
  submittedAt?: string | null
}

interface AiUsage {
  isAdmin: boolean
  translations: { zh: boolean; en: boolean }
  formattedStatementIds: string[]
}

const errorMessage = publicErrorMessage

const getPdfUrl = (path: string | null) => {
  if (!path) return null
  // 绝对外部 URL 直接返回
  if (path.startsWith('http://') || path.startsWith('https://')) return path
  // /api/files/:id/public → 通过 Next.js 同域代理加载（避免跨域 iframe 被拒）
  const fileMatch = path.match(/\/api\/files\/([^/]+)\/public/)
  if (fileMatch) {
    return `/api/files/download/${fileMatch[1]}?public=true`
  }
  // /api/files/:id/download → 通过 Next.js 同域代理加载
  const dlMatch = path.match(/\/api\/files\/([^/]+)\/download/)
  if (dlMatch) {
    return `/api/files/download/${dlMatch[1]}`
  }
  // /uploads/ 路径 → 通过 Next.js 同域代理加载
  if (path.startsWith('/uploads/')) {
    return `/api/problems/pdf-proxy?path=${encodeURIComponent(path)}`
  }
  return path
}

const LANGUAGE_LABELS: Record<string, string> = {
  zh: '中文',
  en: 'English'
}

const VALID_TABS = ['statement', 'solution', 'knowledge', 'attachments', 'records', 'hack', 'tags', 'collaboration'] as const
type ProblemDetailTab = typeof VALID_TABS[number]

interface ProblemDetailProps {
  role: 'teacher' | 'student' | 'admin'
  problemId: string
}

export function ProblemDetail(props: ProblemDetailProps) {
  const { sessionKey } = useAuth()
  const pathname = usePathname()
  return <ScopedProblemDetail key={`${sessionKey}:${pathname}:${props.problemId}`} {...props} />
}

function ScopedProblemDetail({ role, problemId }: ProblemDetailProps) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { user } = useAuth()
  const pathname = usePathname()
  const toast = useToast()
  type TabType = ProblemDetailTab
  const [problem, setProblem] = useState<Problem | null>(null)
  const [loading, setLoading] = useState(true)
  const [problemError, setProblemError] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<TabType>(
    searchParams.get('tab') === 'my-content' ? 'solution' : VALID_TABS.includes(searchParams.get('tab') as TabType) ? (searchParams.get('tab') as TabType) : 'statement'
  )
  const [submitLanguage, setSubmitLanguage] = useState('cpp')
  const [submitOpen, setSubmitOpen] = useState(false)
  const [statementManagerOpen, setStatementManagerOpen] = useState(false)
  const [submitCode, setSubmitCode] = useState('')
  const [submitLoading, setSubmitLoading] = useState(false)
  const submitKeyRef = useRef<string | null>(null)
  const submissionRequestRef = useRef(0)
  const [detailSubmissionId, setDetailSubmissionId] = useState<number | null>(null)
  const [problemSubmissions, setProblemSubmissions] = useState<ProblemSubmission[]>([])
  const [problemSubmissionsLoading, setProblemSubmissionsLoading] = useState(false)
  const [problemSubmissionsError, setProblemSubmissionsError] = useState<string | null>(null)
  const submissionPageValue = Number(searchParams.get('submissionPage'))
  const submissionPageSizeValue = Number(searchParams.get('submissionPageSize'))
  const submissionPage = Number.isSafeInteger(submissionPageValue) && submissionPageValue > 0 ? submissionPageValue : 1
  const submissionPageSize = Number.isSafeInteger(submissionPageSizeValue) && submissionPageSizeValue > 0 ? submissionPageSizeValue : 20
  const updateSubmissionQuery = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams.toString())
    Object.entries(patch).forEach(([key, value]) => value ? next.set(key, value) : next.delete(key))
    router.replace(`${pathname}${next.size ? `?${next.toString()}` : ''}`, { scroll: false })
  }
  const setSubmissionPage = (value: number) => updateSubmissionQuery({ submissionPage: value > 1 ? String(value) : null })
  const setSubmissionPageSize = (value: number) => updateSubmissionQuery({ submissionPageSize: value === 20 ? null : String(value), submissionPage: null })
  const [submissionTotal, setSubmissionTotal] = useState(0)
  const [submissionTotalPages, setSubmissionTotalPages] = useState(0)
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [attachmentsLoading, setAttachmentsLoading] = useState(false)
  const [visibleStatement, setVisibleStatement] = useState<ProblemStatementVersion | null>(null)
  const [statementRefreshKey, setStatementRefreshKey] = useState(0)
  const selectedStatementId = officialStatementAiId(visibleStatement, problem?.statements || [])
  const [selectedSolutionId, setSelectedSolutionId] = useState<string | null>(null)
  const [hasVisitedAttachments, setHasVisitedAttachments] = useState(false)
  const [showTranslateModal, setShowTranslateModal] = useState(false)
  const [aiLoading, setAiLoading] = useState<'translate' | 'format' | null>(null)
  const [aiError, setAiError] = useState<string | null>(null)
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)
  const [grantOpen,setGrantOpen]=useState(false)
  const [transferOpen, setTransferOpen] = useState(false)
  const [admissionOpen, setAdmissionOpen] = useState(false)
  const [aiUsage, setAiUsage] = useState<AiUsage | null>(null)

  // 获取路径前缀
  const getPathPrefix = () => {
    if (pathname === '/personal' || pathname.startsWith('/personal/')) return '/personal'
    const workspacePrefix = currentWorkspacePrefix(pathname, '')
    if (workspacePrefix) return workspacePrefix
    if (role === 'admin') return '/platform-admin'
    return currentWorkspacePrefix(pathname, '/personal')
  }
  const pathPrefix = getPathPrefix()
  const requestedReturn = searchParams.get('returnTo')
  const returnHref = safeProblemReturnTo(requestedReturn, pathPrefix) || `${pathPrefix}/problems`

  useEffect(() => {
    const requested = searchParams.get('tab')
    const tab = requested === 'my-content' ? 'solution' : requested as TabType
    setActiveTab(VALID_TABS.includes(tab) ? tab : 'statement')
  }, [searchParams])

  useEffect(() => {
    setShowTranslateModal(false)
    setAiError(null)
  }, [visibleStatement?.id])

  const canModify = useCallback(() => problem?.permissions.canEdit ?? false, [problem?.permissions.canEdit])

  const handleTabChange = (tab: TabType) => {
    const next = new URLSearchParams(searchParams.toString())
    if (tab === 'statement') next.delete('tab')
    else next.set('tab', tab)
    router.replace(`${pathname}${next.size ? `?${next.toString()}` : ''}`, { scroll: false })
  }

  // 当 problem 数据更新后，设置默认选中的版本
  useEffect(() => {
    if (problem) {
      // 题解版本选择
      const visibleSolutions = problem.solutions.filter(s => s.isVisible || canModify())
      if (visibleSolutions.length > 0 && !selectedSolutionId) {
        const savedSolutionKey = localStorage.getItem(`problem-sol-pref-${problem.id}`)
        const savedSolution = savedSolutionKey
          ? visibleSolutions.find(s =>
              `${s.format}-${s.language || 'unknown'}` === savedSolutionKey
            )
          : null

        if (savedSolution) {
          setSelectedSolutionId(savedSolution.id)
        } else {
          const zhSolution = visibleSolutions.find(s => s.language === 'zh')
          setSelectedSolutionId(zhSolution?.id || visibleSolutions[0].id)
        }
      }
    }
  }, [canModify, problem, selectedSolutionId])

  const fetchAiUsage = useCallback(async () => {
    try {
      setAiUsage(await getProblemAiUsage(problemId))
    } catch {
      // 静默失败，不影响页面
    }
  }, [problemId])

  const fetchProblem = useCallback(async (background = false) => {
    try {
      if (!background) setLoading(true)
      setProblemError(null)
      const result = await getProblemDetail(problemId)
      setProblem(result)
      if (result.permissions.canEdit) void fetchAiUsage()
      // 设置默认提交语言为平台语言列表的第一项
      const langs: PlatformLanguage[] = result.allowedLanguages
        ? JSON.parse(result.allowedLanguages)
        : []
      if (!background && langs.length > 0) {
        setSubmitLanguage(langs[0].id)
      }
    } catch (error) {
      console.error('Failed to fetch problem:', error)
      if (background) toast.error(errorMessage(error, '题面更新失败，请稍后重试'))
      else {
        setProblem(null)
        setProblemError(errorMessage(error, '题目加载失败，请稍后重试'))
      }
    } finally {
      setLoading(false)
    }
  }, [fetchAiUsage, problemId, toast])

  const fetchAttachments = useCallback(async () => {
    try {
      setAttachmentsLoading(true)
      setAttachments(await listProblemAttachments(problemId))
    } catch (error) {
      console.error('Failed to fetch attachments:', error)
    } finally {
      setAttachmentsLoading(false)
    }
  }, [problemId])

  useEffect(() => {
    setVisibleStatement(null)
    void fetchProblem()
    void fetchAttachments()  // 同时获取附件数据，用于气泡显示
  }, [fetchAttachments, fetchProblem])

  // 提交代码
  const handleSubmitCode = async () => {
    if (!problem || !submitCode.trim()) {
      toast.error('请输入代码')
      return
    }

    setSubmitLoading(true)
    try {
      submitKeyRef.current ||= createClientUUID()
      const result = await submitProblem({
        problemInternalId: String(problem.id),
        language: submitLanguage,
        code: submitCode,
        submitMethod: 'local',
      }, submitKeyRef.current)

      if (result.ok && result.data?.submissionId) {
        submitKeyRef.current = null
        setSubmitOpen(false)
        toast.success('提交成功，代码已保留，可继续修改')
        if (submissionPage === 1) void fetchProblemSubmissions(1)
        else setSubmissionPage(1)
        setDetailSubmissionId(result.data.submissionId)
      } else {
        if (!result.ok && result.error.status > 0 && result.error.status < 500) {
          submitKeyRef.current = null
        }
        toast.error(result.ok ? '提交结果缺少评测编号' : result.error.userMessage)
      }
    } catch (error: unknown) {
      toast.error(errorMessage(error, '提交失败'))
    } finally {
      setSubmitLoading(false)
    }
  }

  // 获取题目提交记录
  const fetchProblemSubmissions = useCallback(async (page = submissionPage, pageSize = submissionPageSize) => {
    if (!problemId) return
    const requestId = ++submissionRequestRef.current
    setProblemSubmissionsLoading(true)
    setProblemSubmissionsError(null)
    try {
      const result = await listProblemSubmissions(problemId, { page, pageSize })
      if (requestId !== submissionRequestRef.current) return
      setProblemSubmissions(result.submissions || [])
      setSubmissionTotal(result.total)
      setSubmissionTotalPages(result.totalPages)
    } catch (error) {
      if (requestId !== submissionRequestRef.current) return
      console.error('Failed to fetch submissions:', error)
      setProblemSubmissionsError(errorMessage(error, '提交记录加载失败，请重试'))
    } finally {
      if (requestId === submissionRequestRef.current) setProblemSubmissionsLoading(false)
    }
  }, [problemId, submissionPage, submissionPageSize])

  // 当提交记录标签、页码或每页数量变化时加载对应页面。
  useEffect(() => {
    if (activeTab === 'records') void fetchProblemSubmissions(submissionPage, submissionPageSize)
  }, [activeTab, fetchProblemSubmissions, submissionPage, submissionPageSize])

  const formatFileSize = (bytes: number) => {
    if (bytes < 1024) return bytes + ' B'
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB'
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB'
  }

  // 处理附件下载（需要认证）
  const handleDownload = async (attachment: Attachment) => {
    try {
      // 如果是新格式的 File API URL
      if (attachment.fileUrl.startsWith('/api/files/')) {
        const result = await downloadProblemAttachment(attachment.fileUrl)
        saveBlobDownload(result.blob, attachment.fileName)
      } else {
        // 旧格式直接打开
        window.open(`${process.env.NEXT_PUBLIC_API_URL || ''}${attachment.fileUrl}`, '_blank')
      }
    } catch (error) {
      console.error('Download failed:', error)
      toast.error('下载失败，请重试')
    }
  }

  const handleDelete = async () => {
    if (!problem) return
    setDeleteConfirmOpen(true)
  }

  const confirmDelete = async () => {
    setDeleteConfirmOpen(false)
    try {
      const result = await archiveProblem(problemId)
      if (result.ok) {
        router.push(`${pathPrefix}/problems`)
      } else {
        toast.error(result.error.userMessage)
      }
    } catch (error) {
      console.error('Failed to delete problem:', error)
    }
  }

  // 获取选中的题解
  const getSelectedSolution = (): Statement | null => {
    if (!problem) return null
    return problem.solutions.find(s => s.id === selectedSolutionId) || problem.solutions[0] || null
  }

  // 获取可显示的题解列表
  const getVisibleSolutions = (): Statement[] => {
    if (!problem) return []
    // 学生在公共题目上只能看到可见的题解
    if (!canModify()) {
      return problem.solutions.filter(s => s.isVisible)
    }
    if (canModify()) return problem.solutions
    return problem.solutions.filter(s => s.isVisible)
  }

  // AI 翻译处理
  const handleTranslate = async (targetLang: string) => {
    if (!problem || !selectedStatementId) return
    setAiLoading('translate')
    setAiError(null)
    try {
      const result = await translateProblemStatement(problemId, {
        targetLang: targetLang as 'zh' | 'en',
        statementId: selectedStatementId,
      })
      if (!result.ok) {
        setAiError(result.error.userMessage)
        return
      }
      // 更新列表而不卸载当前阅读器，保留用户的题面选择。
      await fetchProblem(true)
      setStatementRefreshKey(value => value + 1)
      void fetchAiUsage()
      setShowTranslateModal(false)
    } catch (error: unknown) {
      setAiError(errorMessage(error, '翻译失败'))
    } finally {
      setAiLoading(null)
    }
  }

  // AI 格式化处理
  const handleFormat = async () => {
    if (!problem || !selectedStatementId) return
    setAiLoading('format')
    setAiError(null)
    try {
      const result = await formatProblemStatement(problemId, {
        statementId: selectedStatementId,
      })
      if (!result.ok) {
        setAiError(result.error.userMessage)
        return
      }
      await fetchProblem(true)
      setStatementRefreshKey(value => value + 1)
      void fetchAiUsage()
    } catch (error: unknown) {
      setAiError(errorMessage(error, '格式化失败'))
    } finally {
      setAiLoading(null)
    }
  }

  if (loading) {
    return (
      <div className={unifiedStyles.u1}>
        <span className={[("resource-skeleton-line"), collisionStyles.u1].filter(Boolean).join(' ')}  aria-label="内容正在准备" />
      </div>
    )
  }

  if (!problem) {
    return (
      <div className={unifiedStyles.u1}>
        <div role="alert">
          <strong>{problemError || '题目不存在或当前账号无权访问'}</strong>
          <p>如果这是临时网络问题，可以重新加载；不会把加载失败误判为题目被删除。</p>
          <Button variant="secondary" onClick={() => void fetchProblem()}>重新加载</Button>
        </div>
      </div>
    )
  }

  const ojBindings: OjBinding[] = problem.ojBindings ? JSON.parse(problem.ojBindings) : []

  const visibleSolutions = getVisibleSolutions()
  const currentStatement = visibleStatement
  const sourcePlatform = normalizeOjPlatformKey(problem.platform)
  const sourceBinding = ojBindings.find(item => normalizeOjPlatformKey(item.platform) === sourcePlatform && item.problemId === problem.problemId)
  const sourceHref = sourcePlatform === 'carits' ? `${pathPrefix}/problems/${problem.id}`
    : sourceBinding?.url || getOjProblemUrl(problem.platform, problem.problemId) || undefined
  const secondaryBindings = ojBindings.filter(item => item !== sourceBinding)
  const metadata: ActivityMetadataItem[] = [
    { label: '难度', value: formatProblemDifficulty(problem.difficulty) },
    ...(problem.timeLimit ? [{ label: '时间限制', value: `${problem.timeLimit} ms` }] : []),
    ...(problem.memoryLimit ? [{ label: '空间限制', value: `${problem.memoryLimit} MB` }] : []),
    { label: '题库', value: libraryLabel[problem.libraryScope] || '题库' },
    { label: '可见范围', value: problem.libraryScope === 'personal' ? '本人及获授权协作者' : problem.libraryScope === 'organization' ? '按组织与活动权限' : problem.status === 'published' ? '公开' : '平台管理人员' },
    { label: '正式评测数据', value: problem.readiness.stable ? '已就绪' : '未就绪' },
    { label: problem.libraryScope === 'platform' ? '发布状态' : '状态', value: problem.migration ? '已迁移' : problem.status === 'active' ? '已启用' : problem.status === 'published' ? '已发布' : problem.status === 'archived' ? '已归档' : '草稿' },
  ]
  if (problem.migration?.targetProblemId) metadata.push({
    label: '迁移目标', value: '查看目标题', href: `${pathPrefix}/problems/${problem.migration.targetProblemId}`,
  })
  const currentSolution = getSelectedSolution()
  const hackLanguages = (() => {
    const localLanguages: string[] = [...LOCAL_JUDGE_LANGUAGES]
    const locallySupported = new Set(localLanguages)
    if (!problem.allowedLanguages) return localLanguages
    try {
      const parsed = JSON.parse(problem.allowedLanguages) as Array<string | PlatformLanguage>
      const values = parsed.map(item => typeof item === 'string' ? item : item.id).filter(Boolean)
      return values.length > 0 ? values.filter(value => locallySupported.has(value)) : localLanguages
    } catch {
      return localLanguages
    }
  })()

  return (
    <div className={unifiedStyles.u2}>
      <div className={unifiedStyles.u3}>
        {/* 返回按钮 */}
        <Button variant="ghost"
          onClick={() => router.push(returnHref)}
          className={unifiedStyles.u4}
        >
          {returnHref.includes('/problem-lists/') ? '← 返回题单' : '← 返回列表'}
        </Button>

        {/* 题目头部 */}
        <div className={unifiedStyles.u5}>
          <ProblemReadingHeader
            title={problem.title}
            headingLevel={1}
            source={{ label: '来源', value: `${sourcePlatform === 'carits' ? 'Carits' : ojPlatformDisplayName(problem.platform)} ${problem.problemId}`, href: sourceHref, external: sourcePlatform !== 'carits' }}
            metadata={metadata}
            actions={(canModify() || problem.permissions.canStartTransfer) && <ActionMenu
              label="题目管理操作"
              trigger={<Button variant="outline">管理题目</Button>}
              items={[
                ...(problem.permissions.canStartTransfer ? [{ key: 'copy', label: '复制或迁移…', onSelect: () => setTransferOpen(true) }] : []),
                ...(canModify() && problem.permissions.canStartTransfer ? [{key:'asset-grants',label:'资产导出授权',onSelect:()=>setGrantOpen(true)}] : []),
                ...(canModify() ? [
                  ...(problem.libraryScope === 'organization' ? [{ key: 'platform-admission', label: '收录申请记录', onSelect: () => setAdmissionOpen(true) }] : []),
                  { key: 'edit', label: '编辑题目', onSelect: () => router.push(problemManagementHref(pathPrefix, problemId, { returnTo: pathname })) },
                  { key: 'tags', label: '标签与评价', onSelect: () => router.push(problemManagementHref(pathPrefix, problemId, { section: 'tags', returnTo: pathname })) },
                  ...(problem.permissions.canArchive ? [{ key: 'archive', label: '归档题目', danger: true, onSelect: handleDelete }] : []),
                ] : []),
              ]}
            />}
          />

          {/* OJ 绑定 */}
          {secondaryBindings.length > 0 && (
            <div className={unifiedStyles.u14}>
              <span className={unifiedStyles.u15}>OJ链接:</span>
              {secondaryBindings.map((binding, index) => (
                <a
                  key={index}
                  href={binding.url || getOjProblemUrl(binding.platform, binding.problemId) || undefined}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={unifiedStyles.u16}
                >
                  [{ojPlatformDisplayName(binding.platform)} {binding.problemId}]
                </a>
              ))}
            </div>
          )}
        </div>

        {/* Tab 切换 */}
        <div className={unifiedStyles.u17}>
          <div className={unifiedStyles.u11}>
            <Button variant="ghost"
              onClick={() => handleTabChange('statement')}
              className={unifiedStyles.tabButton} aria-current={activeTab === 'statement' ? 'page' : undefined}
            >
              题目
            </Button>
            <Button variant="ghost"
              onClick={() => handleTabChange('solution')}
              className={unifiedStyles.tabButton} aria-current={activeTab === 'solution' ? 'page' : undefined}
            >
              题解
            </Button>
            <Button variant="ghost"
              onClick={() => handleTabChange('records')}
              className={unifiedStyles.tabButton} aria-current={activeTab === 'records' ? 'page' : undefined}
            >
              提交记录
            </Button>
            {problem.permissions.canCollaborate && <Button variant="ghost" className={unifiedStyles.tabButton} aria-current={activeTab === 'collaboration' ? 'page' : undefined} onClick={() => handleTabChange('collaboration')}>题目协作</Button>}
            <ActionMenu
              label="题目更多内容"
              trigger={<Button variant="ghost" className={unifiedStyles.tabButton} aria-current={['knowledge', 'attachments', 'hack', 'tags'].includes(activeTab) ? 'page' : undefined}>更多</Button>}
              items={[
                ...(canModify() ? [{ key: 'statement-versions', label: '管理题面', onSelect: () => { handleTabChange('statement'); setStatementManagerOpen(true) } }] : []),
                { key: 'knowledge', label: '相关知识文章', onSelect: () => handleTabChange('knowledge') },
                { key: 'tags', label: '题目标签', onSelect: () => handleTabChange('tags') },
                { key: 'attachments', label: `附件${attachments.length > 0 && !hasVisitedAttachments ? `（${attachments.length}）` : ''}`, onSelect: () => { handleTabChange('attachments'); setHasVisitedAttachments(true) } },
                ...(problem.hack && (problem.permissions.canSubmit || canModify()) ? [{ key: 'hack', label: problem.hack.enabled ? `贡献数据与 Hack${problem.hack.acceptedCount > 0 ? `（${problem.hack.acceptedCount}）` : ''}` : '贡献数据', onSelect: () => handleTabChange('hack') }] : []),
              ]}
            />
          </div>

          {/* 思路记录按钮 */}
          <Button variant="ghost"
            onClick={() => router.push(`${pathPrefix}/problems/${problemId}/note`)}
            className={unifiedStyles.u19}
          >
            写思路
          </Button>
        </div>

        {/* 内容区域 + AI侧边栏 */}
        <div className={unifiedStyles.u20}>
          {/* 主内容 */}
          <div className={unifiedStyles.u21}>
            <div className={activeTab === 'statement' ? undefined : unifiedStyles.u22}>
          {/* 题面 Tab */}
          {activeTab === 'statement' && (
            <StatementVersionWorkspace key={problemId} problemId={problemId} managementOpen={statementManagerOpen} onManagementClose={() => setStatementManagerOpen(false)} onSelectionChange={setVisibleStatement} refreshKey={statementRefreshKey} />
          )}

          {/* 题解 Tab */}
          {activeTab === 'solution' && (
            <>
              <SolutionEditorialPanel problemId={problemId} canManage={canModify()} />

              {visibleSolutions.length > 0 && <div className={unifiedStyles.u23}>旧版题解</div>}
              {/* 左上角版本选择 */}
              {visibleSolutions.length > 1 && (
                <div className={unifiedStyles.u23}>
                  <Select aria-label="选择"
                    value={selectedSolutionId || ''}
                    onChange={(e) => {
                      const id = e.target.value
                      setSelectedSolutionId(id)
                      // 持久化用户选择（format-language key）
                      if (problem) {
                        const sol = problem.solutions.find(s => s.id === id)
                        if (sol) {
                          localStorage.setItem(`problem-sol-pref-${problem.id}`, `${sol.format}-${sol.language || 'unknown'}`)
                        }
                      }
                    }}
                    className={unifiedStyles.u24}
                  >
                    {visibleSolutions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.format === 'pdf' ? 'PDF' : `${s.language ? LANGUAGE_LABELS[s.language] : '未知'}`}
                      </option>
                    ))}
                  </Select>
                </div>
              )}

              <div className={unifiedStyles.u25}>
                {/* 学生在公共题目上检查题解是否可见 */}
                {!canModify() && currentSolution && !currentSolution.isVisible ? (
                  <div className={unifiedStyles.u26}>
                    题解暂未公开
                  </div>
                ) : currentSolution ? (
                  currentSolution.format === 'pdf' && currentSolution.fileUrl ? (
                    currentSolution.fileUrl.startsWith('/') ? (
                      <iframe
                        src={getPdfUrl(currentSolution.fileUrl) || ''}
                        className={unifiedStyles.u27}
                      />
                    ) : (
                      <div className={unifiedStyles.u28}>
                        <p className={unifiedStyles.u29}>
                          题解为外部 PDF 文件，请在新窗口中查看
                        </p>
                        <a
                          href={currentSolution.fileUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={unifiedStyles.u30}
                        >
                          打开 PDF 题解
                        </a>
                      </div>
                    )
                  ) : currentSolution.content ? (
                    <MarkdownRenderer content={currentSolution.content} />
                  ) : (
                    <div className={unifiedStyles.u26}>
                      暂无题解内容
                    </div>
                  )
                ) : (
                  <div className={unifiedStyles.u26}>
                    暂无题解内容
                  </div>
                )}
              </div>
              {(problem.permissions.canSubmit || canModify()) && <details className={unifiedStyles.u25}>
                <summary>撰写我的题解</summary>
                <p className={unifiedStyles.u26}>个人题解与官方题解放在同一个工作区，可单独保存并授权活动使用。</p>
                <UserProblemContentPanel problemId={problemId} />
              </details>}
            </>
          )}

          {activeTab === 'knowledge' && <ProblemRelatedBlogs problemId={problemId} />}
          {activeTab === 'tags' && <ProblemPublishedTags key={problemId} problemId={problemId} />}

          {/* 附件 Tab */}
          {activeTab === 'attachments' && (
            <div className={unifiedStyles.u25}>
              {attachmentsLoading ? (
                <div className={unifiedStyles.u26}>
                  <span className={[("resource-skeleton-line"), collisionStyles.u2].filter(Boolean).join(' ')}  aria-label="内容正在准备" />
                </div>
              ) : attachments.length === 0 ? (
                <div className={unifiedStyles.u26}>
                  暂无附件
                </div>
              ) : (
                <div>
                  {attachments.map((attachment) => (
                    <div
                      key={attachment.id}
                      className={unifiedStyles.u31}
                    >
                      <div className={unifiedStyles.u32}>
                        <span className={unifiedStyles.u33}>附件</span>
                        <div>
                          <div className={unifiedStyles.u34}>{attachment.fileName}</div>
                          <div className={unifiedStyles.u35}>
                            {formatFileSize(attachment.fileSize)}
                          </div>
                        </div>
                      </div>
                      <Button variant="ghost"
                        onClick={() => handleDownload(attachment)}
                        className={unifiedStyles.u36}
                      >
                        下载
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === 'collaboration' && problem.permissions.canCollaborate && <section aria-label="题目协作工作区">
            <h2>评测资产协作</h2><p>先提交标准答案程序和输入检查程序，验证后送审。题目维护者负责审核、启用和应用评测配置；准备完成后再贡献数据。协作不会发布题目或自动创建测试数据。</p>
            {canModify() && <ProblemCollaborators problemId={String(problemId)} />}
            {problem.permissions.canContributePrograms && <ProblemJudgeAssetsPanel problemId={String(problemId)} judgeMode={problem.hack?.mode || 'acm'} managementSection="judge" contributorMode={!canModify()} />}
            {problem.permissions.canContributeData && problem.hack && <ProblemHackPanel problemId={String(problemId)} accountId={String(user?.userId || '')} acceptedCount={problem.hack.acceptedCount} languages={hackLanguages} mode={problem.hack.mode} hackEnabled={false} />}
          </section>}
          {activeTab === 'hack' && problem.hack && (problem.permissions.canSubmit || canModify()) && (
            <ProblemHackPanel problemId={String(problemId)} accountId={user?.userId == null ? 'account' : String(user.userId)} acceptedCount={problem.hack.acceptedCount} languages={hackLanguages} mode={problem.hack.mode} hackEnabled={problem.hack.enabled} onConfigureAssets={target => router.push(problemManagementHref(pathPrefix, problemId, { ...target, returnTo: pathname }))} />
          )}

          {/* 提交记录 Tab */}
          {activeTab === 'records' && (
            <div className={unifiedStyles.u37}>
              <TableRoot className={unifiedStyles.u38}>
                <TableHead>
                  <TableRow className={unifiedStyles.u39}>
                    <TableHeaderCell className={unifiedStyles.u40}>评测 ID</TableHeaderCell>
                    <TableHeaderCell className={unifiedStyles.u40}>用户名</TableHeaderCell>
                    <TableHeaderCell className={unifiedStyles.u40}>评测结果</TableHeaderCell>
                    <TableHeaderCell className={unifiedStyles.u40}>耗时</TableHeaderCell>
                    <TableHeaderCell className={unifiedStyles.u40}>内存</TableHeaderCell>
                    <TableHeaderCell className={unifiedStyles.u40}>代码长度</TableHeaderCell>
                    <TableHeaderCell className={unifiedStyles.u40}>语言</TableHeaderCell>
                    <TableHeaderCell className={unifiedStyles.u40}>提交时间</TableHeaderCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {problemSubmissionsLoading ? (
                    <TableRow>
                      <TableCell colSpan={8} className={unifiedStyles.u41}>
                        <span className={[("resource-skeleton-line"), collisionStyles.u3].filter(Boolean).join(' ')}  aria-label="内容正在准备" />
                      </TableCell>
                    </TableRow>
                  ) : problemSubmissionsError ? (
                    <TableRow>
                      <TableCell colSpan={8} className={unifiedStyles.u41}>
                        <div role="alert">{problemSubmissionsError}</div>
                        <Button size="sm" variant="secondary" onClick={() => void fetchProblemSubmissions()}>重新加载</Button>
                      </TableCell>
                    </TableRow>
                  ) : problemSubmissions.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={8} className={unifiedStyles.u41}>
                        暂无提交记录
                      </TableCell>
                    </TableRow>
                  ) : (
                    problemSubmissions.map(s => (
                      <TableRow key={s.id} className={unifiedStyles.u42}>
                        <TableCell className={unifiedStyles.u43}>
                          <Button size="sm" variant="ghost" onClick={() => router.push(`${pathPrefix}/submissions/${s.id}`)}>#{s.id}</Button>
                        </TableCell>
                        <TableCell className={unifiedStyles.u44}>{s.username}</TableCell>
                        <TableCell className={unifiedStyles.u44}>
                          <JudgeResultBadge result={s.result} />
                        </TableCell>
                        <TableCell className={unifiedStyles.u44Numeric}>{s.timeUsed != null ? `${s.timeUsed} ms` : '-'}</TableCell>
                        <TableCell className={unifiedStyles.u44Numeric}>{s.memoryUsed != null ? `${(s.memoryUsed / 1024).toFixed(2)} MB` : '-'}</TableCell>
                        <TableCell className={unifiedStyles.u44Numeric}>{s.codeLength != null ? `${s.codeLength} B` : '-'}</TableCell>
                        <TableCell className={unifiedStyles.u46}>
                          <Button size="sm" variant="ghost" onClick={() => setDetailSubmissionId(s.id)}>{getLanguageLabel(s.language)}</Button>
                        </TableCell>
                        <TableCell className={unifiedStyles.u47}>
                          {s.submittedAt ? new Date(s.submittedAt).toLocaleString('zh-CN') : '-'}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </TableRoot>
              <Pagination
                currentPage={submissionPage}
                totalPages={submissionTotalPages}
                total={submissionTotal}
                pageSize={submissionPageSize}
                onPageChange={setSubmissionPage}
        onPageSizeChange={setSubmissionPageSize}
              />
            </div>
          )}
        </div>
        </div>{/* /主内容 */}

        {/* 右侧边栏 */}
        <div className={unifiedStyles.u48}>
          {/* AI 工具 - 仅 Markdown 题面时显示 */}
          {canModify() && activeTab === 'statement' && currentStatement?.format === 'markdown' && (
            <div className={unifiedStyles.u49}>
              <div className={unifiedStyles.u50}>
                AI 工具
              </div>
              {(() => {
                const isAdmin = aiUsage?.isAdmin || false
                const currentLang = currentStatement?.language || 'zh'
                const targetLang = currentLang === 'zh' ? 'en' : 'zh'
                const targetLabel = targetLang === 'zh' ? '中文' : '英文'
                const alreadyTranslated = !isAdmin && aiUsage && aiUsage.translations[targetLang as 'zh' | 'en']
                const alreadyFormatted = !isAdmin && aiUsage && selectedStatementId && aiUsage.formattedStatementIds.includes(selectedStatementId)

                return (
                  <>
                    <Button variant="primary"
                      onClick={() => !alreadyTranslated && setShowTranslateModal(true)}
                      disabled={!!aiLoading || !!alreadyTranslated || !selectedStatementId}
                      title={!selectedStatementId ? 'AI 工具仅支持当前可编辑的官方 Markdown 题面' : undefined}
                      className={unifiedStyles.aiAction}
                    >
                      {aiLoading === 'translate' ? '翻译中...' : alreadyTranslated ? '已翻译' : '翻译'}
                    </Button>
                    {alreadyTranslated && (
                      <div className={unifiedStyles.u51}>
                        已有{targetLabel}版本
                      </div>
                    )}
                    <Button variant="secondary"
                      onClick={() => !alreadyFormatted && handleFormat()}
                      disabled={!!aiLoading || !!alreadyFormatted || !selectedStatementId}
                      title={!selectedStatementId ? 'AI 工具仅支持当前可编辑的官方 Markdown 题面' : undefined}
                      className={unifiedStyles.aiAction}
                    >
                      {aiLoading === 'format' ? '格式化中...' : alreadyFormatted ? '✨ 已格式化' : '✨ 格式化'}
                    </Button>
                    {alreadyFormatted && (
                      <div className={unifiedStyles.u51}>
                        该版本已格式化
                      </div>
                    )}
                  </>
                )
              })()}
              {aiError && (
                <div className={unifiedStyles.u52}>
                  {aiError}
                </div>
              )}
            </div>
          )}

          {/* 提交代码入口 */}
          <div className={unifiedStyles.u53}>
            <Button variant="ghost"
              disabled={!problem.permissions.canSubmit} onClick={() => setSubmitOpen(true)}
              aria-haspopup="dialog"
              className={unifiedStyles.u54}
            >
              提交代码
            </Button>
          </div>
        </div>
      </div>{/* /flex container */}

      {grantOpen && <ProblemTransferGrants problemId={problem.id} onClose={()=>setGrantOpen(false)}/>}
      {transferOpen && <ProblemTransferDialog sourceId={problem.id} canCopyWithinPersonalLibrary={problem.permissions.canCopyWithinPersonalLibrary} sourceScope={problem.libraryScope} number={problem.problemId} title={problem.title}
        onClose={() => setTransferOpen(false)} onCreated={() => { setTransferOpen(false); router.push(`${pathPrefix}/problems?view=transfers`) }} />}
      <SubmissionCodeDialog
        isOpen={submitOpen}
        onClose={() => setSubmitOpen(false)}
        title={`提交代码 · ${ojPlatformDisplayName(problem.platform)} ${problem.problemId}`}
        description="代码会使用本站当前正式数据评测；失败时草稿仍会保留。"
        language={submitLanguage}
        languageOptions={(() => {
          const platformLangs: PlatformLanguage[] = problem.allowedLanguages
            ? JSON.parse(problem.allowedLanguages)
            : []
          return (platformLangs.length > 0
            ? platformLangs.map(language => ({ value: language.id, label: language.name }))
            : LANGUAGE_OPTIONS.filter(option => option.value).map(option => ({ value: option.value, label: option.label })))
        })()}
        onLanguageChange={setSubmitLanguage}
        code={submitCode}
        onCodeChange={setSubmitCode}
        draftKey={`${user?.userId || 'account'}:problem:${problem.id}`}
        submitLoading={submitLoading}
        onSubmit={() => void handleSubmitCode()}
      />

      {/* 翻译弹窗 */}
      {showTranslateModal && (
        <TranslateModal
          currentLang={currentStatement?.language || 'zh'}
          onConfirm={handleTranslate}
          onCancel={() => setShowTranslateModal(false)}
          loading={aiLoading === 'translate'}
        />
      )}

      {/* 提交详情弹窗 */}
      <SubmissionDetailModal
        isOpen={detailSubmissionId !== null}
        onClose={() => setDetailSubmissionId(null)}
        submissionId={detailSubmissionId}
        viewRole={role}
      />
      <DetailDialog isOpen={admissionOpen} onClose={() => setAdmissionOpen(false)} title="平台收录申请记录">
        {admissionOpen && <ProblemAdmissionHistoryPanel problemId={problem.id} />}
      </DetailDialog>
    </div>
    </div>
  )
}
