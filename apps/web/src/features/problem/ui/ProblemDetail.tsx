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
import { problemManagementHref, safeProblemReturnTo } from '../model/problemManagementRouting'
import { getPublishStatusPresentation, getVisibilityPresentation } from '../model/problemVisibilityPresentation'
import { MarkdownRenderer } from '@/components/ui/MarkdownRenderer'
import { useToast } from '@/components/ui/Toast'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { ProblemPublishedTags } from './ProblemPublishedTags'
import { PlatformAdmissionDialog, problemDetailAdmissionAction } from './PlatformAdmissionDialog'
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
import { problemSubmissionLanguageUrl, useSubmissionLanguageChoices } from '../api/useSubmissionLanguageChoices'
import { JUDGE_RESULT_OPTIONS, getLanguageLabel } from '@/lib/judge-constants'
import { TranslateModal } from './TranslateModal'
import { SubmissionDetailModal, SubmissionCodeDialog, submitProblem } from '@/features/submission'
import { SubmissionIoFields, type SubmissionIoValue } from '@/features/submission/ui/SubmissionIoFields'
import { UserProblemContentPanel } from './UserProblemContentPanel'
import { StatementVersionWorkspace } from './StatementVersionWorkspace'
import { officialStatementAiId } from './statement-ai-target'
import { ProblemHackPanel } from './ProblemHackPanel'
import { SolutionEditorialPanel } from '@/features/solution-review'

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
  libraryScope?: 'platform' | 'organization' | 'personal'
  ownerId: number
  ownerType: string
  ownerName: string
  ojBindings: string | null
  allowedLanguages: string | null  // JSON string: PlatformLanguage[]
  createdAt: string
  permissions: {
    canEdit: boolean
    canPublish: boolean
    canApplyAdmission?: boolean
    canSubmit?: boolean
    canContributePrograms?: boolean
    canContributeData?: boolean
  }
  platformAdmission?: {
    id: string
    status: string
    revision: number
    approvedProblemId: number | null
    approvedProblemPublic?: boolean
    reviewNote: string | null
  } | null
  hack?: { enabled: boolean; acceptedCount: number; canHack: boolean; mode: 'acm' | 'oi' }
  readiness?: { stable: boolean; published: boolean }
  legacyIoSuggestion?: { inputFilename: string | null; outputFilename: string | null } | null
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

