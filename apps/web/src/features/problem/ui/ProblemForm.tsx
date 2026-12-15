'use client'

import { publicErrorMessage } from '@/lib/humanErrors'
import { libraryTargetForWorkspace, type LibraryScope } from '../model/problemLibraries'
import { createClientUUID } from '@/lib/uuid'

import { ArrowLeft } from 'lucide-react'
import { useAuth } from '@/features/auth'
import { isFetchablePlatform, normalizeOjPlatformKey, ojPlatformDisplayName } from '@/lib/oj-platforms'
import { saveBlobDownload } from '@/lib/download'
import { ProblemPrimaryIdentity, type ProblemPrimaryIdentityValue } from './ProblemPrimaryIdentity'
import { readEditorBindings } from '../model/problemEditorBindings'
import { contentBaseline, savedContentBasis } from '../model/problemContentBaseline'
import { parseProblemManagementLocation, problemManagementHref, type ProblemManagementSection } from '../model/problemManagementRouting'
import { useCallback, useState, useEffect, useRef } from 'react'
import collisionStyles from './ProblemForm.collision.module.css'
import unifiedStyles from './ProblemForm.unified.module.css'
import { Button } from '@/components/ui/Button'
import { Input, Select } from '@/components/ui/FormControls'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useToast } from '@/components/ui/Toast'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { JudgeSettingsTab, JudgeSettingsTabHandle } from './JudgeSettingsTab'
import { currentWorkspacePrefix } from '@/lib/workspacePath'
import { useUnsavedChanges } from '@/components/navigation/UnsavedChangesProvider'
import { ProblemContentVersions, type ContentPdfError, type ProblemContentVersion } from './ProblemContentVersions'
import { ProblemPublishingSettings, type ProblemOjBinding } from './ProblemPublishingSettings'
import { ProblemAttachments, type AttachmentUploadError, type ProblemAttachmentItem } from './ProblemAttachments'
import { ProblemSamplePreview } from './ProblemSamplePreview'
import { ProblemTagPanel } from './ProblemTagPanel'
import { ProblemReleaseWorkbench } from './ProblemReleaseWorkbench'
import { getPublishStatusPresentation, getVisibilityPresentation } from '../model/problemVisibilityPresentation'
import { createProblem, getProblemEditorDetail, updateProblem } from '../api/problemEditorApi'
import type { ProblemAttachment, ProblemEditorMutation, ProblemEditorDetail } from '@oi-manager/contracts'
import {
  deleteProblemAttachment, downloadOjProblemAttachment, downloadProblemAttachment, fetchOjProblem,
  listProblemAttachments, uploadProblemAttachment, uploadProblemStatementPdf,
} from '../api/problemFilesApi'

type OjBinding = ProblemOjBinding
interface OjAttachment { filename: string; downloadLink: string }
type Statement = ProblemContentVersion
interface ProblemFormProps {
  mode: 'create' | 'edit'
  role: 'teacher' | 'student' | 'admin'
  problemId?: string
}

const requestErrorMessage = publicErrorMessage

const problemDraftBootstraps = new Map<string, ReturnType<typeof createProblem>>()
type EditorDraft = Omit<ProblemEditorMutation, 'expectedUpdatedAt'>

/** Changing account, workspace or target must not reuse another editor's version or draft. */
export function ProblemForm(props: ProblemFormProps) {
  const { sessionKey } = useAuth()
  const pathname = usePathname()
  const prefix = currentWorkspacePrefix(pathname, props.role === 'admin' ? '/platform-admin' : '/personal')
  return <ProblemFormEditor key={`${sessionKey}:${prefix}:${props.mode}:${props.problemId || 'new'}`} {...props} />
}

