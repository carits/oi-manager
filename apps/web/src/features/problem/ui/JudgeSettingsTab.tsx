'use client'

import { publicErrorMessage } from '@/lib/humanErrors'
import { createClientUUID } from '@/lib/uuid'
import { inspectTestdataPairs } from '@oi-manager/contracts'
import { useUnsavedChanges } from '@/components/navigation/UnsavedChangesProvider'
import { useCallback, useState, useEffect, useRef, useMemo, forwardRef, useImperativeHandle } from 'react'
import collisionStyles from './JudgeSettingsTab.collision.module.css'
import unifiedStyles from './JudgeSettingsTab.unified.module.css'
import { Button } from '@/components/ui/Button'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import { filenameFromContentDisposition, saveBlobDownload } from '@/lib/download'
import { useToast } from '@/components/ui/Toast'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { ProblemTestGraphPanel } from './ProblemTestGraphPanel'
import { getLanguageLabel } from '@/lib/judge-constants'
import { LOCAL_JUDGE_LANGUAGES } from '@oi-manager/shared'
import { testdataViewForFocus } from '../model/problemManagementRouting'
import type { LibraryScope } from '../model/problemLibraries'
import type { ProblemTechnicalRow } from './ProblemTechnicalDetails'
import { ProblemJudgeAssetsPanel } from './ProblemJudgeAssetsPanel'
import { ProblemContributionAdminPanel } from './ProblemContributionAdminPanel'
import { JudgeTestdataPanel } from './JudgeTestdataPanel'
import {
  getProblemJudgeSettings,
  getProblemTestSetWriter,
  getProblemTestSetWriterByRequest,
  deleteProblemChecker,
  listProblemCheckers,
  listProblemTestdata,
  listProblemTestSetSlots,
  saveProblemJudgeSettings,
  transitionProblemJudgeMode,
  uploadProblemChecker,
} from '../api/problemJudgeSettingsApi'
import {
  commitProblemDataImport,
  createProblemDataImport,
  downloadProblemTestdata,
  downloadProblemTestdataExport,
  getProblemDataOperation,
  getProblemDataStatus,
  uploadProblemDataImport,
} from '../api/problemFilesApi'
import {
  CHECKER_INTERFACES,
  PROBLEM_TYPES,
  type CheckerFile,
  type JudgeConfig,
  type SubtaskConfig,
  type TestCasePair,
  type TestdataFile,
} from '../model/judgeSettingsTypes'

// ==================== 类型定义 ====================

interface JudgeSettingsTabProps {
  problemId: string
  timeLimit: string
  memoryLimit: string
  onTimeLimitChange: (v: string) => void
  onMemoryLimitChange: (v: string) => void
  onApplied?: (updatedAt: string) => void
  managementSection?: 'judge' | 'testdata' | 'contributions' | 'publish'
  active?: boolean
  focus?: string
  libraryScope?: LibraryScope
  onTechnicalRows?: (rows: ProblemTechnicalRow[]) => void
  onDataFocus?: (focus?: string) => void
}

export type JudgeSaveOutcome = { status: 'applied' | 'queued' | 'rejected' | 'unknown'; message: string; operationId?: string | null }

export interface JudgeSettingsTabHandle {
  acceptContentVersion: (updatedAt: string) => void
  saveConfig: (overrideProblemId?: string) => Promise<JudgeSaveOutcome>
  isDirty: () => boolean
  getStagedFiles: () => File[]
}

// ==================== 主组件 ====================