const VALID_TABS = ['statement', 'solution', 'attachments', 'records', 'hack', 'tags'] as const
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
  const [submitLanguage, setSubmitLanguage] = useState('')
  const [submitIo, setSubmitIo] = useState<SubmissionIoValue>({ inputFilename: null, outputFilename: null })
  const [submitIoExpanded, setSubmitIoExpanded] = useState(false)
  const [submitOpen, setSubmitOpen] = useState(false)
  const languageChoices = useSubmissionLanguageChoices(
    submitOpen && problem ? problemSubmissionLanguageUrl(String(problem.id), 'practice') : null,
    submitLanguage, setSubmitLanguage,
  )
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
  const [admissionDialogMode, setAdmissionDialogMode] = useState<'apply' | 'resubmit' | 'detail' | null>(null)
  const [aiLoading, setAiLoading] = useState<'translate' | 'format' | null>(null)
  const [aiError, setAiError] = useState<string | null>(null)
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
      if (!background) {
        const suggested = result.legacyIoSuggestion ?? null
        setSubmitIo({
          inputFilename: suggested?.inputFilename ?? null,
          outputFilename: suggested?.outputFilename ?? null,
        })
        setSubmitIoExpanded(Boolean(suggested && (suggested.inputFilename || suggested.outputFilename)))
      }
      if (result.permissions.canEdit) void fetchAiUsage()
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
    if ((submitIo.inputFilename !== null && !submitIo.inputFilename.trim()) || (submitIo.outputFilename !== null && !submitIo.outputFilename.trim())) {
      toast.error('请填写完整的输入或输出文件名，或切回标准输入输出')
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
        inputFilename: submitIo.inputFilename?.trim() || null,
        outputFilename: submitIo.outputFilename?.trim() || null,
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
          <p>如遇网络异常，请点击重新加载重试。</p>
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
  const publishMeta = getPublishStatusPresentation(problem.status, problem.libraryScope)
  const visibilityMeta = getVisibilityPresentation(problem.visibility, problem.status, problem.libraryScope)
  const showVisibilityMeta = canModify() || problem.libraryScope !== 'platform' || problem.visibility !== 'public' || problem.status !== 'published'
  const metadata: ActivityMetadataItem[] = [
    { label: '难度', value: formatProblemDifficulty(problem.difficulty) },
    ...(showVisibilityMeta ? [
      { label: '发布状态', value: publishMeta.text },
      { label: '可见范围', value: visibilityMeta.text },
    ] : []),
    ...(problem.timeLimit ? [{ label: '时间限制', value: `${problem.timeLimit} ms` }] : []),
    ...(problem.memoryLimit ? [{ label: '空间限制', value: `${problem.memoryLimit} MB` }] : []),
  ]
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
            actions={(canModify() || problem.permissions.canApplyAdmission) && <div className={unifiedStyles.u11}>
              {problem.permissions.canApplyAdmission && (() => {
                const action = problemDetailAdmissionAction(problem.platformAdmission)
                return (
                  <Button
                    variant="outline"
                    onClick={() => {
                      if (action.mode === 'view_platform' && problem.platformAdmission?.approvedProblemId) {
                        router.push(`${pathPrefix}/problems/${problem.platformAdmission.approvedProblemId}`)
                        return
                      }
                      setAdmissionDialogMode(action.mode === 'view_platform' ? 'detail' : action.mode)
                    }}
                  >
                    {action.label}
                  </Button>
                )
              })()}
              {canModify() && <Button variant="primary" title="修改标题、来源、题面、题解、附件和评测设置" onClick={() => router.push(problemManagementHref(pathPrefix, problemId, { returnTo: pathname }))}>编辑题目</Button>}
            </div>}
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
              题面
            </Button>
            <Button variant="ghost"
              onClick={() => handleTabChange('solution')}
              className={unifiedStyles.tabButton} aria-current={activeTab === 'solution' ? 'page' : undefined}
            >
              官方题解
            </Button>
            <Button variant="ghost"
              onClick={() => handleTabChange('records')}
              className={unifiedStyles.tabButton} aria-current={activeTab === 'records' ? 'page' : undefined}
            >
              提交记录
            </Button>
            <Button variant="ghost"
              onClick={() => { handleTabChange('attachments'); setHasVisitedAttachments(true) }}
              className={unifiedStyles.tabButton} aria-current={activeTab === 'attachments' ? 'page' : undefined}
            >
              附件{attachments.length > 0 && !hasVisitedAttachments ? `（${attachments.length}）` : ''}
            </Button>
            {problem.hack && (problem.permissions.canSubmit || canModify()) && <Button variant="ghost"
              onClick={() => handleTabChange('hack')}
              className={unifiedStyles.tabButton} aria-current={activeTab === 'hack' ? 'page' : undefined}
            >
              贡献数据{problem.hack.acceptedCount > 0 ? `（${problem.hack.acceptedCount}）` : ''}
            </Button>}
          </div>

          {/* 思路记录按钮 */}
          <Button variant="ghost"
            onClick={() => router.push(`${pathPrefix}/problems/${problemId}/note`)}
            className={unifiedStyles.u19}
          >
            我的思路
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
                <summary>编辑我的思路</summary>
                <p className={unifiedStyles.u26}>个人思路独立保存，可以单独授权活动使用，不会修改官方题解。</p>
                <UserProblemContentPanel problemId={problemId} />
              </details>}
            </>
          )}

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
            {(() => {
              const dataNotReady = problem.readiness?.stable === false
              const canSubmitNow = Boolean(problem.permissions.canSubmit) && !dataNotReady
              const disabledReason = dataNotReady
                ? '本题尚未配置正式测试数据，暂不可提交'
                : !problem.permissions.canSubmit
                  ? '当前账号暂不可提交此题'
                  : null
              return (
                <>
                  <Button
                    variant="primary"
                    fullWidth
                    disabled={!canSubmitNow}
                    onClick={() => setSubmitOpen(true)}
                    aria-haspopup="dialog"
                  >
                    提交代码
                  </Button>
                  {disabledReason && (
                    <p className={unifiedStyles.submitDisabledNote} role="status">
                      {disabledReason}
                    </p>
                  )}
                </>
              )
            })()}
          </div>
        </div>
      </div>{/* /flex container */}

      <SubmissionCodeDialog
        isOpen={submitOpen}
        onClose={() => setSubmitOpen(false)}
        title={`提交代码 · ${ojPlatformDisplayName(problem.platform)} ${problem.problemId}`}
        language={submitLanguage}
        languageOptions={languageChoices.languageOptions}
        languageMessage={languageChoices.languageMessage}
        submitDisabled={
          languageChoices.blocked
          || (submitIo.inputFilename !== null && !submitIo.inputFilename.trim())
          || (submitIo.outputFilename !== null && !submitIo.outputFilename.trim())
        }
        onLanguageChange={setSubmitLanguage}
        code={submitCode}
        onCodeChange={setSubmitCode}
        draftKey={`${user?.userId || 'account'}:problem:${problem.id}`}
        afterEditor={
          <div className={unifiedStyles.ioToggleBox}>
            <div className={unifiedStyles.ioSummaryRow}>
              <span className={unifiedStyles.ioSummaryText}>
                输入输出：{submitIo.inputFilename ? `文件输入 (${submitIo.inputFilename})` : '标准输入'} / {submitIo.outputFilename ? `文件输出 (${submitIo.outputFilename})` : '标准输出'}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-expanded={submitIoExpanded}
                onClick={() => setSubmitIoExpanded(prev => !prev)}
              >
                {submitIoExpanded ? '收起文件 IO' : '文件 IO 设置'}
              </Button>
            </div>
            {submitIoExpanded && (
              <SubmissionIoFields
                value={submitIo}
                onChange={setSubmitIo}
                legacySuggested={Boolean(problem.legacyIoSuggestion)}
                disabled={submitLoading}
              />
            )}
          </div>
        }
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

      {problem.permissions.canApplyAdmission && (
        <PlatformAdmissionDialog
          isOpen={admissionDialogMode !== null}
          mode={admissionDialogMode || 'apply'}
          problemId={problemId}
          admissionId={problem.platformAdmission?.id ?? null}
          hrefPrefix={pathPrefix}
          onClose={() => setAdmissionDialogMode(null)}
          onCompleted={() => void fetchProblem()}
        />
      )}
    </div>
    </div>
  )
}