function ProblemFormEditor({ mode, role, problemId }: ProblemFormProps) {
  const { user, sessionKey } = useAuth()
  const userId = user?.userId
  const editorVersionRef = useRef('')
  const contentBasisRef = useRef<ProblemEditorDetail | null>(null)
  const saveQueueRef = useRef<Promise<unknown>>(Promise.resolve())
  const contextRef = useRef('')
  const loadRequestRef = useRef(0)
  const attachmentRequestRef = useRef(0)
  const invalidateRequests = useCallback(() => {
    loadRequestRef.current++
    attachmentRequestRef.current++
  }, [])
  const manualSaveRef = useRef(false)
  const fingerprintRef = useRef('')
  const [primaryIdentity, setPrimaryIdentity] = useState<ProblemPrimaryIdentityValue>({ platform: '', problemId: '' })
  const [identityDraft, setIdentityDraft] = useState<ProblemPrimaryIdentityValue>({ platform: '', problemId: '' })
  const [editingIdentity, setEditingIdentity] = useState(false)
  const [identityEditable, setIdentityEditable] = useState(false)
  const [stableReady, setStableReady] = useState(false)
  const [editorError, setEditorError] = useState('')
  const [bindingsError, setBindingsError] = useState('')
  const [loadError, setLoadError] = useState('')
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const toast = useToast()
  const [saving, setSaving] = useState(false)
  const [autoSaveStatus, setAutoSaveStatus] = useState<'idle' | 'dirty' | 'saving' | 'saved' | 'failed'>('idle')
  const savedFingerprintRef = useRef<string | null>(null)
  const loadedProblemIdRef = useRef<string | null>(null)
  const fingerprintProblemIdRef = useRef<string | null>(null)
  const judgeSettingsRef = useRef<JudgeSettingsTabHandle>(null)
  const [loading, setLoading] = useState(true)
  const initialLocation = parseProblemManagementLocation(searchParams, currentWorkspacePrefix(pathname, role === 'admin' ? '/platform-admin' : '/personal'))
  const [activeTab, setActiveTab] = useState<ProblemManagementSection>(initialLocation.section)
  const [canPublish, setCanPublish] = useState(false)
  const [canChangeVisibility, setCanChangeVisibility] = useState(false)
  const [publicationConfirm, setPublicationConfirm] = useState(false)
  const [uploadingPdf, setUploadingPdf] = useState<{ kind: 'statement' | 'solution'; index: number } | null>(null)
  const [pdfUploadError, setPdfUploadError] = useState<(ContentPdfError & { kind: 'statement' | 'solution' }) | null>(null)
  const [attachments, setAttachments] = useState<ProblemAttachment[]>([])
  const [attachmentsLoading, setAttachmentsLoading] = useState(false)
  const [uploadingAttachment, setUploadingAttachment] = useState(false)
  const [attachmentUploadError, setAttachmentUploadError] = useState<AttachmentUploadError | null>(null)
  const [downloadingAttachmentId, setDownloadingAttachmentId] = useState<number | null>(null)
  const [deleteAttachmentConfirm, setDeleteAttachmentConfirm] = useState<{ isOpen: boolean; attachmentId: number | null }>({ isOpen: false, attachmentId: null })
  const [judgeVisited, setJudgeVisited] = useState(initialLocation.section !== 'content')
  const pathPrefix = currentWorkspacePrefix(pathname, role === 'admin' ? '/platform-admin' : '/personal')
  const [libraryScope, setLibraryScope] = useState<LibraryScope>(libraryTargetForWorkspace(pathPrefix).scope)
  const editorContext = `${sessionKey}:${pathPrefix}:${problemId || 'new'}`
  const canonicalEditorReady = mode !== 'edit' || pathname.endsWith('/manage')

  useEffect(() => {
    // Setup must restore this after Strict Mode's cleanup/setup cycle.
    contextRef.current = editorContext
    return () => {
      contextRef.current = ''
      invalidateRequests()
    }
  }, [editorContext, invalidateRequests])

  // Materialize a private draft before uploading assets. Share only the request
  // for this exact authenticated editor, not a process-wide anonymous draft.
  useEffect(() => {
    if (mode !== 'create' || !userId) return
    let cancelled = false
    const context = editorContext
    const draftRequestId = searchParams.get('draftRequestId')
    if (!draftRequestId) {
      const params = new URLSearchParams(searchParams.toString())
      params.set('draftRequestId', createClientUUID())
      router.replace(`${pathPrefix}/problems/new?${params}`)
      return
    }
    const requestKey = `${context}:${draftRequestId}`
    const bootstrap = async () => {
      const request = problemDraftBootstraps.get(requestKey) || createProblem({ targetLibrary: libraryTargetForWorkspace(pathPrefix), platform: 'carits', title: '未命名题目', status: 'draft', statements: [], solutions: [], draftRequestId })
      problemDraftBootstraps.set(requestKey, request)
      try {
        const result = await request
        if (cancelled || contextRef.current !== context) return
        if (!result.ok || !result.data.id) {
          setLoadError(result.ok ? '无法创建题目草稿，请返回题库后重试' : result.error.userMessage)
          setLoading(false)
          return
        }
        router.replace(problemManagementHref(pathPrefix, String(result.data.id), { newDraft: true }))
      } catch (error) {
        if (cancelled || contextRef.current !== context) return
        setLoadError(requestErrorMessage(error, '创建结果待确认，请先返回题库核对草稿，避免重复创建'))
        setLoading(false)
      } finally {
        window.setTimeout(() => {
          if (problemDraftBootstraps.get(requestKey) === request) problemDraftBootstraps.delete(requestKey)
        }, 1000)
      }
    }
    void bootstrap()
    return () => { cancelled = true }
  }, [mode, pathPrefix, router, editorContext, userId, searchParams])

  const location = parseProblemManagementLocation(searchParams, pathPrefix)
  useEffect(() => {
    const parsed = parseProblemManagementLocation(searchParams, pathPrefix)
    setActiveTab(parsed.section)
    if (parsed.section !== 'content') setJudgeVisited(true)
    if (mode === 'edit' && problemId && !pathname.endsWith('/manage')) {
      router.replace(problemManagementHref(pathPrefix, problemId, { ...parsed, newDraft: searchParams.get('new') === '1' }), { scroll: false })
    }
  }, [searchParams, pathPrefix, problemId, mode, pathname, router])

  const handleTabChange = (section: ProblemManagementSection) => {
    setActiveTab(section)
    if (section !== 'content') setJudgeVisited(true)
    if (problemId) router.push(problemManagementHref(pathPrefix, problemId, { section, returnTo: location.returnTo, newDraft: searchParams.get('new') === '1' }), { scroll: false })
  }

  const [form, setForm] = useState<{
    title: string; platform: string; timeLimit: string; memoryLimit: string
    visibility: string; status: 'draft' | 'active' | 'published' | 'archived'
  }>({ title: '', platform: '', timeLimit: '1000', memoryLimit: '256', visibility: 'private', status: 'draft' })
  const [statements, setStatements] = useState<Statement[]>([])
  const [solutions, setSolutions] = useState<Statement[]>([])
  const [ojBindings, setOjBindings] = useState<OjBinding[]>([])

  const buildProblemPayload = (): EditorDraft => {
    const data: EditorDraft = {
      title: form.title.trim() || '未命名题目',
      statements: statements.map(s => ({ id: s.id, format: s.format, language: s.language, content: s.content, fileUrl: s.fileUrl, isVisible: s.isVisible })),
      solutions: solutions.map(s => ({ id: s.id, format: s.format, language: s.language, content: s.content, fileUrl: s.fileUrl, isVisible: s.isVisible })),
    }
    // Omission preserves unreadable historical data. [] is reserved for an
    // intentionally empty, successfully loaded binding editor.
    if (!bindingsError) {
      data.ojBindings = ojBindings.filter(binding => binding.platform || binding.problemId.trim()).map(binding => ({
        ...binding, platform: normalizeOjPlatformKey(binding.platform) || binding.platform, problemId: binding.problemId.trim(),
      }))
    }
    if (editingIdentity && (identityDraft.platform !== primaryIdentity.platform || identityDraft.problemId.trim() !== primaryIdentity.problemId)) {
      data.platform = identityDraft.platform
      data.problemId = identityDraft.problemId.trim()
    }
    return data
  }

  const currentFingerprint = JSON.stringify(buildProblemPayload())
  fingerprintRef.current = currentFingerprint
  const formDirty = savedFingerprintRef.current !== null && savedFingerprintRef.current !== currentFingerprint
  const { requestNavigation } = useUnsavedChanges(`problem-draft:${problemId || 'new'}`, formDirty || saving || autoSaveStatus === 'saving', `${currentFingerprint}\u0000${autoSaveStatus}`)
  useEffect(() => {
    if (loading || loadError || mode !== 'edit' || loadedProblemIdRef.current !== problemId || fingerprintProblemIdRef.current === problemId) return
    savedFingerprintRef.current = currentFingerprint
    fingerprintProblemIdRef.current = problemId || null
    setAutoSaveStatus('saved')
  }, [currentFingerprint, loading, loadError, mode, problemId])

  const [fetchingFromOj, setFetchingFromOj] = useState(false)
  const [importSource, setImportSource] = useState<OjBinding | null>(null)
  const [remoteAttachments, setRemoteAttachments] = useState<OjAttachment[]>([])
  const [downloadingAttachment, setDownloadingAttachment] = useState<string | null>(null)

  useEffect(() => {
    if (mode === 'edit' && problemId && canonicalEditorReady) {
      void fetchProblem()
      void fetchAttachments()
    }
    // Fetch functions intentionally belong to the keyed editor instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, problemId, editorContext, canonicalEditorReady])

  const persistEditorDraft = (draft: EditorDraft) => {
    const context = editorContext
    const fingerprint = JSON.stringify(draft)
    const task = saveQueueRef.current.catch(() => undefined).then(async () => {
      if (contextRef.current !== context || !problemId || !editorVersionRef.current || loadedProblemIdRef.current !== problemId) {
        throw new Error('编辑上下文已改变或题目未加载，请重新打开题目')
      }
      setAutoSaveStatus('saving')
      const result = await updateProblem(problemId, { ...draft, expectedUpdatedAt: editorVersionRef.current })
      if (contextRef.current !== context) return result
      if (!result.ok) {
        setAutoSaveStatus('failed')
        setEditorError(result.error.userMessage || '保存失败，草稿已保留')
        return result
      }
      editorVersionRef.current = result.data.updatedAt
      if (contentBasisRef.current) {
        contentBasisRef.current = { ...contentBasisRef.current, ...savedContentBasis(contentBasisRef.current, { ...draft, expectedUpdatedAt: result.data.updatedAt }, result.data), updatedAt: result.data.updatedAt }
      }
      savedFingerprintRef.current = fingerprint
      if (draft.platform !== undefined && fingerprintRef.current === fingerprint) {
        const identity = { platform: result.data.platform, problemId: result.data.problemId }
        setPrimaryIdentity(identity)
        setIdentityDraft(identity)
        setEditingIdentity(false)
        const { platform: _platform, problemId: _number, ...content } = draft
        savedFingerprintRef.current = JSON.stringify(content)
      }
      if (draft.status === 'published' || draft.status === 'archived') setIdentityEditable(false)
      setEditorError('')
      setAutoSaveStatus(fingerprintRef.current === fingerprint ? 'saved' : 'dirty')
      return result
    })
    saveQueueRef.current = task
    return task
  }

  const fetchProblem = async () => {
    const context = editorContext
    const requestId = ++loadRequestRef.current
    const current = () => contextRef.current === context && loadRequestRef.current === requestId
    try {
      setLoading(true)
      setLoadError('')
      const p = await getProblemEditorDetail(problemId || '')
      if (!current()) return
      if (!p.permissions.canEdit) {
        setLoadError('你没有权限编辑这道题')
        router.replace(`${pathPrefix}/problems/${problemId}`)
        return
      }
      editorVersionRef.current = p.updatedAt
      contentBasisRef.current = p
      const identity = { platform: p.platform, problemId: p.problemId }
      setPrimaryIdentity(identity)
      setIdentityDraft(identity)
      setEditingIdentity(false)
      setIdentityEditable(p.permissions.canEditIdentity)
      setLibraryScope(p.libraryScope)
      setCanPublish(p.permissions.canPublish)
      setCanChangeVisibility(Boolean(p.permissions.canChangeVisibility))
      setStableReady(p.readiness.stable)
      setForm({
        title: p.title, platform: p.platform || '',
        timeLimit: p.timeLimit?.toString() ?? '1000', memoryLimit: p.memoryLimit?.toString() ?? '256',
        visibility: p.visibility || 'private', status: p.status,
      })
      const bindings = readEditorBindings(p.ojBindings)
      setBindingsError(bindings.ok ? '' : bindings.message)
      setOjBindings(bindings.ok ? bindings.bindings : [])
      const normalizeContent = (item: (typeof p.statements)[number]): Statement => ({
        id: item.id, format: item.format, language: item.language,
        content: item.content ?? null, fileUrl: item.fileUrl ?? null, isVisible: item.isVisible ?? true,
      })
      setStatements(p.statements.map(normalizeContent))
      setSolutions(p.solutions.map(normalizeContent))
      loadedProblemIdRef.current = problemId || null
    } catch (error) {
      if (current()) setLoadError(requestErrorMessage(error, '题目加载失败，未开放空白编辑器；请重试'))
    } finally {
      if (current()) setLoading(false)
    }
  }

  const reconcileAppliedVersion = async () => {
    const context = editorContext
    const basis = contentBasisRef.current
    const version = editorVersionRef.current
    if (!basis || !problemId) return
    try {
      const latest = await getProblemEditorDetail(problemId)
      if (contextRef.current !== context || contentBasisRef.current !== basis || editorVersionRef.current !== version) return
      if (contentBaseline(latest) !== contentBaseline(basis)) {
        setEditorError('题目内容已被其他管理员修改，当前草稿已保留，请核对后再保存')
        return
      }
      editorVersionRef.current = latest.updatedAt
      contentBasisRef.current = latest
    } catch (error) {
      if (contextRef.current === context) setEditorError(requestErrorMessage(error, '评测配置已生效，但题目内容版本尚未核对，草稿已保留'))
    }
  }

  const fetchAttachments = async () => {
    if (!problemId) return
    const context = editorContext
    const requestId = ++attachmentRequestRef.current
    const current = () => contextRef.current === context && attachmentRequestRef.current === requestId
    try {
      setAttachmentsLoading(true)
      const result = await listProblemAttachments(problemId)
      if (current()) setAttachments(result)
    } catch (error) {
      if (current()) toast.error(requestErrorMessage(error, '附件加载失败'))
    } finally {
      if (current()) setAttachmentsLoading(false)
    }
  }

  const handleChange = (field: string, value: string | boolean) => setForm(prev => ({ ...prev, [field]: value }))
  // Keep callbacks passed to the judge settings panel stable. The panel loads
  // its initial configuration in an effect; recreating these callbacks on
  // every parent render would restart that request after every loaded field.
  const handleTimeLimitChange = useCallback((value: string) => {
    setForm(prev => ({ ...prev, timeLimit: value }))
  }, [])
  const handleMemoryLimitChange = useCallback((value: string) => {
    setForm(prev => ({ ...prev, memoryLimit: value }))
  }, [])
  const addStatement = (format: 'markdown' | 'pdf', language: 'zh' | 'en' | null) => {
    setStatements(prev => prev.some(s => s.format === format && s.language === language) ? prev : [
      ...prev, { format, language, content: null, fileUrl: null, isVisible: true },
    ])
  }
  const addSolution = (format: 'markdown' | 'pdf', language: 'zh' | 'en' | null) => {
    setSolutions(prev => prev.some(s => s.format === format && s.language === language) ? prev : [
      ...prev, { format, language, content: null, fileUrl: null, isVisible: true },
    ])
  }
  const updateStatement = (index: number, updates: Partial<Statement>) => {
    setStatements(prev => prev.map((item, i) => i === index ? { ...item, ...updates } : item))
  }
  const updateSolution = (index: number, updates: Partial<Statement>) => {
    setSolutions(prev => prev.map((item, i) => i === index ? { ...item, ...updates } : item))
  }
  const removeStatement = (index: number) => setStatements(current => current.filter((_, i) => i !== index))
  const removeSolution = (index: number) => setSolutions(current => current.filter((_, i) => i !== index))

  const uploadPdf = async (type: 'statement' | 'solution', index: number, file: File) => {
    if (!problemId) return
    const context = editorContext
    const target = (type === 'statement' ? statements : solutions)[index]
    if (!target) return
    setUploadingPdf({ kind: type, index })
    setPdfUploadError(current => (current?.kind === type && current.index === index ? null : current))
    try {
      const result = await uploadProblemStatementPdf(problemId, type, file)
      if (contextRef.current !== context) return
      if (!result.success || !result.data) throw new Error('PDF 上传失败')
      const uploaded = result.data
      const apply = (items: Statement[]) => items.map(item => item === target
        ? { ...item, fileUrl: uploaded.fileUrl, id: uploaded.id } : item)
      // Never attach a late upload to the different row now occupying this index.
      if (type === 'statement') setStatements(apply)
      else setSolutions(apply)
      toast.success('PDF 上传成功')
    } catch (error) {
      if (contextRef.current === context) {
        const userMessage = requestErrorMessage(error, 'PDF 上传失败，请重试')
        setPdfUploadError({ kind: type, index, userMessage, file })
        toast.error(userMessage)
      }
    } finally {
      if (contextRef.current === context) {
        setUploadingPdf(current => (current?.kind === type && current.index === index ? null : current))
      }
    }
  }

  const handleDownloadFileUrl = async (fileUrl: string, fileName: string, attachmentId?: number) => {
    const context = editorContext
    if (attachmentId !== undefined) setDownloadingAttachmentId(attachmentId)
    try {
      if (fileUrl.startsWith('/api/files/')) {
        const result = await downloadProblemAttachment(fileUrl)
        if (contextRef.current !== context) return
        saveBlobDownload(result.blob, fileName)
      } else {
        window.open(`${process.env.NEXT_PUBLIC_API_URL || ''}${fileUrl}`, '_blank', 'noopener,noreferrer')
      }
    } catch (error) {
      if (contextRef.current === context) toast.error(requestErrorMessage(error, '文件下载失败，请重试'))
    } finally {
      if (contextRef.current === context && attachmentId !== undefined) setDownloadingAttachmentId(null)
    }
  }

  const importChoices = [primaryIdentity, ...ojBindings].filter(item => isFetchablePlatform(item.platform) && item.problemId)
  const handleFetchFromOj = async (binding: OjBinding) => {
    setImportSource(null)
    const context = editorContext
    try {
      setFetchingFromOj(true)
      const problem = await fetchOjProblem(binding.platform, binding.problemId.trim())
      if (contextRef.current !== context) return
      setForm(prev => ({
        ...prev, title: problem.title || prev.title,
        timeLimit: problem.timeLimit ? String(problem.timeLimit) : prev.timeLimit,
        memoryLimit: problem.memoryLimit ? String(problem.memoryLimit) : prev.memoryLimit,
      }))
      if (problem.description) {
        setStatements(prev => prev.some(s => s.format === 'markdown' && s.language === 'zh') ? prev : [
          ...prev, { format: 'markdown', language: 'zh', content: problem.description ?? null, fileUrl: null, isVisible: true },
        ])
      }
      if (problem.attachments && problem.attachments.length > 0) {
        setRemoteAttachments(problem.attachments)
        toast.success(`已拉取题目：${problem.title}\n发现 ${problem.attachments.length} 个附件，请在附件标签页下载`)
      } else toast.success(`已拉取题目：${problem.title}`)
    } catch (error) {
      if (contextRef.current === context) toast.error(requestErrorMessage(error, '拉取失败'))
    } finally {
      if (contextRef.current === context) setFetchingFromOj(false)
    }
  }

  const handleDownloadRemoteAttachment = async (attachment: OjAttachment) => {
    if (!problemId) { toast.warning('请先保存题目后再下载附件'); return }
    const context = editorContext
    try {
      setDownloadingAttachment(attachment.filename)
      const result = await downloadOjProblemAttachment({ problemId, url: attachment.downloadLink, filename: attachment.filename })
      if (contextRef.current !== context) return
      if (result.ok) {
        setRemoteAttachments(prev => prev.filter(a => a.filename !== attachment.filename))
        void fetchAttachments()
        toast.success(`附件 "${attachment.filename}" 下载成功`)
      } else toast.error(result.error.userMessage || '下载失败')
    } catch (error) {
      if (contextRef.current === context) toast.error(requestErrorMessage(error, '下载失败'))
    } finally {
      if (contextRef.current === context) setDownloadingAttachment(null)
    }
  }

  const uploadAttachmentFile = async (file: File) => {
    if (!problemId) return
    const maxBytes = 50 * 1024 * 1024
    if (file.size > maxBytes) {
      const userMessage = `文件「${file.name}」超过 50MB 限制，请压缩后重试`
      setAttachmentUploadError({ file, userMessage })
      toast.error(userMessage)
      return
    }
    const context = editorContext
    setAttachmentUploadError(null)
    try {
      setUploadingAttachment(true)
      const result = await uploadProblemAttachment(problemId, file)
      if (contextRef.current !== context) return
      if (result.success) {
        void fetchAttachments()
        toast.success(`已上传附件「${file.name}」`)
      } else {
        const userMessage = result.message || '附件上传失败，请重试'
        setAttachmentUploadError({ file, userMessage })
        toast.error(userMessage)
      }
    } catch (error) {
      if (contextRef.current === context) {
        const userMessage = requestErrorMessage(error, '附件上传失败，请重试')
        setAttachmentUploadError({ file, userMessage })
        toast.error(userMessage)
      }
    } finally {
      if (contextRef.current === context) setUploadingAttachment(false)
    }
  }

  const handleAttachmentUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    await uploadAttachmentFile(file)
  }

  const handleDownloadLocalAttachment = (attachment: ProblemAttachmentItem) => {
    if (!attachment.fileUrl) return
    void handleDownloadFileUrl(attachment.fileUrl, attachment.fileName, attachment.id)
  }

  const handleAttachmentDelete = (attachmentId: number) => setDeleteAttachmentConfirm({ isOpen: true, attachmentId })
  const confirmDeleteAttachment = async () => {
    const attachmentId = deleteAttachmentConfirm.attachmentId
    if (!attachmentId || !problemId) return
    const context = editorContext
    setDeleteAttachmentConfirm({ isOpen: false, attachmentId: null })
    try {
      await deleteProblemAttachment(problemId, String(attachmentId))
      if (contextRef.current === context) void fetchAttachments()
    } catch (error) {
      if (contextRef.current === context) toast.error(requestErrorMessage(error, '删除失败'))
    }
  }

  const handleSubmit = async () => {
    if (manualSaveRef.current || loading || loadError) return
    if (!form.title.trim()) { toast.warning('请输入题目标题'); return }
    manualSaveRef.current = true
    const context = editorContext
    try {
      setSaving(true)
      const data = buildProblemPayload()
      if (mode === 'create' || !problemId) throw new Error('草稿尚未创建完成')
      if (!bindingsError && ojBindings.some(binding => Boolean(binding.platform) !== Boolean(binding.problemId.trim()))) {
        throw new Error('关联来源必须同时填写平台和题号')
      }
      const savedFingerprint = JSON.stringify(data)
      const result = await persistEditorDraft(data)
      if (contextRef.current !== context) return
      if (!result.ok) { toast.error(result.error.userMessage || '保存失败，草稿已保留'); return }
      if (fingerprintRef.current !== savedFingerprint && fingerprintRef.current !== savedFingerprintRef.current) {
        toast.success('当前版本已保存，后续修改仍在草稿中')
        return
      }
      fingerprintProblemIdRef.current = problemId
      setAutoSaveStatus('saved')
      judgeSettingsRef.current?.acceptContentVersion(result.data.updatedAt)
      toast.success(judgeSettingsRef.current?.isDirty() ? '题目内容已保存；评测配置修改尚未应用' : '题目内容已保存')
    } catch (error) {
      if (contextRef.current !== context) return
      setAutoSaveStatus('failed')
      setEditorError(requestErrorMessage(error, '保存失败，草稿已保留'))
      toast.error(requestErrorMessage(error, '保存失败，草稿已保留'))
    } finally {
      manualSaveRef.current = false
      if (contextRef.current === context) setSaving(false)
    }
  }


  const lastScrolledFocusRef = useRef<string | null>(null)
  useEffect(() => {
    if (!location.focus) {
      lastScrolledFocusRef.current = null
      return
    }
    if (loading || location.focus === 'identity') return
    const focusKey = `${activeTab}:${location.focus}`
    if (lastScrolledFocusRef.current === focusKey) return
    const frame = window.requestAnimationFrame(() => {
      const element = document.getElementById(`problem-manage-${location.focus}`)
      if (element && !element.closest('[hidden]')) {
        lastScrolledFocusRef.current = focusKey
        element.scrollIntoView({ block: 'nearest' })
        element.focus({ preventScroll: true })
      }
    })
    return () => window.cancelAnimationFrame(frame)
  }, [loading, activeTab, location.focus])

  const changePublication = async (status: 'published' | 'active' | 'draft') => {
    if (!problemId || saving || !canPublish || !editorVersionRef.current) return
    const context = editorContext
    const version = editorVersionRef.current
    setSaving(true)
    try {
      const result = await updateProblem(problemId, { status, expectedUpdatedAt: version })
      if (contextRef.current !== context) return
      if (!result.ok) { setEditorError(result.error.userMessage); return }
      editorVersionRef.current = result.data.updatedAt
      if (contentBasisRef.current) contentBasisRef.current = { ...contentBasisRef.current, status, updatedAt: result.data.updatedAt }
      setForm(current => ({ ...current, status }))
      setIdentityEditable(false)
      judgeSettingsRef.current?.acceptContentVersion(result.data.updatedAt)
      setEditorError('')
      toast.success(status === 'active' || status === 'published' ? '题目已发布' : '题目已撤回发布，当前为草稿')
    } catch (error) { if (contextRef.current === context) setEditorError(requestErrorMessage(error, '操作结果待确认，请核对题目状态，未保存输入已保留')) }
    finally { if (contextRef.current === context) setSaving(false) }
  }

  if (loading || !canonicalEditorReady) {
    return (
      <div className={unifiedStyles.loadingContainer}>
        <span className={['resource-skeleton-line', collisionStyles.u1].filter(Boolean).join(' ')} aria-label="内容正在准备" />
      </div>
    )
  }

  if (loadError) {
    return (
      <div className={unifiedStyles.editorPage}>
        <div className={unifiedStyles.editorContainer}>
          <div className={unifiedStyles.errorCard}>
            <p role="alert" className={unifiedStyles.headerAlert}>{loadError}</p>
            <div className={unifiedStyles.errorActions}>
              {mode === 'edit' && <Button type="button" onClick={() => void fetchProblem()}>重新加载</Button>}
              <Button type="button" variant="ghost" onClick={() => router.push(`${pathPrefix}/problems`)}>返回题库</Button>
            </div>
          </div>
        </div>
      </div>
    )
  }

  const publishBadge = getPublishStatusPresentation(form.status, libraryScope)
  const visibilityBadge = getVisibilityPresentation(form.visibility, form.status, libraryScope)
  const canManageVisibility = canChangeVisibility
  const effectiveVisibility = form.visibility === 'public' ? 'public' as const : 'private' as const
  const identityBadgeText = primaryIdentity.platform && primaryIdentity.problemId
    ? `${ojPlatformDisplayName(primaryIdentity.platform)} ${primaryIdentity.problemId}`
    : ''
  const handleVisibilityChanged = ({ visibility, updatedAt }: { visibility: 'public' | 'private'; updatedAt: string }) => {
    editorVersionRef.current = updatedAt
    if (contentBasisRef.current) {
      contentBasisRef.current = { ...contentBasisRef.current, visibility, updatedAt }
    }
    setForm(current => ({ ...current, visibility }))
    judgeSettingsRef.current?.acceptContentVersion(updatedAt)
  }

  return (
    <div className={unifiedStyles.editorPage}>
      <div className={unifiedStyles.editorContainer}>
        <div className={unifiedStyles.topBar}>
          <Button
            variant="ghost"
            size="sm"
            icon={<ArrowLeft size={16} aria-hidden="true" />}
            onClick={() => requestNavigation(location.returnTo || `${pathPrefix}/problems/${problemId}`)}
            className={unifiedStyles.backButton}
          >
            返回
          </Button>
          {(formDirty || saving) && (
            <span role="status" className={saving ? unifiedStyles.topStatus : unifiedStyles.topStatusDirty}>
              {saving ? '正在保存…' : '有未保存的修改'}
            </span>
          )}
        </div>

        <header className={unifiedStyles.managementHeader}>
          <div className={unifiedStyles.headerTitleRow}>
            <h2 className={unifiedStyles.headerTitle}>{form.title || '未命名题目'}</h2>
            <div className={unifiedStyles.headerBadges}>
              {identityBadgeText && <StatusBadge variant="neutral">{identityBadgeText}</StatusBadge>}
              <StatusBadge variant={publishBadge.variant}>{publishBadge.text}</StatusBadge>
              <StatusBadge variant={visibilityBadge.variant}>{visibilityBadge.text}</StatusBadge>
              <StatusBadge variant={stableReady ? 'success' : 'warning'}>
                {stableReady ? '正式数据已就绪' : '暂缺正式数据'}
              </StatusBadge>
            </div>
          </div>
          {editorError && <p role="alert" className={unifiedStyles.headerAlert}>{editorError}</p>}
        </header>

        <div className={unifiedStyles.managementLayout}>
          <nav className={unifiedStyles.managementNavigation} aria-label="题目管理分区">
            {([['content', '题目内容'], ['judge', '评测规则'], ['testdata', '测试数据'], ['publish', '检查与发布'], ['tags', '标签与难度'], ['contributions', '数据贡献']] as const).map(([section, label]) => (
              <Button
                key={section}
                className={section === 'tags' ? unifiedStyles.maintenanceStart : undefined}
                variant="ghost"
                type="button"
                aria-current={activeTab === section ? 'page' : undefined}
                onClick={() => handleTabChange(section)}
              >
                {label}
              </Button>
            ))}
          </nav>

          <div className={unifiedStyles.managementContent}>
            <section hidden={activeTab !== 'content'} aria-label="题目内容" className={unifiedStyles.contentStack}>
              <div className={unifiedStyles.metaPanel} id="problem-manage-identity" tabIndex={-1}>
                <ProblemPrimaryIdentity
                  current={primaryIdentity}
                  value={identityDraft}
                  editing={editingIdentity}
                  editable={identityEditable}
                  disabled={saving}
                  stable={stableReady}
                  published={form.status === 'published' || form.status === 'active'}
                  onEditing={setEditingIdentity}
                  onChange={setIdentityDraft}
                />

                <section className={unifiedStyles.metaSection} aria-label="题目基本信息">
                  <div className={unifiedStyles.metaSectionHeader}>
                    <h3 className={unifiedStyles.metaSectionTitle}>题目基本信息</h3>
                    {importChoices.length > 0 && (
                      <Select aria-label="从来源导入内容" className={unifiedStyles.compactSelect} value=""
                        disabled={fetchingFromOj || saving}
                        onChange={event => { if (event.target.value) setImportSource(importChoices[Number(event.target.value)]) }}>
                        <option value="">{fetchingFromOj ? '导入中…' : '从来源导入内容'}</option>
                        {importChoices.map((item, i) => (
                          <option key={i} value={i}>{ojPlatformDisplayName(item.platform)} {item.problemId}</option>
                        ))}
                      </Select>
                    )}
                  </div>
                  <div className={unifiedStyles.fieldGroup}>
                    <label htmlFor="problem-title-input" className={unifiedStyles.fieldLabel}>题目标题 *</label>
                    <Input
                      id="problem-title-input"
                      value={form.title}
                      onChange={event => handleChange('title', event.target.value)}
                      placeholder="请输入题目标题"
                    />
                  </div>
                </section>

                <ProblemPublishingSettings
                  problemId={problemId}
                  libraryScope={libraryScope}
                  showStatus={false}
                  status={form.status}
                  visibility={effectiveVisibility}
                  expectedUpdatedAt={editorVersionRef.current || undefined}
                  canManageVisibility={canManageVisibility}
                  onVisibilityChanged={handleVisibilityChanged}
                  onManagePublication={() => handleTabChange('publish')}
                  bindings={ojBindings}
                  bindingsError={bindingsError}
                  primary={editingIdentity ? identityDraft : primaryIdentity}
                  pathPrefix={pathPrefix}
                  onStatusChange={value => handleChange('status', value)}
                  onRemove={index => setOjBindings(current => current.filter((_, i) => i !== index))}
                  onAdd={binding => setOjBindings(current => current.length < 3 ? [...current, binding] : current)}
                />
              </div>

              <div className={unifiedStyles.workspaceCard} id="problem-manage-statement" tabIndex={-1}>
                <div className={unifiedStyles.workspaceHeader}>
                  <div className={unifiedStyles.workspaceTitleGroup}>
                    <h3 className={unifiedStyles.workspaceTitle}>题面</h3>
                    <span className={unifiedStyles.workspaceCount}>{statements.length} 个版本</span>
                  </div>
                </div>
                <ProblemContentVersions
                  kind="statement"
                  items={statements}
                  mode={mode}
                  problemId={problemId}
                  uploadingPdfIndex={uploadingPdf?.kind === 'statement' ? uploadingPdf.index : null}
                  pdfError={pdfUploadError?.kind === 'statement' ? pdfUploadError : null}
                  onUpdate={updateStatement}
                  onRemove={removeStatement}
                  onAdd={addStatement}
                  onUploadPdf={(index, file) => void uploadPdf('statement', index, file)}
                  onDownloadPdf={(fileUrl, label) => void handleDownloadFileUrl(fileUrl, label)}
                />
              </div>

              <div className={unifiedStyles.workspaceCard} id="problem-manage-solution" tabIndex={-1}>
                <div className={unifiedStyles.workspaceHeader}>
                  <div className={unifiedStyles.workspaceTitleGroup}>
                    <h3 className={unifiedStyles.workspaceTitle}>题解</h3>
                    <span className={unifiedStyles.workspaceCount}>{solutions.length} 个版本</span>
                  </div>
                </div>
                <ProblemContentVersions
                  kind="solution"
                  items={solutions}
                  mode={mode}
                  problemId={problemId}
                  uploadingPdfIndex={uploadingPdf?.kind === 'solution' ? uploadingPdf.index : null}
                  pdfError={pdfUploadError?.kind === 'solution' ? pdfUploadError : null}
                  onUpdate={updateSolution}
                  onRemove={removeSolution}
                  onAdd={addSolution}
                  onUploadPdf={(index, file) => void uploadPdf('solution', index, file)}
                  onDownloadPdf={(fileUrl, label) => void handleDownloadFileUrl(fileUrl, label)}
                />
              </div>

              <div className={unifiedStyles.workspaceCard} id="problem-manage-attachments" tabIndex={-1}>
                <div className={unifiedStyles.workspaceHeader}>
                  <div className={unifiedStyles.workspaceTitleGroup}>
                    <h3 className={unifiedStyles.workspaceTitle}>附件</h3>
                    <span className={unifiedStyles.workspaceCount}>
                      {attachments.length + remoteAttachments.length} 项
                    </span>
                  </div>
                </div>
                <ProblemAttachments
                  attachments={attachments}
                  remoteAttachments={remoteAttachments}
                  loading={attachmentsLoading}
                  uploading={uploadingAttachment}
                  uploadError={attachmentUploadError}
                  downloadingFilename={downloadingAttachment}
                  downloadingAttachmentId={downloadingAttachmentId}
                  onUpload={handleAttachmentUpload}
                  onRetryUpload={file => void uploadAttachmentFile(file)}
                  onDownloadLocal={handleDownloadLocalAttachment}
                  onDelete={handleAttachmentDelete}
                  onDownloadRemote={attachment => void handleDownloadRemoteAttachment(attachment)}
                />
              </div>

              {activeTab === 'content' && problemId && (
                <ProblemSamplePreview problemId={problemId} onManage={() => handleTabChange('testdata')} />
              )}

              <div className={unifiedStyles.saveBar}>
                <span role="status" className={unifiedStyles.saveStatus}>
                  {saving ? '正在保存题目内容…' : formDirty ? '当前有未保存的修改' : ''}
                </span>
                <div className={unifiedStyles.saveActions}>
                  <Button variant="ghost" onClick={() => requestNavigation(location.returnTo || `${pathPrefix}/problems/${problemId}`)}>取消</Button>
                  <Button variant="primary" onClick={() => void handleSubmit()} disabled={saving}>{saving ? '保存中…' : '保存题目内容'}</Button>
                </div>
              </div>
            </section>
            <section hidden={activeTab !== 'tags'} aria-label='标签与难度'>
              <ProblemTagPanel key={problemId} problemId={problemId || ''} currentUserId={user?.userId} active={activeTab === 'tags'} />
            </section>
            {judgeVisited && <div hidden={activeTab === 'content' || activeTab === 'tags' || activeTab === 'publish'}>
              <JudgeSettingsTab ref={judgeSettingsRef} problemId={problemId || ''} timeLimit={form.timeLimit} memoryLimit={form.memoryLimit}
                managementSection={activeTab === 'content' || activeTab === 'tags' || activeTab === 'publish' ? 'judge' : activeTab}
                active={activeTab !== 'content' && activeTab !== 'tags' && activeTab !== 'publish'} focus={location.focus}
                onApplied={() => void reconcileAppliedVersion()} libraryScope={libraryScope}
                onDataFocus={focus => {
                  if (problemId) router.push(problemManagementHref(pathPrefix, problemId, { section: 'testdata', focus, returnTo: location.returnTo, newDraft: searchParams.get('new') === '1' }), { scroll: false })
                }}
                onTimeLimitChange={handleTimeLimitChange} onMemoryLimitChange={handleMemoryLimitChange} />
            </div>}
            <section hidden={activeTab !== 'publish'} aria-label="检查与发布" data-management-focus="checks">
              {problemId && (
                <ProblemReleaseWorkbench
                  problemId={problemId}
                  active={activeTab === 'publish'}
                  libraryScope={libraryScope}
                  problemStatus={form.status}
                  problemVisibility={effectiveVisibility}
                  expectedUpdatedAt={editorVersionRef.current || undefined}
                  canPublish={canPublish}
                  canManageVisibility={canManageVisibility}
                  onManageContributions={() => handleTabChange('contributions')}
                  publicationSaving={saving}
                  onPublish={() => void changePublication(libraryScope === 'personal' ? 'active' : 'published')}
                  onRequestUnpublish={() => setPublicationConfirm(true)}
                  onVisibilityChanged={handleVisibilityChanged}
                />
              )}
            </section>
          </div>
        </div>
      </div>
      <ConfirmModal isOpen={Boolean(importSource)} onClose={() => setImportSource(null)}
        onConfirm={() => { if (importSource) void handleFetchFromOj(importSource) }}
        title="从来源导入内容？"
        message={`将从 ${ojPlatformDisplayName(importSource?.platform)} ${importSource?.problemId ?? ''} 导入内容，可能覆盖标题、时间和内存限制，并补充题面及附件。确认继续？`}
        confirmText="确认导入" />
      <ConfirmModal isOpen={deleteAttachmentConfirm.isOpen} onClose={() => setDeleteAttachmentConfirm({ isOpen: false, attachmentId: null })}
        onConfirm={confirmDeleteAttachment} title="删除附件" message="确定要删除这个附件吗？" confirmText="删除" danger />
      <ConfirmModal isOpen={publicationConfirm} onClose={() => setPublicationConfirm(false)} onConfirm={() => { setPublicationConfirm(false); void changePublication('draft') }}
        title="撤回发布？"
        message="题目会回到草稿状态，不再对外提供；历史提交与评测记录保留。"
        confirmText="撤回发布" />
    </div>
  )
}