export const JudgeSettingsTab = forwardRef<JudgeSettingsTabHandle, JudgeSettingsTabProps>(
  function JudgeSettingsTab({
    problemId,
    timeLimit,
    memoryLimit,
    onTimeLimitChange,
    onMemoryLimitChange,
    onApplied,
    managementSection,
    active = true,
    focus,
    libraryScope,
    onTechnicalRows,
    onDataFocus,
  }: JudgeSettingsTabProps, ref) {
  const toast = useToast()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const sampleFileInputRef = useRef<HTMLInputElement>(null)
  const managementRoot = useRef<HTMLDivElement>(null)
  const initialConfigRef = useRef<string>('')

  // ==================== 状态 ====================
  const [loading, setLoading] = useState(true)
  const baseRef = useRef<{ updatedAt: string; fencingToken: number | null } | null>(null)
  const initialConfigCaptured = useRef(false)
  const [configRevision, setConfigRevision] = useState(0)
  const [graphVisited, setGraphVisited] = useState(false)
  const [testdataVisited, setTestdataVisited] = useState(false)
  const [hackVisited, setHackVisited] = useState(false)
  const [saving, setSaving] = useState(false)
  const configLock = useRef(false)
  const [pendingConfig, setPendingConfig] = useState<{
    requestId: string
    operationId?: string | null
    fingerprint: string
    expectedFence: number
  } | null>(null)
  const [checkingConfig, setCheckingConfig] = useState(false)
  const [configNotice, setConfigNotice] = useState('')
  const [legacyTab, setActiveTab] = useState<'basic' | 'data' | 'testdata' | 'assets' | 'hack'>('basic')
  const [testGraphDirty, setTestGraphDirty] = useState(false)

  // 基础配置
  const [problemType, setProblemType] = useState('default')
  const [judgeMode, setJudgeMode] = useState<'acm' | 'oi'>('acm')
  const dataView = testdataViewForFocus(focus)
  const activeTab = managementSection === 'judge' ? 'basic' : managementSection === 'testdata' ? (dataView === 'files' ? (judgeMode === 'oi' ? 'data' : 'testdata') : 'assets') : managementSection === 'contributions' ? 'hack' : managementSection === 'publish' ? 'assets' : legacyTab
  useEffect(() => {
    if (managementSection === 'testdata' && dataView === 'files' && judgeMode === 'oi') setGraphVisited(true)
    if (managementSection === 'testdata' && dataView === 'files' && judgeMode === 'acm') setTestdataVisited(true)
    if (activeTab === 'hack') setHackVisited(true)
  }, [managementSection, judgeMode, dataView, activeTab])
  const lastScrolledFocusRef = useRef<string | null>(null)
  useEffect(() => {
    const root = managementRoot.current
    if (!active || !focus) {
      lastScrolledFocusRef.current = null
      return
    }
    if (loading || !root) return
    // 分区顶部锚点默认已在视口上方，切换标签或进入分区时不强制滚屏，避免把顶部标题与分区栏滚出视野
    if (['programs', 'configuration', 'groups', 'import'].includes(focus)) {
      lastScrolledFocusRef.current = `${managementSection || ''}:${focus}`
      return
    }
    const focusKey = `${managementSection || ''}:${focus}`
    if (lastScrolledFocusRef.current === focusKey) return
    let frame = 0, observer: MutationObserver | undefined
    const locate = () => {
      const target = Array.from(root.querySelectorAll<HTMLElement>('[data-management-focus]')).find(item => item.dataset.managementFocus === focus && item.getClientRects().length > 0)
      if (!target) return
      observer?.disconnect()
      lastScrolledFocusRef.current = focusKey
      frame = requestAnimationFrame(() => target.scrollIntoView({ block: 'nearest', behavior: 'auto' }))
    }
    observer = new MutationObserver(locate)
    observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] })
    locate()
    return () => { observer?.disconnect(); cancelAnimationFrame(frame) }
  }, [active, loading, focus, managementSection])
  const [loadedJudgeMode, setLoadedJudgeMode] = useState<'acm' | 'oi'>('acm')
  const [pendingJudgeMode, setPendingJudgeMode] = useState<'acm' | 'oi' | null>(null)
  const [transitioningMode, setTransitioningMode] = useState(false)
  const [modeOutcome, setModeOutcome] = useState<{ status: string; message: string } | null>(null)
  const modeLock = useRef(false), configFingerprintRef = useRef('')
  const modeRequest = useRef<{ id: string; target: 'acm' | 'oi'; fence: number; fingerprint: string } | null>(null)
  const [checkerType, setCheckerType] = useState('default')
  const [ignoreTrailingSpace, setIgnoreTrailingSpace] = useState(true)
  const [fileioPrefix, setFileioPrefix] = useState('')
  const [checkerFile, setCheckerFile] = useState('')
  const [checkerLang, setCheckerLang] = useState('auto')
  const [checkerCategory, setCheckerCategory] = useState<'preset' | 'custom'>('preset')
  const [checkerPreset, setCheckerPreset] = useState('acmp')
  const [interactorFile, setInteractorFile] = useState('')
  const [interactorLang, setInteractorLang] = useState('auto')
  const [managerFile, setManagerFile] = useState('')
  const [managerLang, setManagerLang] = useState('auto')
  const [numProcesses, setNumProcesses] = useState(2)
  const [submitAnswerMulti, setSubmitAnswerMulti] = useState(false)
  const [submitAnswerFilename, setSubmitAnswerFilename] = useState('#.txt')
  const [userExtraFiles, setUserExtraFiles] = useState<string[]>([])
  const [judgeExtraFiles, setJudgeExtraFiles] = useState<string[]>([])
  const [langs, setLangs] = useState<string[]>([])

  const resetUnsavedConfig = useCallback(() => {
    setProblemType('default')
    setJudgeMode('acm')
    setLoadedJudgeMode('acm')
    setPendingJudgeMode(null)
    setCheckerType('default')
    setIgnoreTrailingSpace(true)
    setFileioPrefix('')
    setCheckerFile('')
    setCheckerLang('auto')
    setCheckerCategory('preset')
    setCheckerPreset('acmp')
    setInteractorFile('')
    setInteractorLang('auto')
    setManagerFile('')
    setManagerLang('auto')
    setNumProcesses(2)
    setSubmitAnswerMulti(false)
    setSubmitAnswerFilename('#.txt')
    setUserExtraFiles([])
    setJudgeExtraFiles([])
    setLangs([])
    setSubtasks([])
    setModeOutcome(null)
    initialConfigRef.current = ''
    initialConfigCaptured.current = false
    onTimeLimitChange('1000')
    onMemoryLimitChange('256')
  }, [onMemoryLimitChange, onTimeLimitChange])
  useEffect(() => {
    if (!active || managementSection !== 'judge') return
    onTechnicalRows?.([
      { label: '赛制', value: judgeMode === 'oi' ? 'OI' : 'ACM' },
      { label: '评测限制', value: (timeLimit || '1000') + ' ms · ' + (memoryLimit || '256') + ' MB' },
      { label: '本地语言', value: langs.length ? langs.filter(lang => LOCAL_JUDGE_LANGUAGES.some(local => local === lang)).map(getLanguageLabel).join('、') : '评测机支持的全部语言' },
      { label: '普通提交输入输出', value: '标准输入、标准输出。OI 比赛可在比赛中设置文件输入输出。' },
    ])
  }, [active, managementSection, judgeMode, timeLimit, memoryLimit, langs, onTechnicalRows])

  // 子任务
  const [subtasks, setSubtasks] = useState<SubtaskConfig[]>([])

  // 确认弹窗状态
  const [confirmState, setConfirmState] = useState<{ message: string; action: () => Promise<void> } | null>(null)

  // 测试数据
  const [testdataFiles, setTestdataFiles] = useState<TestdataFile[]>([])
  const [testdataLoaded, setTestdataLoaded] = useState(false)
  const [testdataLoadError, setTestdataLoadError] = useState(false)
  const [testdataPairs, setTestdataPairs] = useState<TestCasePair[]>([])
  const [dataStatus, setDataStatus] = useState<Awaited<ReturnType<typeof getProblemDataStatus>> | null>(null)
  // A transport failure is not the same thing as an unconfigured problem.
  // Keep the last confirmed snapshot visible, but mark it stale so the page
  // never turns a failed status request into an empty or falsely-current state.
  const [dataStatusStale, setDataStatusStale] = useState(false)
  const [uploading, setUploading] = useState(false)
  const uploadLock = useRef(false)
  const [uploadAttempt, setUploadAttempt] = useState<{
    files: File[]
    kind: 'official' | 'sample'
    status: 'rejected' | 'unknown'
    message: string
    /** Durable operation identity used to recover after a lost response. */
    operationId?: string
  } | null>(null)
  const [pendingImport, setPendingImport] = useState<{
    files: File[]
    kind: 'official' | 'sample'
    pairCount: number
    issueCount: number
    currentPairCount: number
    duplicatePairCount?: number
  } | null>(null)
  const [downloadingFile, setDownloadingFile] = useState<string | null>(null)
  const [downloadingAll, setDownloadingAll] = useState(false)
  const [checkerFiles, setCheckerFiles] = useState<CheckerFile[]>([])
  const [checkerUploading, setCheckerUploading] = useState(false)
  const checkerInputRef = useRef<HTMLInputElement>(null)

  // 创建模式暂存区
  const [stagedFiles, setStagedFiles] = useState<File[]>([])
  const [stagedPairs, setStagedPairs] = useState<TestCasePair[]>([])

  // 从 File[] 自动检测配对
  const detectPairs = (files: File[]): TestCasePair[] => inspectTestdataPairs(files.map(file => file.name)).pairs

  // ==================== 构建配置对象 ====================

  const buildConfig = useCallback((subtasksOverride?: SubtaskConfig[]): JudgeConfig => {
    const st = subtasksOverride ?? subtasks
    const config: JudgeConfig = { mode: judgeMode, type: problemType }

    if (problemType === 'default') {
      if (checkerType === 'strict') config.checker_type = 'strict'
      else if (checkerType === 'testlib') {
        config.checker_type = 'testlib'
        if (checkerCategory === 'preset' && checkerPreset) config.checker = checkerPreset
        else if (checkerCategory === 'custom' && checkerFile) {
          config.checker = checkerLang === 'auto' ? checkerFile : { file: checkerFile, lang: checkerLang }
        }
      } else if (checkerType === 'lemon') {
        config.checker_type = 'lemon'
        config.checker = checkerFile || 'checker.cpp'
      } else if (checkerType === 'other') {
        config.checker_type = checkerPreset || 'syzoj'
        if (checkerFile) config.checker = checkerLang === 'auto' ? checkerFile : { file: checkerFile, lang: checkerLang }
      } else {
        config.checker_type = 'default'
      }
      if (!ignoreTrailingSpace) config.ignore_trailing_space = false
    }

    if (problemType === 'interactive' && interactorFile) {
      config.interactor = interactorLang === 'auto' ? interactorFile : { file: interactorFile, lang: interactorLang }
    }

    if (problemType === 'communication') {
      if (managerFile) config.manager = managerLang === 'auto' ? managerFile : { file: managerFile, lang: managerLang }
      if (numProcesses !== 2) config.num_processes = numProcesses
    }

    if (problemType === 'submit_answer') {
      if (submitAnswerMulti) config.subType = 'multi'
      if (submitAnswerFilename && submitAnswerFilename !== '#.txt') config.filename = submitAnswerFilename
    }

    config.time = timeLimit ? `${timeLimit}ms` : '1000ms'
    config.memory = memoryLimit ? `${memoryLimit}MB` : '256MB'

    if (userExtraFiles.length > 0) config.user_extra_files = userExtraFiles
    if (judgeExtraFiles.length > 0) config.judge_extra_files = judgeExtraFiles
    if (!['submit_answer', 'objective'].includes(problemType)) config.langs = langs

    if (judgeMode === 'oi' && st.length > 0) {
      config.subtasks = st.map(s => {
        const obj: SubtaskConfig = { id: s.id, score: s.score, type: s.type, cases: [] }
        if (s.if && s.if.length > 0) obj.if = s.if
        if (s.time) obj.time = s.time
        if (s.memory) obj.memory = s.memory
        // 包含每个测试点的分数（用于 sum 类型）
        obj.cases = s.cases.map(c => ({ input: c.input, output: c.output, ...(c.score !== undefined && { score: c.score }) }))
        return obj
      })
    }

    return config
  }, [checkerCategory, checkerFile, checkerLang, checkerPreset, checkerType, ignoreTrailingSpace, interactorFile, interactorLang, judgeExtraFiles, judgeMode, langs, managerFile, managerLang, memoryLimit, numProcesses, problemType, submitAnswerFilename, submitAnswerMulti, subtasks, timeLimit, userExtraFiles])

  // ==================== YAML 预览 ====================

  const configForYaml = useMemo((): JudgeConfig => buildConfig(), [buildConfig])



  // ==================== 数据加载 ====================

  // These values are updated while the initial configuration is being
  // hydrated. Keep the fetch callback independent from those updates so the
  // initial-load effect runs once instead of refetching on every field change.
  const timeLimitRef = useRef(timeLimit)
  const memoryLimitRef = useRef(memoryLimit)
  timeLimitRef.current = timeLimit
  memoryLimitRef.current = memoryLimit

  const fetchJudgeConfig = useCallback(async (expectedFingerprint?: string) => {
    try {
      setLoading(true)
      const data = await getProblemJudgeSettings(problemId)
      if (expectedFingerprint && configFingerprintRef.current !== expectedFingerprint) { setModeOutcome({ status: 'applied', message: '赛制已更新，但读取期间有新增修改；输入保留，请核对后重新读取' }); return }
      if (data) {
        const { config, problemType: pt, timeLimit: tl, memoryLimit: ml } = data
        baseRef.current = { updatedAt: data.updatedAt, fencingToken: data.expectedFencingToken }

        if (pt) setProblemType(pt)
        const resolvedMode = config?.mode === 'oi' || (config?.mode !== 'acm' && config?.subtasks?.length) ? 'oi' : 'acm'
        setJudgeMode(resolvedMode)
        setLoadedJudgeMode(resolvedMode)

        // 同步时间/内存到父组件（ProblemForm 的表单字段）
        if (tl != null && tl > 0) onTimeLimitChange(String(tl))
        else if (!timeLimitRef.current) onTimeLimitChange('1000') // 默认 1000ms = 1s
        if (ml != null && ml > 0) onMemoryLimitChange(String(ml))
        else if (!memoryLimitRef.current) onMemoryLimitChange('256') // 默认 256MB

        if (config) {
          const ct = (config.checker_type == null || config.checker_type === 'default') && config.ignore_trailing_space === false ? 'strict' : config.checker_type || 'default'
          // 加载 ignore_trailing_space 配置
          if (config.ignore_trailing_space === false) {
            setIgnoreTrailingSpace(false)
          } else {
            setIgnoreTrailingSpace(true)
          }
          if (ct === 'default' || ct === 'strict') {
            setCheckerType(ct)
            setIgnoreTrailingSpace(ct === 'default')
          } else if (ct === 'testlib') {
            setCheckerType('testlib')
            if (config.checker) {
              if (typeof config.checker === 'string') {
                if (config.checker.includes('.')) { setCheckerCategory('custom'); setCheckerFile(config.checker) }
                else { setCheckerCategory('preset'); setCheckerPreset(config.checker) }
              } else {
                setCheckerCategory('custom')
                setCheckerFile(config.checker.file || '')
                setCheckerLang(config.checker.lang || 'auto')
              }
            }
          } else {
            setCheckerType(ct === 'lemon' ? 'lemon' : 'other')
            setCheckerPreset(ct)
            if (config.checker) {
              if (typeof config.checker === 'string') setCheckerFile(config.checker)
              else { setCheckerFile(config.checker.file || ''); setCheckerLang(config.checker.lang || 'auto') }
            }
          }
          if (config.filename && config.type === 'default') setFileioPrefix(config.filename)
          if (config.interactor) {
            if (typeof config.interactor === 'string') setInteractorFile(config.interactor)
            else { setInteractorFile(config.interactor.file || ''); setInteractorLang(config.interactor.lang || 'auto') }
          }
          if (config.manager) {
            if (typeof config.manager === 'string') setManagerFile(config.manager)
            else { setManagerFile(config.manager.file || ''); setManagerLang(config.manager.lang || 'auto') }
          }
          if (config.num_processes) setNumProcesses(config.num_processes)
          if (config.subType === 'multi') setSubmitAnswerMulti(true)
          if (config.filename && config.type === 'submit_answer') setSubmitAnswerFilename(config.filename)
          if (config.user_extra_files) setUserExtraFiles(config.user_extra_files)
          if (config.judge_extra_files) setJudgeExtraFiles(config.judge_extra_files)
          setLangs(config.langs ?? [])

          if (config.subtasks && config.subtasks.length > 0) {
            console.log('[JudgeSettings] Loaded subtasks from server:', config.subtasks.length, JSON.stringify(config.subtasks))
            const loaded = config.subtasks.map((st) => ({
              id: st.id || 0, score: st.score || 0, type: st.type || 'min',
              if: st.if || [], time: st.time, memory: st.memory,
              cases: (st.cases || []).map((c) => ({ input: c.input, output: c.output, ...(c.score !== undefined && { score: c.score }) })),
            }))
            setSubtasks(loaded)
            // 自动展开已加载的子任务，让用户看到配置已恢复
          } else {
            console.log('[JudgeSettings] No subtasks in config. config.subtasks:', config.subtasks)
          }
        }
      }
    } catch (error) {
      console.error('Failed to fetch judge config:', error)
    } finally {
      setLoading(false)
    }
  }, [onMemoryLimitChange, onTimeLimitChange, problemId])

  // 加载完成后捕获初始配置快照（用于脏检测）
  // 此时 fetchJudgeConfig 的所有 setState 已生效
  useEffect(() => {
    if (!loading && problemId && !initialConfigCaptured.current) {
      initialConfigRef.current = JSON.stringify(buildConfig())
      initialConfigCaptured.current = true
      setConfigRevision(value => value + 1)
    }
  }, [buildConfig, loading, problemId])

  const fetchTestdata = useCallback(async () => {
    try {
      const data = await listProblemTestdata(problemId)
      setTestdataFiles(data.files)
      setTestdataPairs(data.pairs)
      setTestdataLoaded(true)
      setTestdataLoadError(false)
    } catch (error) {
      setTestdataLoadError(true)
      console.error('Failed to fetch testdata:', error)
    }
  }, [problemId])

  const fetchDataStatus = useCallback(async () => {
    if (!problemId) return
    try {
      setDataStatus(await getProblemDataStatus(problemId, 'practice'))
      setDataStatusStale(false)
    } catch {
      setDataStatusStale(true)
      // Keep the last confirmed snapshot. The stale marker below tells the
      // maintainer to retry and avoids inventing a new background operation.
    }
  }, [problemId])

  const fetchCheckerFiles = useCallback(async () => {
    if (!problemId) return
    try { setCheckerFiles(await listProblemCheckers(problemId)) } catch (error) { console.error("Failed to fetch checker files:", error) }
  }, [problemId])

  useEffect(() => { if (problemId) void fetchJudgeConfig() }, [fetchJudgeConfig, problemId])

  useEffect(() => {
    const handlePageShow = (event: PageTransitionEvent) => {
      if (!event.persisted || !problemId) return
      resetUnsavedConfig()
      void fetchJudgeConfig()
    }
    window.addEventListener('pageshow', handlePageShow)
    return () => window.removeEventListener('pageshow', handlePageShow)
  }, [fetchJudgeConfig, problemId, resetUnsavedConfig])
  useEffect(() => {
    if (!problemId || !active || loading) return
    if (activeTab === 'basic') {
      void fetchCheckerFiles()
      if (judgeMode === 'oi' && !subtasks.length) void fetchTestdata()
    }
    if (activeTab === 'testdata') {
      void fetchTestdata()
      void fetchDataStatus()
    }
  }, [active, activeTab, loading, problemId, judgeMode, subtasks.length, fetchCheckerFiles, fetchDataStatus, fetchTestdata])

  const handleCheckerUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || [])
    if (!files.length || !problemId) return
    try {
      setCheckerUploading(true)
      for (const file of files) { const result = await uploadProblemChecker(problemId, file); if (!result.success) throw new Error(result.message || "上传失败") }
      await fetchCheckerFiles(); toast.success("Checker 文件已上传")
      const cpp = files.find(file => /\.(cpp|cc|cxx)$/i.test(file.name)); if (cpp) setCheckerFile(cpp.name)
    } catch (error) { toast.error(publicErrorMessage(error, "Checker 上传失败")) }
    finally { setCheckerUploading(false); if (checkerInputRef.current) checkerInputRef.current.value = "" }
  }

  const handleCheckerDelete = async (file: CheckerFile) => {
    setConfirmState({ message: `确定要删除 ${file.fileName} 吗？`, action: async () => { try { const result = await deleteProblemChecker(problemId, file.id); if (result.ok) { setCheckerFiles(prev => prev.filter(item => item.id !== file.id)); if (checkerFile === file.fileName) setCheckerFile(""); toast.success("Checker 文件已删除") } else toast.error(result.error.userMessage || "删除失败") } catch { toast.error("删除失败") } } })
  }

  // ==================== 保存配置 ====================

  const handleSaveConfig = async (subtasksOverride?: SubtaskConfig[], overrideProblemId?: string) => {
    const pid = overrideProblemId || problemId
    if (!pid) {
      const outcome: JudgeSaveOutcome = { status: 'rejected', message: '请先保存题目基本信息' }
      toast.error(outcome.message)
      return outcome
    }
    if (!baseRef.current || configLock.current || pendingConfig || saving || transitioningMode || ['queued', 'unknown'].includes(modeOutcome?.status || '')) {
      return { status: 'rejected', message: '请先核对当前加载或更新状态' } as JudgeSaveOutcome
    }
    const submittedFingerprint = JSON.stringify(buildConfig(subtasksOverride))
    const base = { ...baseRef.current }
    const requestId = createClientUUID()
    configLock.current = true
    try {
      setSaving(true)
      setConfigNotice('')
      const config: JudgeConfig = buildConfig(subtasksOverride)

      const timeVal = timeLimit ? parseInt(timeLimit) : 1000
      const memVal = memoryLimit ? parseInt(memoryLimit) : 256

      console.log('[JudgeSettings] Saving config, subtasks count:', config.subtasks?.length ?? 0,
        'subtasks:', JSON.stringify(config.subtasks))

      const result = await saveProblemJudgeSettings(pid, {
        requestId,
        problemType,
        timeLimit: timeVal,
        memoryLimit: memVal,
        config,
        expectedUpdatedAt: base.updatedAt,
        expectedFencingToken: base.fencingToken,
      })

      if (!result.ok) {
        const uncertain = result.error.kind !== 'http' || result.error.status >= 500
        const outcome: JudgeSaveOutcome = uncertain
          ? { status: 'unknown', message: '保存失败，请稍后重试' }
          : { status: 'rejected', message: result.error.userMessage || '保存失败，修改已保留' }
        toast.error(outcome.message); return outcome
      }
      const outcome: JudgeSaveOutcome = result.data.mutation
      if (outcome.status === 'applied') {
        if (result.data.mutation.operationId && result.data.mutation.expectedFencingToken !== (base.fencingToken ?? 0) + 1) { toast.error('本次配置已生效，但数据随后又有变化；当前输入保留，请重新核对配置'); return outcome }
        initialConfigRef.current = submittedFingerprint
        baseRef.current = { updatedAt: result.data.updatedAt, fencingToken: result.data.mutation.expectedFencingToken }
        setConfigRevision(value => value + 1)
        onApplied?.(result.data.updatedAt)
        toast.success(outcome.message)
      } else if (outcome.status === 'queued') {
        setPendingConfig({
          requestId, operationId: outcome.operationId, fingerprint: submittedFingerprint,
          expectedFence: (base.fencingToken ?? 0) + 1,
        })
        setConfigNotice('评测配置更新已排队，尚未生效。')
      } else toast.error(outcome.message)
      return outcome
    } catch (error) {
      console.error('[JudgeSettings] Save error:', error)
      const outcome: JudgeSaveOutcome = { status: 'unknown', message: '保存失败，请稍后重试' }
      toast.error(outcome.message); return outcome
    } finally {
      configLock.current = false
      setSaving(false)
    }
  }

  const checkConfigUpdate = async () => {
    if (!pendingConfig || configLock.current) return
    configLock.current = true
    setCheckingConfig(true)
    try {
      const writer = pendingConfig.operationId
        ? await getProblemTestSetWriter(problemId, pendingConfig.operationId)
        : await getProblemTestSetWriterByRequest(problemId, pendingConfig.requestId)
      if (!writer) {
        setConfigNotice('暂未找到原任务，请稍后再查看。')
        return
      }
      if (writer.status === 'FAILED' || writer.status === 'CANCELLED') {
        setPendingConfig(null)
        setConfigNotice('评测配置未生效，修改已保留。请核对后再保存。')
        return
      }
      if (writer.status !== 'SUCCEEDED') {
        setConfigNotice('评测配置仍在更新，尚未生效。')
        return
      }
      const latest = await getProblemJudgeSettings(problemId)
      setPendingConfig(null)
      if (latest.expectedFencingToken !== pendingConfig.expectedFence) {
        setConfigNotice('评测配置已生效，但数据随后又有变化。当前输入已保留，请重新核对配置。')
        return
      }
      // 核对时只更新已提交的基线，保留排队期间继续编辑的内容。
      initialConfigRef.current = pendingConfig.fingerprint
      baseRef.current = { updatedAt: latest.updatedAt, fencingToken: latest.expectedFencingToken }
      setConfigRevision(value => value + 1)
      setConfigNotice(configFingerprintRef.current === pendingConfig.fingerprint
        ? '评测配置已生效。' : '评测配置已生效，后续修改尚未保存。')
      onApplied?.(latest.updatedAt)
    } catch {
      setConfigNotice('暂时无法核对原任务，修改已保留，请稍后再查看。')
    } finally {
      configLock.current = false
      setCheckingConfig(false)
    }
  }

  const finishModeTransition = async () => {
    const original = modeRequest.current
    if (!original) return
    setLoadedJudgeMode(original.target)
    if (configFingerprintRef.current !== original.fingerprint) { setModeOutcome({ status: 'applied', message: '赛制更新已生效，但本地有新增修改；输入保留，请核对后重新读取配置' }); return }
    const latest = await getProblemJudgeSettings(problemId)
    if (latest.expectedFencingToken !== original.fence + 1) { setModeOutcome({ status: 'applied', message: '本次赛制更新已生效，但数据随后又有变化，请核对后重新读取' }); return }
    setModeOutcome({ status: 'applied', message: '评测赛制已更新，反例设置需重新确认' })
    await fetchJudgeConfig(original.fingerprint)
  }
  const confirmModeTransition = async () => {
    if (!pendingJudgeMode || pendingConfig || configLock.current || transitioningMode || modeLock.current || ['queued', 'unknown'].includes(modeOutcome?.status || '')) return
    if (pendingJudgeMode === loadedJudgeMode) { setPendingJudgeMode(null); return }
    const targetMode = pendingJudgeMode
    modeLock.current = true; setTransitioningMode(true)
    let writing = false
    try {
      const slotState = await listProblemTestSetSlots(problemId)
      const targetSlot = slotState.slots.find(item => item.slot === 'STABLE')
      if (!targetSlot) {
        setJudgeMode(targetMode)
        if (targetMode === 'oi' && !subtasks.length) setSubtasks([{ id: 1, score: 100, type: 'min', cases: [] }])
        if (targetMode === 'acm' && checkerType === 'lemon') { setCheckerType('default'); setCheckerFile(''); setCheckerCategory('preset') }
        setPendingJudgeMode(null); toast.success('首次评测方式已选择，应用配置后生效'); return
      }
      if (initialConfigRef.current && initialConfigRef.current !== JSON.stringify(configForYaml)) { toast.error('请先应用或明确放弃当前配置修改，再切换已生效赛制'); return }
      if (baseRef.current?.fencingToken !== targetSlot.fencingToken) { setModeOutcome({ status: 'rejected', message: '配置已被其他页面更新，当前输入保留；请核对后重新读取' }); return }
      modeRequest.current = { id: createClientUUID(), target: targetMode, fence: targetSlot.fencingToken, fingerprint: configFingerprintRef.current }
      writing = true
      const result = await transitionProblemJudgeMode(problemId, { requestId: modeRequest.current.id, targetMode, slot: 'STABLE', expectedFencingToken: baseRef.current.fencingToken! })
      setPendingJudgeMode(null)
      if (!result.ok) {
        setModeOutcome({ status: result.error.kind === 'http' && result.error.status >= 400 && result.error.status < 500 ? 'rejected' : 'unknown', message: result.error.kind === 'http' && result.error.status >= 400 && result.error.status < 500 ? publicErrorMessage(result.error, '赛制未更新，输入仍保留') : '赛制更新结果待确认，请读取原任务，不要重复切换' }); return
      }
      if (result.data.status === 'SUCCEEDED') await finishModeTransition()
      else setModeOutcome({ status: ['FAILED', 'CANCELLED'].includes(result.data.status) ? 'rejected' : 'queued', message: ['FAILED', 'CANCELLED'].includes(result.data.status) ? '赛制更新未生效，当前输入保留' : '赛制更新仍在等待，当前赛制未改变' })
    } catch {
      setPendingJudgeMode(null)
      setModeOutcome({ status: writing ? 'unknown' : 'rejected', message: writing ? '赛制更新结果待确认，请读取原任务；输入仍保留' : '原数据读取失败，本次未发起赛制更新' })
    } finally { modeLock.current = false; setTransitioningMode(false) }
  }
  const checkModeTransition = async () => {
    const original = modeRequest.current
    if (!original || modeLock.current) return
    modeLock.current = true; setTransitioningMode(true)
    try {
      const writer = await getProblemTestSetWriterByRequest(problemId, original.id)
      if (!writer) { setModeOutcome({ status: 'unknown', message: '原赛制更新暂未找到，请稍后再次读取；不会重新切换' }); return }
      if (writer.status === 'SUCCEEDED') await finishModeTransition()
      else setModeOutcome({ status: ['FAILED', 'CANCELLED'].includes(writer.status) ? 'rejected' : 'queued', message: ['FAILED', 'CANCELLED'].includes(writer.status) ? '原赛制更新未生效，输入仍保留' : '原更新仍在等待，当前赛制未改变' })
    } catch { setModeOutcome({ status: 'unknown', message: '原更新暂时无法读取，结果仍待确认；不会重新切换' }) }
    finally { modeLock.current = false; setTransitioningMode(false) }
  }

  const configFingerprint = JSON.stringify(configForYaml)
  configFingerprintRef.current = configFingerprint
  useUnsavedChanges(`problem-judge:${problemId}`,
    Boolean(initialConfigRef.current && initialConfigRef.current !== configFingerprint) || testGraphDirty || Boolean(pendingConfig) || saving || uploading || Boolean(uploadAttempt) || Boolean(pendingImport),
    `${configFingerprint}:${testGraphDirty}:${configRevision}:${saving}:${uploading}:${uploadAttempt?.status || ''}:${pendingImport ? `${pendingImport.kind}:${pendingImport.files.length}` : ''}`)

  // 脏检测：对比当前配置与初始配置
  const checkIsDirty = (): boolean => {
    if (!initialConfigRef.current) return false
    return testGraphDirty || Boolean(pendingConfig) || JSON.stringify(buildConfig()) !== initialConfigRef.current
  }

  // 暴露 saveConfig / isDirty / getStagedFiles 方法给父组件（ProblemForm 的主保存按钮调用）
  useImperativeHandle(ref, () => ({
    acceptContentVersion: (updatedAt: string) => { if (baseRef.current) baseRef.current.updatedAt = updatedAt },
    saveConfig: (overrideProblemId?: string) => handleSaveConfig(undefined, overrideProblemId),
    isDirty: checkIsDirty,
    getStagedFiles: () => stagedFiles,
  }))

  // ==================== 测试数据操作 ====================

  const performUpload = async (files: File[], kind: 'official' | 'sample' = 'official') => {
    if (uploadLock.current || !files.length) return
    uploadLock.current = true; setUploading(true)
    let operationId: string | undefined
    try {
      // Normal teacher flow is one durable operation: upload, inspect and
      // enable.  The legacy multipart endpoint remains available for old
      // clients and advanced maintenance tooling, but the page no longer
      // asks users to manually register files and then apply a slot.
      const created = await createProblemDataImport(problemId, { mode: 'append', source: kind, requestKey: createClientUUID() })
      if (!created.ok) {
        setUploadAttempt({ files, kind, status: created.error.status >= 500 ? 'unknown' : 'rejected', message: created.error.userMessage || '导入操作未创建，待上传文件已保留。' })
        return
      }
      operationId = created.data.operationId
      const uploaded = await uploadProblemDataImport(problemId, created.data.operationId, files, kind)
      if (!uploaded.success) {
        setUploadAttempt({ operationId: created.data.operationId, files, kind, status: uploaded.status >= 500 ? 'unknown' : 'rejected', message: uploaded.status >= 500 ? '上传结果待确认；请查看导入状态，不要重复上传。' : (uploaded.message || '本批文件未上传，待上传文件已保留。') })
        return
      }
      const result = await commitProblemDataImport(problemId, created.data.operationId, dataStatus?.local.statusRevision)
      if (result.ok) {
        setUploadAttempt(null)
        toast.success(result.data.outcome === 'pending' ? '数据已上传，正在检查并启用' : result.data.message)
        await fetchTestdata()
        await fetchDataStatus()
      } else {
        const rejected = result.error.status >= 400 && result.error.status < 500
        setUploadAttempt({ operationId: created.data.operationId, files, kind, status: rejected ? 'rejected' : 'unknown', message: result.error.userMessage || (rejected ? '数据检查未通过，原正式数据未改变。' : '导入结果待确认，请先查看操作状态。') })
      }
    } catch {
      setUploadAttempt({ operationId, files, kind, status: 'unknown', message: '上传结果尚未确认，文件已保留；请先查看导入状态，不要重复上传。' })
    } finally { uploadLock.current = false; setUploading(false) }
  }
  const sha256File = async (file: File) => {
    if (!globalThis.crypto?.subtle) return null
    const digest = await globalThis.crypto.subtle.digest('SHA-256', await file.arrayBuffer())
    return Array.from(new Uint8Array(digest)).map(value => value.toString(16).padStart(2, '0')).join('')
  }
  const estimateDuplicatePairs = async (files: File[], inspected: ReturnType<typeof inspectTestdataPairs>, kind: 'official' | 'sample') => {
    if (!inspected.pairs.length || !globalThis.crypto?.subtle) return undefined
    const incomingByName = new Map(files.map(file => [file.name, file]))
    const incomingKeys = await Promise.all(inspected.pairs.map(async pair => {
      const input = incomingByName.get(pair.input)
      const output = incomingByName.get(pair.output)
      if (!input || !output) return null
      const [inputHash, outputHash] = await Promise.all([sha256File(input), sha256File(output)])
      return inputHash && outputHash ? `${inputHash}:${outputHash}` : null
    }))
    const currentByName = new Map(testdataFiles.map(file => [file.filename, file]))
    const currentKeys = new Set((kind === 'sample' ? testdataPairs.filter(pair => pair.source === 'sample') : testdataPairs.filter(pair => pair.source !== 'sample')).map(pair => {
      const input = currentByName.get(pair.input)?.sha256
      const output = currentByName.get(pair.output)?.sha256
      return input && output ? `${input}:${output}` : null
    }).filter((key): key is string => Boolean(key)))
    const validIncomingKeys = incomingKeys.filter((key): key is string => Boolean(key))
    return validIncomingKeys.length
      ? validIncomingKeys.filter(key => currentKeys.has(key)).length
      : undefined
  }
  const readUploadResult = async () => {
    const original = uploadAttempt
    if (!original || uploadLock.current) return
    uploadLock.current = true; setUploading(true)
    try {
      // The operation is the source of truth after a response timeout. Query
      // it before looking at local file hashes; a matching file only proves
      // receipt, never that the active slot was enabled.
      if (original.operationId) {
        let data: Awaited<ReturnType<typeof getProblemDataOperation>>
        try {
          data = await getProblemDataOperation(problemId, original.operationId)
        } catch (error) {
          const status = typeof error === 'object' && error && 'status' in error && typeof error.status === 'number' ? error.status : 0
          const message = typeof error === 'object' && error && 'userMessage' in error && typeof error.userMessage === 'string' ? error.userMessage : '导入状态暂时无法确认，请稍后重试。'
          setUploadAttempt({ ...original, status: status >= 500 || status === 0 ? 'unknown' : 'rejected', message })
          return
        }
        if (data.outcome === 'succeeded') {
          setUploadAttempt(null)
          toast.success(data.message || '数据已启用')
          await fetchTestdata(); await fetchDataStatus()
        } else if (data.outcome === 'failed') {
          setUploadAttempt({ ...original, status: 'rejected', message: data.message || '数据检查未通过，原正式数据未改变。' })
        } else {
          setUploadAttempt({ ...original, status: 'unknown', message: `${data.message || '导入仍在处理'}；当前正式数据未改变，请稍后再次查看状态。` })
        }
        return
      }
      const current = await listProblemTestdata(problemId)
      setTestdataFiles(current.files); setTestdataPairs(current.pairs); setTestdataLoaded(true); setTestdataLoadError(false)
      if (original.status !== 'unknown') return
      if (original.files.some(file => /\.zip$/i.test(file.name)) || !globalThis.crypto?.subtle) {
        setUploadAttempt({ ...original, message: '服务器文件已读取，但当前上传不能逐项核对；仍保留待确认，不会重发。' })
        return
      }
      const checks = await Promise.all(original.files.map(async file => {
        const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))).map(value => value.toString(16).padStart(2, '0')).join('')
        return current.files.some(item => item.sha256 === hash && item.size === file.size)
      }))
      if (checks.every(Boolean)) { setUploadAttempt(null); toast.success('服务器现有文件与本批逐项一致；未再次上传，也不代表已经应用为评测数据') }
      else setUploadAttempt({ ...original, message: '尚未找到与本批全部一致的服务器文件，继续保留待确认；不会自动重试。' })
    } catch { setUploadAttempt({ ...original, message: '服务器文件读取失败，待上传文件仍保留；没有再次上传。' }) }
    finally { uploadLock.current = false; setUploading(false) }
  }
  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>, kind: 'official' | 'sample' = 'official') => {
    const files = Array.from(event.target.files || [])
    event.target.value = ''
    if (!files.length || uploadLock.current || uploadAttempt) return
    if (!problemId) {
      setStagedFiles(current => {
        const next = [...current, ...files]; setStagedPairs(detectPairs(next)); return next
      })
      toast.success('文件已暂存，保存题目后上传')
      return
    }
    const inspected = inspectTestdataPairs(files.map(file => file.name))
    const currentPairCount = kind === 'sample' ? testdataPairs.filter(pair => pair.source === 'sample').length : testdataPairs.filter(pair => pair.source !== 'sample').length
    const duplicatePairCount = await estimateDuplicatePairs(files, inspected, kind).catch(() => undefined)
    setPendingImport({ files, kind, pairCount: inspected.pairs.length, issueCount: inspected.issues.length, currentPairCount, duplicatePairCount })
  }
  const handleDownloadAllTestdata = async () => {
    if (!problemId) return
    try {
      setDownloadingAll(true)
      const result = await downloadProblemTestdataExport(problemId)
      const filename = filenameFromContentDisposition(result.contentDisposition, 'testdata.zip')
      saveBlobDownload(result.blob, filename)
    } catch { toast.error('\u4e0b\u8f7d\u5931\u8d25') }
    finally { setDownloadingAll(false) }
  }

  const handleDownloadFile = async (file: TestdataFile) => {
    if (!problemId) return
    try {
      setDownloadingFile(file.id)
      const result = await downloadProblemTestdata(problemId, file.id)
      const fallback = file.filename.split('/').pop() || file.filename
      const filename = filenameFromContentDisposition(result.contentDisposition, fallback)
      saveBlobDownload(result.blob, filename)
    } catch { toast.error('\u4e0b\u8f7d\u5931\u8d25') }
    finally { setDownloadingFile(null) }
  }

  // ==================== 渲染 ====================

  if (loading) {
    return <div className={unifiedStyles.u1}><span className={[("resource-skeleton-line"), collisionStyles.u1].filter(Boolean).join(' ')}  aria-label="内容正在准备" /></div>
  }

  return (
    <div ref={managementRoot}>
      {/* ===== 顶部: 时间/内存 + YAML 预览切换 + 保存 ===== */}
      <div data-management-focus="configuration" hidden={Boolean(managementSection && managementSection !== 'judge')}><div className={unifiedStyles.u2}>
        <div className={unifiedStyles.u3}>
          <label className={unifiedStyles.u4}>时间限制</label>
          <Input type="number" value={timeLimit} onChange={(e) => onTimeLimitChange(e.target.value)}
            placeholder="1000" className={unifiedStyles.limitInput} />
          <span className={unifiedStyles.u5}>ms</span>
        </div>
        <div className={unifiedStyles.u3}>
          <label className={unifiedStyles.u4}>内存限制</label>
          <Input type="number" value={memoryLimit} onChange={(e) => onMemoryLimitChange(e.target.value)}
            placeholder="256" className={unifiedStyles.limitInput} />
          <span className={unifiedStyles.u5}>MB</span>
        </div>
        <div className={unifiedStyles.u6}>
          <Button variant="primary" type="button" onClick={() => void handleSaveConfig()} disabled={saving || Boolean(pendingConfig) || loading || transitioningMode || ['queued', 'unknown'].includes(modeOutcome?.status || '')}>
            {saving ? '保存中...' : '保存评测配置'}
          </Button>
        </div>
      </div>

        {configNotice && (
          <div role="status">
            {configNotice}
            {pendingConfig && <Button type="button" size="sm" variant="outline" loading={checkingConfig} onClick={checkConfigUpdate}>查看更新状态</Button>}
          </div>
        )}
      </div>
      {managementSection === 'testdata' && <nav aria-label="测试数据分区" className={unifiedStyles.dataViews}>
        {([['files', '数据与样例', undefined], ['generation', '生成与检查', 'programs']] as const).map(([view, title, target]) =>
          <Button key={view} variant={dataView === view ? 'secondary' : 'ghost'} aria-current={dataView === view ? 'page' : undefined} onClick={() => onDataFocus?.(target)}>{title}</Button>
        )}
      </nav>}
      {/* ===== Tab 切换 ===== */}
      {!managementSection && <div className={unifiedStyles.u9}>
        {([['basic', '基础配置'], ...(judgeMode === 'oi' && problemId ? [['data', '数据与分组'] as const] : []), ...(judgeMode === 'acm' ? [['testdata', '测试数据'] as const] : []), ...(problemId ? [['assets', '评测资产与生成'] as const, ['hack', '数据贡献'] as const] : [])] as const).map(([key, label]) => (
          <Button variant="ghost" type="button" key={key} onClick={() => {
            if (key === 'data') setGraphVisited(true)
            setActiveTab(key)
          }}
            className={unifiedStyles.tabButton} aria-selected={activeTab === key}
          >
            {label}
            {key === 'testdata' && (testdataFiles.length > 0 || stagedFiles.length > 0) && (
              <span className={unifiedStyles.u10}>({testdataFiles.length + stagedFiles.length})</span>
            )}
          </Button>
        ))}
      </div>

      }
      {activeTab === 'basic' && modeOutcome && <div role="status"><p>{modeOutcome.message}</p>{['queued', 'unknown'].includes(modeOutcome.status) && <Button variant="outline" loading={transitioningMode} onClick={checkModeTransition}>读取原赛制更新</Button>}</div>}
      {judgeMode === 'oi' && problemId && (activeTab === 'data' || graphVisited) && (
        <div data-management-focus="groups" hidden={activeTab !== 'data'}><ProblemTestGraphPanel problemId={problemId} onDirtyChange={setTestGraphDirty} /></div>
      )}

      {/* ===== 基础配置 Tab ===== */}
      {activeTab === 'basic' && (
        <div>
          {/* 评测赛制 */}
          <div className={unifiedStyles.settingsCard}>
            <div className={unifiedStyles.sectionHeading}>评测赛制</div>
            <div className={unifiedStyles.u11}>
              {([['acm', 'ACM 赛制'], ['oi', 'OI 赛制']] as const).map(([mode, label]) => (
                <Button variant="ghost" type="button" key={mode} disabled={saving || Boolean(pendingConfig)} onClick={() => {
                  if (mode !== loadedJudgeMode) { setPendingJudgeMode(mode); return }
                  setJudgeMode(mode)
                  // Lemon supports partial scores and is intentionally OI-only.
                  // Clear it when switching to ACM so an invalid combination cannot be saved.
                  if (mode === 'acm' && checkerType === 'lemon') {
                    setCheckerType('default')
                    setCheckerFile('')
                    setCheckerCategory('preset')
                  }
                  if (mode === 'oi' && subtasks.length === 0) {
                    const cases = problemId ? testdataPairs : stagedPairs
                    setSubtasks([{ id: 1, score: 100, type: 'min', cases }])
                  }
                }} className={unifiedStyles.optionButton} aria-selected={judgeMode === mode}>
                  {label}
                </Button>
              ))}
            </div>
          </div>

          {/* 题目类型 */}
          <div className={unifiedStyles.settingsCard}>
            <div className={unifiedStyles.sectionHeading}>题目类型</div>
            <div className={unifiedStyles.u11}>
              {PROBLEM_TYPES.map(pt => (
                <Button variant="ghost" type="button" key={pt.value} onClick={() => setProblemType(pt.value)}
                  className={unifiedStyles.optionButton} aria-selected={problemType === pt.value}
                >
                  {pt.label}
                </Button>
              ))}
            </div>
          </div>

          {/* 传统题: Checker 配置 */}
          {problemType === 'default' && (
            <div data-management-focus="checker" className={unifiedStyles.settingsCard}>
              <div className={unifiedStyles.sectionHeading}>答案比较方式</div>

              <div className={unifiedStyles.u13}>
                {[{ v: 'default', l: '忽略行末空白' }, { v: 'strict', l: '严格比较' }, { v: 'testlib', l: 'testlib' }, ...(judgeMode === 'oi' ? [{ v: 'lemon', l: 'Lemon' }] : []), { v: 'other', l: '其他' }].map(o => (
                  <Button variant="ghost" type="button" key={o.v} onClick={() => { setCheckerType(o.v); setIgnoreTrailingSpace(o.v !== 'strict'); if (o.v === 'testlib') setCheckerCategory('preset') }}
                    className={`${unifiedStyles.optionButton} ${unifiedStyles.optionButtonSmall}`} aria-selected={checkerType === o.v}
                  >{o.l}</Button>
                ))}
              </div>

              {checkerType === 'testlib' && (
                <div className={unifiedStyles.settingsGrid}>
                  <div>
                    <label className={unifiedStyles.fieldLabel}>类型</label>
                    <Select aria-label="选择" value={checkerCategory} onChange={(e) => setCheckerCategory(e.target.value as 'preset' | 'custom')}>
                      <option value="preset">预设</option>
                      <option value="custom">自定义</option>
                    </Select>
                  </div>
                  {checkerCategory === 'preset' ? (
                    <div>
                      <label className={unifiedStyles.fieldLabel}>Checker</label>
                      <Select aria-label="选择" value={checkerPreset} onChange={(e) => setCheckerPreset(e.target.value)}>
                        <option value="acmp">acmp</option>
                        <option value="ncmp">ncmp (整数比较)</option>
                        <option value="rcmp4">rcmp4 (浮点 1e-4)</option>
                        <option value="rcmp6">rcmp6 (浮点 1e-6)</option>
                        <option value="rcmp9">rcmp9 (浮点 1e-9)</option>
                        <option value="wcmp">wcmp (token 比较)</option>
                        <option value="yesno">yesno (YES/NO)</option>
                      </Select>
                    </div>
                  ) : (
                    <div>
                      <label className={unifiedStyles.fieldLabel}>Checker 文件</label>
                      <Input type="text" value={checkerFile} onChange={(e) => setCheckerFile(e.target.value)} placeholder="如: checker.cpp" />
                    </div>
                  )}
                </div>
              )}

              {checkerType === 'other' && (
                <div className={unifiedStyles.settingsGrid}>
                  <div>
                    <label className={unifiedStyles.fieldLabel}>接口类型</label>
                    <Select aria-label="选择" value={checkerPreset} onChange={(e) => setCheckerPreset(e.target.value)}>
                      {CHECKER_INTERFACES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
                    </Select>
                  </div>
                  <div>
                    <label className={unifiedStyles.fieldLabel}>Checker 文件</label>
                    <Input type="text" value={checkerFile} onChange={(e) => setCheckerFile(e.target.value)} placeholder="如: checker.cpp" />
                  </div>
                </div>
              )}
              {problemId && (checkerType === 'other' || checkerType === 'lemon' || checkerType === 'testlib' && checkerCategory === 'custom') && <div>
          <div className={unifiedStyles.u48}>
            <label className={unifiedStyles.uploadButton} data-disabled={checkerUploading}>
              {checkerUploading ? '上传中...' : '上传 Checker'}
              <Input ref={checkerInputRef} type="file" multiple accept=".cpp,.cc,.cxx" onChange={handleCheckerUpload} className={unifiedStyles.u49} disabled={checkerUploading} />
            </label>
          </div>
          {checkerFiles.map(file => <div key={file.id} className={unifiedStyles.u50}><code>{file.fileName}</code><Button variant="danger" size="sm" type="button" onClick={() => handleCheckerDelete(file)}>删除</Button></div>)}
              </div>}
            </div>
          )}

          {/* 交互题 */}
          {problemType === 'interactive' && (
            <div className={unifiedStyles.settingsCard}>
              <div className={unifiedStyles.sectionHeading}>交互器 (Interactor)</div>
              <div className={`${unifiedStyles.settingsGrid} ${unifiedStyles.twoToOneGrid}`}>
                <div>
                  <label className={unifiedStyles.fieldLabel}>Interactor 文件</label>
                  <Input type="text" value={interactorFile} onChange={(e) => setInteractorFile(e.target.value)} placeholder="如: interactor.cpp" />
                </div>
                <div>
                  <label className={unifiedStyles.fieldLabel}>语言</label>
                  <Select aria-label="选择" value={interactorLang} onChange={(e) => setInteractorLang(e.target.value)}>
                    <option value="auto">自动</option><option value="cpp">C++</option><option value="c">C</option><option value="python">Python</option>
                  </Select>
                </div>
              </div>
            </div>
          )}

          {/* 通信题 */}
          {problemType === 'communication' && (
            <div className={unifiedStyles.settingsCard}>
              <div className={unifiedStyles.sectionHeading}>管理器 (Manager)</div>
              <div className={`${unifiedStyles.settingsGrid} ${unifiedStyles.twoToOneGrid}`}>
                <div>
                  <label className={unifiedStyles.fieldLabel}>Manager 文件</label>
                  <Input type="text" value={managerFile} onChange={(e) => setManagerFile(e.target.value)} placeholder="如: manager.cpp" />
                </div>
                <div>
                  <label className={unifiedStyles.fieldLabel}>语言</label>
                  <Select aria-label="选择" value={managerLang} onChange={(e) => setManagerLang(e.target.value)}>
                    <option value="auto">自动</option><option value="cpp">C++</option><option value="c">C</option><option value="python">Python</option>
                  </Select>
                </div>
              </div>
              <div className={unifiedStyles.u15}>
                <label className={unifiedStyles.fieldLabel}>进程数</label>
                <Input type="number" value={numProcesses} onChange={(e) => setNumProcesses(parseInt(e.target.value) || 2)} min={2} max={10} />
              </div>
            </div>
          )}

          {/* 提交答案题 */}
          {problemType === 'submit_answer' && (
            <div className={unifiedStyles.settingsCard}>
              <div className={unifiedStyles.sectionHeading}>提交答案题配置</div>
              <label className={unifiedStyles.u16}>
                <Input type="checkbox" checked={submitAnswerMulti} onChange={(e) => setSubmitAnswerMulti(e.target.checked)} />
                Multi-file（多文件提交）
              </label>
              {submitAnswerMulti && (
                <div className={unifiedStyles.u17}>
                  <label className={unifiedStyles.fieldLabel}>文件名模板</label>
                  <Input type="text" value={submitAnswerFilename} onChange={(e) => setSubmitAnswerFilename(e.target.value)} placeholder="#.txt" />
                </div>
              )}
            </div>
          )}

          {/* 额外文件 */}
          {!['submit_answer', 'objective'].includes(problemType) && (
            <div className={unifiedStyles.settingsCard}>
              <div className={unifiedStyles.sectionHeading}>额外文件</div>
              <div className={unifiedStyles.settingsGrid}>
                <div>
                  <label className={unifiedStyles.fieldLabel}>用户额外文件（提交时可访问）</label>
                  <Input type="text" value={userExtraFiles.join(', ')}
                    onChange={(e) => setUserExtraFiles(e.target.value.split(',').map(s => s.trim()).filter(Boolean))}
                    placeholder="如: in.txt, data.csv（逗号分隔）" />
                </div>
                <div>
                  <label className={unifiedStyles.fieldLabel}>评测额外文件（评测时可访问）</label>
                  <Input type="text" value={judgeExtraFiles.join(', ')}
                    onChange={(e) => setJudgeExtraFiles(e.target.value.split(',').map(s => s.trim()).filter(Boolean))}
                    placeholder="如: judge.txt（逗号分隔）" />
                </div>
              </div>
            </div>
          )}

          {/* 语言限制 */}
          {!['submit_answer', 'objective'].includes(problemType) && (
            <div className={unifiedStyles.settingsCard}>
              <div className={unifiedStyles.sectionHeading}>语言限制</div>
              <div className={unifiedStyles.u20}>
                {LOCAL_JUDGE_LANGUAGES.map(lang => (
                  <label key={lang} className={unifiedStyles.languageOption} data-selected={langs.includes(lang)}>
                    <Input type="checkbox" checked={langs.includes(lang)}
                      onChange={(e) => e.target.checked ? setLangs([...langs, lang]) : setLangs(langs.filter(l => l !== lang))} />
                    {getLanguageLabel(lang)}
                  </label>
                ))}
              </div>
              {langs.length === 0 && <p className={unifiedStyles.u21}>允许评测机支持的全部语言</p>}
              {langs.some(lang => !LOCAL_JUDGE_LANGUAGES.some(local => local === lang)) && <Button variant="outline" onClick={() => setLangs(current => current.filter(lang => LOCAL_JUDGE_LANGUAGES.some(local => local === lang)))}>移除当前不可用的语言</Button>}
            </div>
          )}
        </div>
      )}

      {/* ===== 测试数据 Tab ===== */}
      {activeTab === 'testdata' && testdataLoadError && <div role="alert">测试数据读取失败，不能确认使用情况。<Button variant="outline" onClick={fetchTestdata}>重新读取</Button></div>}
      {(activeTab === 'testdata' || testdataVisited) && (
        <div data-management-focus="import" hidden={activeTab !== 'testdata'}>
          {dataStatus && <section aria-label="本地评测状态" className={unifiedStyles.settingsCard}>
            <div className={unifiedStyles.sectionHeading}>本地评测</div>
            <p role="status">
              {dataStatusStale
                ? '状态待确认 · 最近一次状态读取失败，请重新读取'
                : dataStatus.local.state === 'ready'
                  ? '可评测'
                  : `${({ ready: '可评测', unconfigured: '未配置', incomplete: '待完善', checking: '检查中', unavailable: '暂不可用', error: '数据异常', unknown: '状态待确认' } as Record<string, string>)[dataStatus.local.state]}${dataStatus.local.message ? ` · ${dataStatus.local.message}` : ''}`}
            </p>
            {dataStatus.update && <p className={unifiedStyles.u5}>本次更新：{dataStatus.update.message}；当前正式数据{dataStatus.update.currentDataUnaffected ? '未改变' : '已更新'}</p>}
          </section>}
          {uploadAttempt && <section aria-label="待上传文件">
            <p role="status">{uploadAttempt.message}</p>
            <ul>{uploadAttempt.files.map((file, index) => <li key={index}>{file.name}{uploadAttempt.status === 'rejected' && <Button variant="ghost" disabled={uploading} onClick={() => setUploadAttempt(current => current && { ...current, files: current.files.filter((_, position) => position !== index) })}>移除</Button>}</li>)}</ul>
            <Button variant="outline" disabled={uploading} onClick={readUploadResult}>{uploadAttempt.operationId ? '查看导入状态' : '读取服务器文件'}</Button>
            {uploadAttempt.status === 'rejected' && <Button variant="primary" disabled={uploading || !uploadAttempt.files.length} onClick={() => performUpload(uploadAttempt.files, uploadAttempt.kind)}>重试保留的文件（将生成新编号）</Button>}
            {uploadAttempt.status !== 'unknown' && <Button variant="ghost" disabled={uploading} onClick={() => setUploadAttempt(null)}>取消本批上传</Button>}
          </section>}
          <JudgeTestdataPanel
          configurationRevision={configRevision}
          filesLoaded={testdataLoaded && !testdataLoadError}
          onRefresh={fetchTestdata}
          problemId={problemId}
          stagedFiles={stagedFiles}
          testdataFiles={testdataFiles}
          testdataPairs={testdataPairs}
          uploading={uploading}
          uploadBlocked={Boolean(uploadAttempt || pendingImport)}
          downloadingFile={downloadingFile}
          downloadingAll={downloadingAll}
          fileInputRef={fileInputRef}
          sampleFileInputRef={sampleFileInputRef}
          onUpload={handleFileUpload}
          onSampleUpload={event => void handleFileUpload(event, 'sample')}
          onDownloadAll={() => void handleDownloadAllTestdata()}
          onDownload={(file) => void handleDownloadFile(file)}
        /></div>
      )}

      {(activeTab === 'hack' || hackVisited) && problemId && (
        <div hidden={activeTab !== 'hack'}>
          <ProblemContributionAdminPanel
            key={problemId}
            problemId={problemId}
            judgeMode={judgeMode}
            problemType={problemType}
            active={active && activeTab === 'hack'}
            onTechnicalRows={onTechnicalRows}
          />
        </div>
      )}
      {(activeTab === 'assets' || managementSection) && problemId && <ProblemJudgeAssetsPanel problemId={problemId} judgeMode={judgeMode}
        managementSection={managementSection} active={active} dataView={dataView} focus={focus} libraryScope={libraryScope} onTechnicalRows={onTechnicalRows} />}

      {/* ===== 确认弹窗 ===== */}
      <ConfirmModal
        isOpen={!!pendingImport}
        onClose={() => { if (!uploading) setPendingImport(null) }}
        onConfirm={() => {
          const current = pendingImport
          if (!current) return
          setPendingImport(null)
          void performUpload(current.files, current.kind)
        }}
        title="确认导入并启用数据？"
        message={pendingImport
          ? `当前${pendingImport.kind === 'sample' ? '样例' : '正式'}数据 ${pendingImport.currentPairCount} 组；本次识别 ${pendingImport.pairCount} 组，共 ${pendingImport.files.length} 个文件。${pendingImport.duplicatePairCount !== undefined ? `其中重复 ${pendingImport.duplicatePairCount} 组，预计新增 ${Math.max(0, pendingImport.pairCount - pendingImport.duplicatePairCount)} 组。` : '重复内容将自动去重。'}${pendingImport.issueCount ? `另有 ${pendingImport.issueCount} 项无法自动配对，确认后会拒绝本批，不会改变当前正式数据。` : '系统会自动校验并启用；历史提交不会重评。'}`
          : ''}
        confirmText={uploading ? '处理中…' : '导入并启用'}
        loading={uploading}
      />
      <ConfirmModal
        isOpen={!!confirmState}
        onClose={() => setConfirmState(null)}
        onConfirm={() => { confirmState?.action(); setConfirmState(null) }}
        title="确认操作"
        message={confirmState?.message || ''}
        confirmText="确认"
        danger
      />
      <ConfirmModal
        isOpen={!!pendingJudgeMode}
        onClose={() => { if (!transitioningMode) setPendingJudgeMode(null) }}
        onConfirm={confirmModeTransition}
        title={`切换为 ${pendingJudgeMode?.toUpperCase() || ''} 评测模式？`}
        message="切换赛制会生成新版本正式测试数据并自动关闭反例贡献；已有比赛、训练和作业不受影响，切换后需重新确认配置。"
        confirmText={transitioningMode ? '更新中…' : '确认更新'}
        danger
      />
    </div>
  )
  }
)
