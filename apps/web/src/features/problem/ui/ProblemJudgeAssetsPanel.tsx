'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AiValidatorRequest, JudgeProgram, CandidateSelectorPreview, DataGenerationJob, DataGenerationJobDetail, ProblemCandidatePool, ProblemJudgeProgramReview, ProblemWrongCorpus } from '@oi-manager/contracts'
import { FileText } from 'lucide-react'
import type { LibraryScope } from '../model/problemLibraries'
import type { ProblemTechnicalRow } from './ProblemTechnicalDetails'
import { useAuth } from '@/features/auth'
import { Button } from '@/components/ui/Button'
import { ApiError } from '@/lib/apiClient'
import { publicErrorMessage } from '@/lib/humanErrors'
import { createClientUUID } from '@/lib/uuid'
import { useUnsavedChanges } from '@/components/navigation/UnsavedChangesProvider'
import { DataGenerationInputs, generationCases, newGenerationInput, type GenerationInputRow } from './DataGenerationInputs'
import { ConfirmDialog, FormDialog } from '@/components/ui/Dialogs'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import { TableRoot, TableHead, TableBody, TableRow, TableHeaderCell, TableCell } from '@/components/ui/TablePrimitives'
import { useToast } from '@/components/ui/Toast'
import styles from './ProblemJudgeAssetsPanel.module.css'
import { JudgeProgramEditor, type JudgeProgramEditSeed } from './JudgeProgramEditor'
import { judgeProgramKindLabel, judgeProgramLanguageLabel } from '../model/judge-program-display'
import type { JudgeProgramKind, ProgramCatalog } from '../model/judgeProgramTemplateTypes'
import { ProblemLocalJudgeReadinessPanel } from './ProblemLocalJudgeReadinessPanel'
import { ProblemQualityPanel } from './ProblemQualityPanel'
import { ProblemFormalDataPanel } from './ProblemFormalDataPanel'
import { getJudgeProgramTemplate, listJudgeProgramTemplates } from '../api/judgeProgramTemplateApi'
import { getProblemTestSetWriter } from '../api/problemJudgeSettingsApi'
import { getProblemTestGraph } from '../api/problemTestGraphApi'
import { getProblemAiUsage } from '../api/problemDetailApi'
import { importProblemTestdata } from '../api/problemFilesApi'
import { cloneJudgeProgramVersionAsCandidate, compileJudgeProgramVersion, decideJudgeProgramReview, getJudgeProgramCapabilities, getJudgeProgramVerification, listJudgeProgramReviews, listJudgePrograms, listStandardCrossChecks, preflightJudgeProgramVersion, setStandardCrossChecks, submitJudgeProgramReview, updateJudgeProgram } from '../api/judgeProgramApi'
import { generateAiValidator, generateAiValidatorSpec, getAiValidatorRequest, repairAiValidator, saveAiValidator, saveAiValidatorSpec } from '../api/problemAiValidatorApi'
import { createDataGenerationJob, getDataGenerationJob, listDataGenerationJobs, promoteDataGenerationJob } from '../api/problemDataGenerationApi'
import { emergencyPublishCandidate, getCandidatePool, getWrongCorpus, previewCandidateSelector, rebuildWrongCorpus, updateCandidatePolicy } from '../api/problemCandidatePoolApi'
import { downloadProgramTemplatesBundle, downloadTestdataTemplate } from './testdataTemplate'

type Version = { id: string; versionNumber: number; language: string; source: string; origin: string; compileStatus: string; lifecycleStatus: string; protocol: string; protocolConfig?: unknown; templateId?: string | null; createdAt: string; createdBy?: string }
type Program = { id: string; kind: JudgeProgramKind; name: string; createdBy: string; language: string; currentVersionId?: string | null; versions: Version[]; versionPage?: number; versionPageSize?: number; versionTotal?: number }
const toProgramView = (program: JudgeProgram): Program => ({ ...program, id: String(program.id), versions: (program.versions || []).map(version => ({ ...version, id: String(version.id) })) })
type Graph = { slot: 'STABLE' | 'EVOLVING'; graphHash: string; fencingToken: number; subtasks: Array<{ id: number; score?: number; dependencies?: number[]; groups: Array<{ key: string; name: string; kind: string }> }> }
type AiUsage = { markdownStatements: Array<{ id: string; language?: string; maxReservedTokens: number }> }
type AssetsTab = 'programs' | 'import' | 'generate' | 'candidates' | 'pool' | 'corpus' | 'quality' | 'slots'
type AiValidatorView = AiValidatorRequest & { dsl?: boolean }
type PromoteRequest = {
  expectedEvolvingFencingToken: number
  caseIds: string[]
  assignments?: Array<{ caseId: string; subtaskId: number; groupKey: string }>
}

const ASSETS_TABS: Array<[AssetsTab, string]> = [
  ['programs', '评测程序'], ['import', '数据导入'], ['generate', '数据生成'], ['candidates', '生成任务'],
  ['pool', '候选测试数据'], ['corpus', '历史错误行为'], ['quality', '质量评估'], ['slots', '数据版本'],
]

const JOB_STATUS_LABELS: Record<string, string> = { queued: '排队中', running: '处理中', finalizing: '正在完成', completed: '已完成', promotion_pending: '等待数据更新', promoted: '演进数据已采用', failed: '失败', cancelled: '已取消' }
const GENERATION_FAILURE_LABELS: Record<string, string> = {
  generator: '生成输入失败', validator: '输入检查失败', standard: '生成答案失败',
  classifier: '子任务判定失败', duplicate: '输入重复', assets: '程序版本不可用',
}
const CASE_STATUS_LABELS: Record<string, string> = { queued: '排队中', running: '处理中', generated: '已生成', validated: '检查通过', promoted: '演进数据已采用', failed: '失败', rejected: '未通过' }
const PROGRAM_STATUS_LABELS: Record<string, string> = { draft: '草稿', compiled: '已编译', verified: '检查通过', active: '已启用', retired: '已停用', failed: '失败' }
const SOURCE_LABELS: Record<string, string> = { generator: '自动生成', direct_data: '直接补充', hack: '补充数据', upload: '上传数据' }
const TARGET_LABELS: Record<string, string> = { official: '正式评测数据', hack_gate: '质量保护数据' }
const CONTRIBUTION_MODE_LABELS: Record<string, string> = { closed: '暂不接收', limited: '观察中', open: '可自动评估' }

function displayLabel(labels: Record<string, string>, value: string | null | undefined, fallback = '状态待确认') {
  if (!value) return fallback
  const label = labels[value]
  return label === undefined ? fallback : label
}

function AiRuleSummary({ value }: { value: unknown }) {
  const spec = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
  if (!spec) return <p className={styles.muted}>暂时没有可展示的规则内容。</p>

  const inputs = Array.isArray(spec.input) ? spec.input : []
  const assertions = Array.isArray(spec.assertions) ? spec.assertions : []
  const strictEnd = spec.strictEof === true

  return <dl className={styles.protocolCard}>
    <div><dt>输入项</dt><dd>{inputs.length} 项</dd></div>
    <div><dt>附加约束</dt><dd>{assertions.length} 条</dd></div>
    <div><dt>多余内容</dt><dd>{strictEnd ? '不允许' : '按题目规则处理'}</dd></div>
  </dl>
}

function candidateStatusLabel(value: string) {
  if (['UPLOADED', 'ADMITTED', 'VALIDATING'].includes(value)) return '检查中'
  if (value === 'ELIGIBLE') return '等待采用'
  if (value === 'SELECTED' || value.startsWith('EVALUATING_')) return '质量评估中'
  if (value === 'WAITING_REPLACEMENT') return '等待替换窗口'
  if (value === 'ELIGIBLE_NOT_SELECTED') return '本次未采用'
  if (value === 'PROMOTED') return '已采用'
  if (value === 'REDUNDANT') return '与现有数据重复'
  if (value === 'REJECTED') return '未通过'
  if (value === 'FAILED') return '处理失败'
  if (value === 'STALE') return '需要重新检查'
  if (value === 'EXPIRED') return '已过期'
  return '状态待确认'
}

type ManagementSection = 'judge' | 'testdata' | 'contributions' | 'publish'
const sectionTabs: Record<ManagementSection, AssetsTab[]> = { judge: ['programs'], testdata: ['generate', 'candidates'], contributions: ['pool', 'corpus'], publish: ['quality'] }

export function ProblemJudgeAssetsPanel({ problemId, judgeMode, managementSection, active = true, focus, contributorMode = false, dataView, libraryScope, onTechnicalRows }: { problemId: string; judgeMode: 'acm' | 'oi'; managementSection?: ManagementSection; active?: boolean; focus?: string; contributorMode?: boolean; dataView?: 'files' | 'generation' | 'versions'; libraryScope?: LibraryScope; onTechnicalRows?: (rows: ProblemTechnicalRow[]) => void }) {
  const { user } = useAuth()
  const toast = useToast()
  const [requestedTab, setTab] = useState<AssetsTab>('programs')
  const generationWorkspace = managementSection === 'testdata' && dataView === 'generation'
  const workspaceActive = active && !(managementSection === 'testdata' && dataView === 'files')
    && !(managementSection === 'judge' && dataView !== undefined)
  const visibleTabs = managementSection ? ASSETS_TABS.filter(([value]) => sectionTabs[managementSection].includes(value)) : ASSETS_TABS
  const tab = managementSection === 'testdata' && dataView ? dataView === 'versions' ? 'slots' : 'generate'
    : visibleTabs.some(([value]) => value === requestedTab) ? requestedTab : visibleTabs[0][0]
  const showPrograms = workspaceActive && (tab === 'programs' || generationWorkspace)
  const showJobs = workspaceActive && (tab === 'candidates' || generationWorkspace)
  const [programsVisited, setProgramsVisited] = useState(showPrograms)
  useEffect(() => {
    if (showPrograms) setProgramsVisited(true)
  }, [showPrograms])
  useEffect(() => {
    if (focus === 'generate') setTab('generate')
    if (focus === 'candidates') setTab('pool')
    if (focus === 'checks') setTab('quality')
    if (generationWorkspace && ['standard', 'validator', 'generator', 'classifier'].includes(focus || '')) {
      const kind = focus as JudgeProgramKind
      setOpenProgramKinds(current => current.includes(kind) ? current : [...current, kind])
      setEditingProgramKind(kind)
    }
  }, [focus, generationWorkspace])
  const loadRequestRef = useRef(0)
  const invalidateLoadRequest = useCallback(() => { loadRequestRef.current++ }, [])
  const [loadError, setLoadError] = useState('')
  const [corpusOpen, setCorpusOpen] = useState(false)
  const [qualityOpen, setQualityOpen] = useState(false)
  const [qualityVisited, setQualityVisited] = useState(false)
  const [formalVisited, setFormalVisited] = useState(false)
  useEffect(() => { if (workspaceActive && tab === 'quality') setQualityVisited(true); if (workspaceActive && tab === 'slots') setFormalVisited(true) }, [workspaceActive, tab])
  const [programs, setPrograms] = useState<Program[]>([])
  const [crossChecks, setCrossChecks] = useState<{ revision: number; checks: Array<{ versionId: number; programId: number; orderIndex: number; versionNumber: number; programName: string; sourceSha256: string }> } | null>(null)
  const [crossCheckSelection, setCrossCheckSelection] = useState<string[]>([])
  const [crossCheckSaving, setCrossCheckSaving] = useState(false)
  const [programCapabilities, setProgramCapabilities] = useState<{ canReadPrograms: boolean; canCreatePrograms: boolean; canSubmitReview: boolean; canManageReview: boolean; canActivate: boolean } | null>(null)
  const [reviews, setReviews] = useState<ProblemJudgeProgramReview[]>([])
  const programActionLock = useRef(false)
  const [programAction, setProgramAction] = useState<{ programId: string; versionId: string; mode: 'compile' | 'preflight' | 'activation'; requestId: string } | null>(null)
  const [programActionMessage, setProgramActionMessage] = useState('')
  const [programActionReload, setProgramActionReload] = useState(0)
  const [jobs, setJobs] = useState<DataGenerationJob[]>([])
  const [selectedJob, setSelectedJob] = useState<DataGenerationJobDetail | null>(null)
  const [graph, setGraph] = useState<Graph | null>(null)
  const [saving, setSaving] = useState(false)
  const [templateBusy, setTemplateBusy] = useState(false)
  const [catalog, setCatalog] = useState<ProgramCatalog | null>(null)
  const [openProgramKinds, setOpenProgramKinds] = useState<JudgeProgramKind[]>([])
  const [editingProgramKind, setEditingProgramKind] = useState<JudgeProgramKind | null>(null)
  const [standardId, setStandardId] = useState(''), [validatorId, setValidatorId] = useState(''), [generatorId, setGeneratorId] = useState('')
  const [sourceMode, setSourceMode] = useState<'generator' | 'input'>(managementSection ? 'input' : 'generator')
  const [generationRows, setGenerationRows] = useState<GenerationInputRow[]>(() => [newGenerationInput(1)])
  const generationBaseline = useRef<string | null>(null)
  const generationInputRef = useRef('')
  const generationFingerprint = JSON.stringify({ sourceMode, standardId, validatorId, generatorId, generationRows })
  generationInputRef.current = generationFingerprint
  if (generationBaseline.current === null) generationBaseline.current = generationFingerprint
  useUnsavedChanges(`problem-generation:${problemId}`, generationFingerprint !== generationBaseline.current, generationFingerprint)
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null)
  const [jobError, setJobError] = useState('')
  const [pollRevision, setPollRevision] = useState(0)
  const [selectedCases, setSelectedCases] = useState<Set<string>>(new Set())
  const [generationMessage, setGenerationMessage] = useState('')
  const [adoptionConfirm, setAdoptionConfirm] = useState<{ jobId: string; body: PromoteRequest } | null>(null)
  const adoptionLock = useRef(false)
  const [unknownJobId, setUnknownJobId] = useState('')
  const unknownJobKind = useRef<'generation' | 'adoption'>('generation')
  const generationLock = useRef(false)
  const [aiRequest, setAiRequest] = useState<AiValidatorView | null>(null)
  const aiLock = useRef(false)
  const [pendingAi, setPendingAi] = useState<{ requestId: string; dsl: boolean; saving: boolean } | null>(null)
  const [aiMessage, setAiMessage] = useState('')
  const [aiUsage, setAiUsage] = useState<AiUsage | null>(null)
  const [statementId, setStatementId] = useState('')
  const [assignments, setAssignments] = useState<Record<string, string>>({})
  const [importFiles, setImportFiles] = useState<File[]>([])
  const [candidatePool, setCandidatePool] = useState<ProblemCandidatePool | null>(null)
  const [corpus, setCorpus] = useState<ProblemWrongCorpus | null>(null)
  const [selectorPreview, setSelectorPreview] = useState<CandidateSelectorPreview | null>(null)
  const selectorLock = useRef(false)
  const [selectorBusy, setSelectorBusy] = useState(false)
  const [selectorMessage, setSelectorMessage] = useState('')
  const [selectorUnknown, setSelectorUnknown] = useState(false)
  const [selectorObserved, setSelectorObserved] = useState(false)
  const [emergencyCandidate, setEmergencyCandidate] = useState<string | null>(null)
  const [emergencyReason, setEmergencyReason] = useState('')
  const emergencyLock = useRef(false)
  const [pendingEmergency, setPendingEmergency] = useState<{ candidateId: string; writerId?: string } | null>(null)
  const [emergencyMessage, setEmergencyMessage] = useState('')
  useUnsavedChanges(`problem-asset-operations:${problemId}`, saving || Boolean(pendingAi) || Boolean(unknownJobId) || Boolean(programAction) || selectorUnknown || Boolean(pendingEmergency), JSON.stringify([pendingAi, unknownJobId, programAction, selectorUnknown, pendingEmergency]))

  const load = useCallback(async () => {
    if (!workspaceActive) return
    const requestId = ++loadRequestRef.current
    const needPrograms = ['programs', 'generate', 'candidates'].includes(tab)
    const needJobs = showJobs
    const needAi = showPrograms && !contributorMode
    const needProgramReviews = showPrograms
    try {
      setLoadError('')
      const graphRequest = !contributorMode && judgeMode === 'oi' && ['programs', 'generate', 'candidates'].includes(tab)
        ? getProblemTestGraph(problemId)
            .then(data => ({ data: data as Graph, error: null as string | null }))
            .catch(() => ({ data: null, error: '数据与分组加载失败' }))
        : Promise.resolve({ data: null, error: null as string | null })
      const templateRequest = tab === 'generate' ? listJudgeProgramTemplates()
        .then(data => ({ data, error: null as string | null }))
        .catch(() => ({ data: null, error: '评测程序模板加载失败' })) : Promise.resolve({ data: null, error: null })
      const aiUsageRequest = needAi ? getProblemAiUsage(problemId)
        .then(data => ({ data: data as AiUsage, error: null as string | null }))
        .catch(() => ({ data: null, error: 'AI 使用信息加载失败' })) : Promise.resolve({ data: null, error: null })

      const programRequest = needPrograms ? listJudgePrograms(problemId)
        .then(data => ({ data: data.map(toProgramView), error: null as string | null }))
        .catch(() => ({ data: null, error: '评测程序加载失败' })) : Promise.resolve({ data: null, error: null })
      const capabilityRequest = needPrograms ? getJudgeProgramCapabilities(problemId)
        .then(data => ({ data, error: null as string | null }))
        .catch(() => ({ data: null, error: '评测程序权限加载失败' })) : Promise.resolve({ data: null, error: null })
      const reviewRequest = needProgramReviews ? listJudgeProgramReviews(problemId)
        .then(data => ({ data, error: null as string | null }))
        .catch(() => ({ data: null, error: '审核状态加载失败' })) : Promise.resolve({ data: null, error: null })
      const jobRequest = needJobs ? listDataGenerationJobs(problemId)
        .then(data => ({ data, error: null as string | null }))
        .catch(() => ({ data: null, error: '生成任务加载失败' })) : Promise.resolve({ data: null, error: null })
      const poolRequest = tab === 'pool' ? getCandidatePool(problemId)
        .then(data => ({ data, error: null as string | null }))
        .catch(() => ({ data: null, error: '候选测试数据加载失败' })) : Promise.resolve({ data: null, error: null })
      const corpusRequest = tab === 'corpus' || managementSection === 'contributions' && corpusOpen ? getWrongCorpus(problemId)
        .then(data => ({ data, error: null as string | null }))
        .catch(() => ({ data: null, error: '历史错误行为加载失败' })) : Promise.resolve({ data: null, error: null })
      const crossCheckRequest = needPrograms && !contributorMode ? listStandardCrossChecks(problemId)
        .then(data => ({ data, error: null as string | null }))
        .catch(() => ({ data: null, error: '交叉校验配置加载失败' })) : Promise.resolve({ data: null, error: null as string | null })
      const [programResult, capabilityResult, reviewResult, jobResult, graphResult, aiUsageResult, poolResult, corpusResult, templateResult, crossCheckResult] = await Promise.all([
        programRequest, capabilityRequest, reviewRequest,
        jobRequest,
        graphRequest,
        aiUsageRequest,
        poolRequest,
        corpusRequest,
        templateRequest,
        crossCheckRequest,
      ])

      if (loadRequestRef.current !== requestId) return
      const failures: string[] = []
      if (programResult.data) setPrograms(programResult.data)
      else if (needPrograms) failures.push('评测程序加载失败')
      if (capabilityResult.data) setProgramCapabilities(capabilityResult.data)
      else if (needPrograms) failures.push('评测程序权限加载失败')
      if (reviewResult.data) setReviews(reviewResult.data)
      if (jobResult.data) setJobs(jobResult.data)
      else if (needJobs) failures.push('生成任务加载失败')
      if (graphResult.data) setGraph(graphResult.data)
      else if (graphResult.error) failures.push('数据与分组加载失败')
      if (aiUsageResult.data) {
        setAiUsage(aiUsageResult.data)
        setStatementId(current => current || aiUsageResult.data!.markdownStatements[0]?.id || '')
      } else if (needAi) failures.push('AI 使用信息加载失败')
      if (poolResult.data) setCandidatePool(poolResult.data)
      else if (tab === 'pool') failures.push('候选测试数据加载失败')
      if (corpusResult.data) setCorpus(corpusResult.data)
      else if (tab === 'corpus' || managementSection === 'contributions' && corpusOpen) failures.push('历史错误行为加载失败')
      if (templateResult.data) setCatalog(templateResult.data)
      else if (templateResult.error) failures.push('评测程序模板加载失败')
      if (crossCheckResult.data) {
        setCrossChecks(crossCheckResult.data)
        setCrossCheckSelection(crossCheckResult.data.checks.map(item => String(item.versionId)))
      } else if (crossCheckResult.error) failures.push(crossCheckResult.error)

      if (failures.length) setLoadError(failures.join('；'))
    } catch (error) {
      console.error(error)
      if (loadRequestRef.current === requestId) setLoadError('当前内容加载失败，请重试')
    }
  }, [judgeMode, problemId, workspaceActive, tab, contributorMode, showJobs, showPrograms, corpusOpen, managementSection])
  useEffect(() => { void load(); return invalidateLoadRequest }, [load, invalidateLoadRequest])

  const versions = (programKind: string) => programs.filter(item => item.kind === programKind).flatMap(item => item.versions.filter(version => item.currentVersionId === version.id && version.lifecycleStatus === 'active').map(version => ({ ...version, programName: item.name })))
  const generationVersions = { standard: versions('standard'), validator: versions('validator'), generator: versions('generator'), classifier: versions('classifier') }
  const { generator: currentGenerator } = generationVersions
  const soleStandard = generationVersions.standard.length === 1 ? generationVersions.standard[0].id : ''
  const soleValidator = generationVersions.validator.length === 1 ? generationVersions.validator[0].id : ''
  const soleGenerator = generationVersions.generator.length === 1 ? generationVersions.generator[0].id : ''
  const standardAvailable = generationVersions.standard.some(version => version.id === standardId)
  const validatorAvailable = generationVersions.validator.some(version => version.id === validatorId)
  const generatorAvailable = generationVersions.generator.some(version => version.id === generatorId)
  useEffect(() => {
    if (!generationWorkspace || !programCapabilities?.canReadPrograms) return
    const nextStandard = standardAvailable ? standardId : soleStandard
    const nextValidator = validatorAvailable ? validatorId : soleValidator
    const nextGenerator = generatorAvailable ? generatorId : soleGenerator
    if (nextStandard === standardId && nextValidator === validatorId && nextGenerator === generatorId) return
    if (generationBaseline.current === generationFingerprint) {
      generationBaseline.current = JSON.stringify({ sourceMode, standardId: nextStandard, validatorId: nextValidator, generatorId: nextGenerator, generationRows })
    }
    setStandardId(nextStandard)
    setValidatorId(nextValidator)
    setGeneratorId(nextGenerator)
  }, [generationWorkspace, soleStandard, soleValidator, soleGenerator, standardAvailable, validatorAvailable, generatorAvailable,
    standardId, validatorId, generatorId, generationFingerprint, sourceMode, generationRows, programCapabilities?.canReadPrograms])
  const reviewForVersion = (versionId: string) => reviews.find(item => String(item.versionId) === String(versionId))
  const reviewStatusLabel = (status: string) => ({ pending: '审核中', approved: '审核通过', rejected: '已退回', withdrawn: '已撤回' }[status] || '待审核')
  const selectedGenerator = currentGenerator.find(version => version.id === generatorId)
  const technicalRows = JSON.stringify(generationWorkspace ? [
    ...([['standard', standardId], ['validator', validatorId], ['generator', generatorId], ['classifier', generationVersions.classifier.length === 1 ? generationVersions.classifier[0].id : undefined]] as const).flatMap(([kind, id]) => {
      if (kind === 'generator' && sourceMode === 'input' || kind === 'classifier' && judgeMode !== 'oi') return []
      const version = generationVersions[kind].find(item => item.id === id)
      return [{ label: judgeProgramKindLabel(kind), value: version ? '版本 ' + version.versionNumber + ' · ' + judgeProgramLanguageLabel(version.language) : '未配置已启用版本' }]
    }),
    ...(sourceMode === 'generator' && selectedGenerator ? [{
      label: '生成器参数与种子',
      value: selectedGenerator.protocol === 'oj.generator/v1'
        ? '从标准输入读取生成条件，种子由系统生成。已设参数 '
          + generationRows.reduce((count, row) => count + Object.keys(row.params).length, 0) + ' 项。'
        : '从命令行读取参数。' + generationRows.slice(0, 10).map((row, index) =>
            ' 测试点 ' + (index + 1) + (row.seed ? (/^[0-9]{1,20}$/.test(row.seed) ? ' 种子 ' + row.seed : ' 已指定种子') : ' 使用默认种子')
            + '，参数项数 ' + row.args.trim().split(/\s+/).filter(Boolean).length + '。'
          ).join(''),
    }] : []),
    ...(selectedJob ? [{
      label: '生成任务结果',
      value: displayLabel(JOB_STATUS_LABELS, selectedJob.status) + ' · ' + selectedJob.cases.length + ' 组数据 · '
        + selectedJob.cases.filter(item => item.status === 'failed' || item.status === 'rejected').length + ' 组未通过',
    }] : []),
    ...(selectedJob?.retry ? ([['标准答案程序', selectedJob.retry.standardVersionId], ['输入检查程序', selectedJob.retry.validatorVersionId], ['数据生成程序', selectedJob.retry.generatorVersionId]] as const)
      .flatMap(([label, id]) => id && /^[0-9]+$/.test(id) ? [{ label: '任务固定的' + label, value: '版本编号 ' + id }] : []) : []),
    ...(selectedJob?.cases.some(item => item.failureStage) ? [{
      label: '失败阶段',
      value: Array.from(new Set(selectedJob.cases.flatMap(item => item.failureStage ? [item.failureStage] : [])))
        .map(stage => displayLabel(GENERATION_FAILURE_LABELS, stage, '其他检查失败')).join('、'),
    }] : []),
  ] : [])
  useEffect(() => {
    if (active && managementSection === 'testdata' && dataView !== 'versions') onTechnicalRows?.(JSON.parse(technicalRows) as ProblemTechnicalRow[])
  }, [active, managementSection, dataView, technicalRows, onTechnicalRows])

  const officialGroups = useMemo(() => graph?.subtasks.flatMap(subtask => subtask.groups.filter(group => group.kind === 'official').map(group => ({ value: `${subtask.id}:${group.key}`, label: `子任务 ${subtask.id} · ${group.name}` }))) || [], [graph])

  const downloadGeneratorProgram = async () => {
    if (templateBusy) return
    const summaries = catalog?.templates.filter(item => item.kind === 'generator') || []
    const selected = ['cpp17', 'cpp14', 'python3'].map(language => summaries.find(item => item.language === language && item.recommended) || summaries.find(item => item.language === language)).filter(Boolean)
    if (!selected.length) return toast.error('暂无数据生成程序模板，请先打开“评测程序”查看可用模板')
    setTemplateBusy(true)
    try {
      const templates = (await Promise.all(selected.map(item => getJudgeProgramTemplate(item!.id)))).filter(Boolean)
      if (!templates.length) throw new Error('empty template')
      downloadProgramTemplatesBundle(templates)
      toast.success('已下载 C++ / Python 数据生成程序模板及参数说明；修改后请在“评测程序”中创建并启用生成程序')
    } catch { toast.error('数据生成程序模板下载失败，请先打开“评测程序”重新读取模板') }
    finally { setTemplateBusy(false) }
  }

  const transitionVersion = async (program: Program, version: Version) => {
    if (programActionLock.current || programAction) return
    const mode = version.lifecycleStatus === 'draft' ? 'compile' : 'preflight'
    const original = { programId: program.id, versionId: version.id, mode, requestId: createClientUUID() } as const
    programActionLock.current = true; setProgramActionMessage('')
    try {
      const result = mode === 'compile'
        ? await compileJudgeProgramVersion(problemId, program.id, version.id, original.requestId)
        : await preflightJudgeProgramVersion(problemId, program.id, version.id, { requestId: original.requestId })
      if (!result.ok) {
        const rejected = result.error.kind === 'http' && result.error.status >= 400 && result.error.status < 500
        if (!rejected) setProgramAction(original)
        setProgramActionMessage(rejected ? result.error.userMessage || '检查任务未创建' : '检查请求结果待确认，请读取原检查；不会重新排队')
        return
      }
      setProgramAction({ ...original, requestId: String(result.data.id) }); setProgramActionMessage('检查任务已进入队列，尚未证明程序可用')
    } catch { setProgramAction(original); setProgramActionMessage('检查请求结果待确认，请读取原检查；不会重新排队') }
    finally { programActionLock.current = false }
  }
  const submitReview = async (program: Program, version: Version) => {
    if (programActionLock.current || programAction) return
    programActionLock.current = true; setProgramActionMessage('')
    try {
      const result = await submitJudgeProgramReview(problemId, program.id, version.id)
      if (!result.ok) { setProgramActionMessage(result.error.userMessage || '提交审核失败'); return }
      setProgramActionMessage('程序版本已提交审核，等待题目管理者处理')
      await load()
    } catch { setProgramActionMessage('提交审核结果待确认，请重新读取审核状态') }
    finally { programActionLock.current = false }
  }
  const decideReview = async (review: ProblemJudgeProgramReview, decision: 'approve' | 'reject') => {
    if (programActionLock.current || programAction) return
    const note = window.prompt(decision === 'approve' ? '填写审核意见（至少 2 个字）' : '填写退回原因（至少 2 个字）', decision === 'approve' ? '审核通过' : '')?.trim() || ''
    if (note.length < 2) return
    programActionLock.current = true; setProgramActionMessage('')
    try {
      const result = await decideJudgeProgramReview(problemId, review.id, decision, note)
      if (!result.ok) { setProgramActionMessage(result.error.userMessage || '审核操作失败'); return }
      setProgramActionMessage(decision === 'approve' ? '程序审核已通过' : '程序审核已退回')
      await load()
    } catch { setProgramActionMessage('审核结果待确认，请重新读取审核状态') }
    finally { programActionLock.current = false }
  }
  const cloneCandidate = async (program: Program, version: Version) => {
    if (programActionLock.current || programAction) return
    programActionLock.current = true
    setProgramActionMessage('')
    try {
      const result = await cloneJudgeProgramVersionAsCandidate(problemId, program.id, version.id)
      if (!result.ok) {
        setProgramActionMessage(result.error.userMessage || '创建个人候选失败')
        return
      }
      setProgramActionMessage('已从共享版本创建个人候选；原程序未被修改')
      await load()
    } catch {
      setProgramActionMessage('个人候选创建结果待确认，请重新读取程序列表')
    } finally {
      programActionLock.current = false
    }
  }
  const activate = async (program: Program, version: Version) => {
    if (programActionLock.current || programAction) return
    const original = { programId: program.id, versionId: version.id, mode: 'activation', requestId: '' } as const
    programActionLock.current = true
    try {
      const result = await updateJudgeProgram(problemId, program.id, { currentVersionId: version.id, ...(program.kind === 'standard' && crossChecks ? { expectedRevision: crossChecks.revision } : {}) })
      if (!result.ok) {
        const rejected = result.error.kind === 'http' && result.error.status >= 400 && result.error.status < 500
        if (!rejected) setProgramAction(original)
        setProgramActionMessage(rejected ? result.error.userMessage || '程序未启用' : '启用结果待确认，请读取当前启用版本；不会再次写入')
        return
      }
      setProgramActionMessage('所选程序版本已启用')
      await load().catch(() => { setProgramActionMessage('所选程序版本已启用，列表读取失败，请重新读取') })
    } catch { setProgramAction(original); setProgramActionMessage('启用结果待确认，请读取当前启用版本；不会再次写入') }
    finally { programActionLock.current = false }
  }
  const saveCrossChecks = async () => {
    if (!crossChecks || crossCheckSaving || crossCheckSelection.length > 2) return
    setCrossCheckSaving(true)
    try {
      const result = await setStandardCrossChecks(problemId, { versionIds: crossCheckSelection.map(Number), expectedRevision: crossChecks.revision })
      if (!result.ok) { toast.error(result.error.userMessage || '交叉校验配置保存失败'); return }
      setCrossChecks(result.data)
      setCrossCheckSelection(result.data.checks.map(item => String(item.versionId)))
      toast.success('交叉校验 Standard 已更新')
    } catch { toast.error('交叉校验配置保存结果待确认，请重新读取') }
    finally { setCrossCheckSaving(false) }
  }
  useEffect(() => {
    if (!active || tab !== 'programs' || !programAction) return
    let live = true, polls = 0, failures = 0, timer: ReturnType<typeof setTimeout> | undefined
    const refresh = async () => {
      try {
        if (programAction.mode === 'activation') {
          const current = await listJudgePrograms(problemId)
          if (!live) return
          setPrograms(current.map(toProgramView))
          if (current.find(item => String(item.id) === programAction.programId)?.currentVersionId === programAction.versionId) {
            setProgramAction(null); setProgramActionMessage('当前已启用所选程序版本')
          } else setProgramActionMessage('尚未确认所选版本已启用，请稍后读取；不会重复写入')
          return
        }
        const original = (await getJudgeProgramVerification(problemId, programAction.programId, programAction.versionId, /^[0-9]+$/.test(programAction.requestId) ? programAction.requestId : undefined)).find(item => String(item.id) === programAction.requestId)
        if (!live) return
        failures = 0
        if (original && !['queued', 'running'].includes(original.status)) {
          setProgramAction(null)
          setProgramActionMessage(original.status === 'completed' ? '本次程序检查通过；启用需单独确认' : '本次程序检查未通过，请检查程序后再操作')
          await load()
          return
        }
        setProgramActionMessage(original ? '原检查任务仍在处理中' : '原检查任务尚未找到，继续保留待确认状态')
        if (++polls < 120) timer = setTimeout(refresh, 2500)
        else setProgramActionMessage('自动读取已暂停，请手动读取原检查；不会重新排队')
      } catch (error) {
        if (!live) return
        const permanent = error instanceof ApiError && [401, 403, 404].includes(error.status)
        setProgramActionMessage('原程序操作暂时无法读取，未重复写入')
        if (!permanent && ++failures < 3) timer = setTimeout(refresh, 2500 * failures)
      }
    }
    void refresh()
    return () => { live = false; if (timer) clearTimeout(timer) }
  }, [active, tab, problemId, programAction, programActionReload, load])
  async function performAi<T>(
    original: { requestId: string; dsl: boolean; saving: boolean },
    action: () => Promise<{ ok: true; data: T } | { ok: false; error: ApiError }>,
    completed: (data: T) => void,
  ) {
    if (aiLock.current || pendingAi) return
    aiLock.current = true; setSaving(true); setAiMessage('')
    try {
      const result = await action()
      if (!result.ok) {
        const rejected = result.error.kind === 'http' && result.error.status >= 400 && result.error.status < 500
        if (!rejected) setPendingAi(original)
        setAiMessage(rejected ? result.error.userMessage || '操作未完成，输入仍保留' : 'AI 操作结果待确认，请读取原记录；不会重复生成或扣除额度')
        return
      }
      completed(result.data)
      await load().catch(() => { setAiMessage('操作已确认，程序列表读取失败；没有重新生成或保存') })
    } catch { setPendingAi(original); setAiMessage('AI 操作结果待确认，请读取原记录；不会重复生成或扣除额度') }
    finally { aiLock.current = false; setSaving(false) }
  }

  const showAiResult = (result: AiValidatorRequest, dsl: boolean) => {
    setAiRequest({ ...result, dsl })
    if (!['completed', 'failed'].includes(result.status)) {
      setPendingAi({ requestId: result.id, dsl, saving: false })
      setAiMessage('原生成请求仍在处理中，请读取原记录；不会重复生成')
    } else setAiMessage(result.status === 'completed' ? 'AI 生成已完成；尚未启用，也未修改测试数据' : '原生成请求未完成，请核对记录；没有再次生成')
  }

  const generateValidator = async (parentRequestId?: string) => {
    const requestId = createClientUUID()
    await performAi({ requestId, dsl: false, saving: false },
      () => parentRequestId ? repairAiValidator(problemId, parentRequestId, requestId) : generateAiValidator(problemId, { statementId, requestId }),
      result => showAiResult(result, false))
  }
  const saveAi = async () => {
    if (!aiRequest) return
    await performAi({ requestId: aiRequest.id, dsl: false, saving: true },
      () => saveAiValidator(problemId, aiRequest.id, { name: 'AI 输入检查程序' }),
      result => { setAiRequest(current => current && { ...current, programVersionId: String(result.id) }); setAiMessage('AI 输入检查程序已保存为新版本，尚未启用') })
  }
  const generateValidatorDsl = async () => {
    const requestId = createClientUUID()
    await performAi({ requestId, dsl: true, saving: false },
      () => generateAiValidatorSpec(problemId, { statementId, requestId }),
      result => showAiResult(result, true))
  }
  const saveAiDsl = async () => {
    if (!aiRequest) return
    await performAi({ requestId: aiRequest.id, dsl: true, saving: true },
      () => saveAiValidatorSpec(problemId, aiRequest.id),
      result => { setAiRequest(current => current && { ...current, programVersionId: String(result.id) }); setAiMessage('输入检查规则已保存，尚未启用；可继续审阅规则与验证样例') })
  }
  const readAiResult = async () => {
    const original = pendingAi
    if (!original || aiLock.current) return
    aiLock.current = true; setSaving(true)
    try {
      const result = await getAiValidatorRequest(problemId, original.requestId)
      setAiRequest({ ...result, dsl: original.dsl })
      if (original.saving ? !result.programVersionId : !['completed', 'failed'].includes(result.status)) {
        setAiMessage('原操作尚未完成，请稍后继续读取；不会重复生成或保存')
        return
      }
      setPendingAi(null); setAiMessage(original.saving ? '原保存已确认，尚未启用程序' : result.status === 'completed' ? '原生成已完成；尚未保存或启用程序' : '原生成已失败；没有再次生成或重复扣除额度')
      await load()
    } catch { setAiMessage('原 AI 记录暂时无法读取，结果仍待确认；不会重复操作') }
    finally { aiLock.current = false; setSaving(false) }
  }

  const updateSelectorMode = async (selectorMode: 'observe' | 'auto') => {
    if (!candidatePool || selectorLock.current || selectorUnknown) return
    const original = candidatePool.policy
    selectorLock.current = true; setSelectorBusy(true); setSelectorMessage(''); setSelectorObserved(false)
    try {
      const result = await updateCandidatePolicy(problemId, { expectedRevision: original.revision, selectorMode, maxHotCandidates: original.maxHotCandidates, topK: original.topK })
      if (!result.ok) {
        const rejected = result.error.kind === 'http' && result.error.status >= 400 && result.error.status < 500
        setSelectorUnknown(!rejected)
        setSelectorMessage(rejected ? result.error.userMessage || '策略更新未生效，请重新读取当前策略' : '策略更新结果尚未确认，请读取当前策略，不要重复写入')
        return
      }
      setSelectorMessage(selectorMode === 'auto' ? '已设置为达到现有条件后自动采用；不代表正式数据已更新' : '已设置为仅评估，不自动采用')
      await load().catch(() => { setSelectorMessage('策略已更新，但列表读取失败，请重新读取') })
    } catch {
      setSelectorUnknown(true); setSelectorMessage('策略更新结果尚未确认，请读取当前策略，不要重复写入')
    } finally { selectorLock.current = false; setSelectorBusy(false) }
  }
  const readSelectorPolicy = async () => {
    if (selectorLock.current) return
    selectorLock.current = true; setSelectorBusy(true)
    try {
      const current = await getCandidatePool(problemId)
      setCandidatePool(current); setSelectorObserved(true)
      setSelectorMessage(current.policy.selectorMode === 'auto' ? '当前策略为达到现有条件后自动采用；此读取不证明之前请求的执行结果' : '当前策略为仅评估，不自动采用；此读取不证明之前请求的执行结果')
    } catch { setSelectorMessage('当前策略读取失败，请稍后再读取；尚未再次写入') }
    finally { selectorLock.current = false; setSelectorBusy(false) }
  }
  const rebuildCorpus = async () => {
    setSaving(true)
    try {
      const result = await rebuildWrongCorpus(problemId)
      if (!result.ok) return toast.error(result.error.userMessage || '历史错误行为重建失败')
      toast.success(`历史错误行为已重建（${result.data.clusters} 个行为簇）`); await load()
    } finally { setSaving(false) }
  }
  const previewSelector = async () => {
    setSaving(true)
    try {
      const result = await previewCandidateSelector(problemId)
      if (!result.ok) return toast.error(result.error.userMessage || '自动质量检查预览失败')
      setSelectorPreview(result.data)
    } finally { setSaving(false) }
  }
  const emergencyPublish = async () => {
    if (!emergencyCandidate || emergencyLock.current || pendingEmergency || saving) return
    const original = { candidateId: emergencyCandidate }
    emergencyLock.current = true; setSaving(true); setEmergencyMessage('')
    try {
      const result = await emergencyPublishCandidate(problemId, { candidateId: emergencyCandidate, reason: emergencyReason })
      if (!result.ok) {
        if (result.error.kind === 'http' && result.error.status >= 400 && result.error.status < 500) setEmergencyMessage(result.error.userMessage || '紧急采用未生效，原因仍保留')
        else { setPendingEmergency(original); setEmergencyMessage('采用结果待确认，请读取候选数据和原更新；不会重复采用') }
        return
      }
      if (result.data.promoted) {
        setEmergencyMessage('候选数据已采用；贡献认定与奖励仍需分别查看')
        setEmergencyCandidate(null); setEmergencyReason(''); setSelectorPreview(null)
      } else if (result.data.writerId) {
        setPendingEmergency({ ...original, writerId: result.data.writerId })
        setEmergencyMessage('数据更新已排队，尚未生效；请读取原更新')
      } else setEmergencyMessage('本次候选数据尚未采用，请核对候选状态；原因与输入仍保留')
      await load()
    } catch { setPendingEmergency(original); setEmergencyMessage('采用结果待确认，原因仍保留；请读取原更新，不要重复采用') }
    finally { emergencyLock.current = false; setSaving(false) }
  }
  const readEmergencyResult = async () => {
    const original = pendingEmergency
    if (!original || emergencyLock.current) return
    emergencyLock.current = true; setSaving(true)
    try {
      const current = await getCandidatePool(problemId)
      setCandidatePool(current)
      const writer = original.writerId ? await getProblemTestSetWriter(problemId, original.writerId) : null
      if (writer?.status === 'SUCCEEDED' || current.candidates.some(item => item.id === original.candidateId && item.status === 'PROMOTED')) {
        setPendingEmergency(null); setEmergencyCandidate(null); setEmergencyMessage('已读取到采用事实；正式使用范围、贡献认定与奖励仍需分别查看')
      } else if (writer && ['FAILED', 'CANCELLED'].includes(writer.status)) {
        setPendingEmergency(null); setEmergencyMessage('原更新未生效，原因仍保留，请核对后处理')
      } else setEmergencyMessage('原采用仍待确认；不会重复执行，请稍后再读取')
    } catch { setEmergencyMessage('原采用记录读取失败，原因继续保留；不会重复执行') }
    finally { emergencyLock.current = false; setSaving(false) }
  }

  const showJob = (id: string) => {
    setSelectedJobId(id)
    setSelectedJob(null)
    setSelectedCases(new Set())
    setAssignments({})
    setJobError('')
    if (!generationWorkspace) setTab('candidates')
    setPollRevision(value => value + 1)
  }
  const createJob = async () => {
    if (generationLock.current || unknownJobId || saving || loadError || !standardAvailable || !validatorAvailable || (sourceMode === 'generator' && !generatorAvailable)) return
    const cases = generationCases(generationRows, sourceMode, selectedGenerator?.protocol, selectedGenerator?.protocolConfig)
    if (!cases.length || cases.some(item => !item.name || ('inputData' in item && !item.inputData?.trim()))) return toast.error('请填写每个测试点的名称和输入数据')
    const submittedFingerprint = generationFingerprint
    const requestId = createClientUUID()
    unknownJobKind.current = 'generation'
    generationLock.current = true
    setSaving(true)
    setGenerationMessage('')
    try {
      const result = await createDataGenerationJob(problemId, { requestId, sourceMode, generatorVersionId: sourceMode === 'generator' ? generatorId : undefined, standardVersionId: standardId, validatorVersionId: validatorId, cases })
      if (!result.ok) { if (!(result.error.kind === 'http' && result.error.status >= 400 && result.error.status < 500)) setUnknownJobId(requestId); setGenerationMessage(result.error.userMessage || '创建结果未确认，参数已保留'); return }
      generationBaseline.current = submittedFingerprint
      setGenerationMessage('生成任务已创建，尚未采用为评测数据')
      showJob(result.data.id)
      setJobs(current => [result.data, ...current.filter(item => item.id !== result.data.id)])
    } catch { setUnknownJobId(requestId); setGenerationMessage('创建结果待确认，参数已保留，请核对生成任务，不要重复提交') }
    finally { generationLock.current = false; setSaving(false) }
  }
  const importInputs = async (files: File[]) => {
    if (!files.length) return
    if (files.length > 50 || files.some(file => file.size > 1024 * 1024 || !file.name.toLowerCase().endsWith('.in'))) return toast.error('请选择最多 50 个输入文件，每个文件不超过 1 MiB')
    const originalInput = generationInputRef.current
    try {
      const next = await Promise.all(files.map(async (file, index) => ({ ...newGenerationInput(index + 1), name: file.name.slice(0, -3).slice(0, 80), inputData: await file.text() })))
      if (generationInputRef.current !== originalInput) return toast.error('读取文件期间输入已修改，原输入已保留；请重新选择文件')
      setGenerationRows(next)
      setSourceMode('input')
    } catch { toast.error('部分输入文件读取失败，原参数未改变') }
  }
  const retryFailed = async () => {
    if (!selectedJob?.retry || saving || generationLock.current || unknownJobId) return
    const requestId = createClientUUID()
    unknownJobKind.current = 'generation'
    generationLock.current = true; setSaving(true)
    try {
      const result = await createDataGenerationJob(problemId, { ...selectedJob.retry, requestId })
      if (!result.ok) {
        if (result.error.kind !== 'http' || result.error.status >= 500) setUnknownJobId(requestId)
        setJobError(result.error.userMessage || '重试结果未确认，请读取原任务'); return
      }
      showJob(result.data.id)
      setJobs(current => [result.data, ...current.filter(item => item.id !== result.data.id)])
    } catch { setUnknownJobId(requestId); setJobError('重试结果未确认，不会重复创建任务') }
    finally { generationLock.current = false; setSaving(false) }
  }

  const recoverOriginalJob = async () => {
    if (!unknownJobId || saving || generationLock.current || adoptionLock.current) return
    const id = unknownJobId, kind = unknownJobKind.current
    generationLock.current = true; setSaving(true)
    try {
      const original = await getDataGenerationJob(problemId, id)
      showJob(original.id); setSelectedJob(original)
      if (kind === 'adoption' && (!original.adoption || !['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(original.adoption.status))) {
        setGenerationMessage(original.adoption ? '原更新仍在排队，尚未生效；不会重复采用' : '已找到原任务，但采用结果仍待确认；不会重复采用')
      } else {
        setUnknownJobId('')
        setGenerationMessage(kind === 'generation' ? '已找回原生成任务，参数仍保留' : original.adoption?.status === 'SUCCEEDED' ? '所选数据已进入训练增强数据，正式数据未自动更新' : '原数据更新未生效，选择仍保留')
      }
    } catch { setGenerationMessage('原任务尚未读取成功，不会重新创建、重复采用或重复扣除额度') }
    finally { generationLock.current = false; setSaving(false) }
  }

  const uploadTestdata = async () => {
    if (!importFiles.length) return
    setSaving(true)
    try {
      const result = await importProblemTestdata(problemId, importFiles, 'official')
      if (!result.ok) { toast.error(result.error.userMessage || '数据导入未完成，原正式数据未改变'); return }
      toast.success(result.data.outcome === 'pending' ? '数据已上传，正在检查并启用' : result.data.message)
      setImportFiles([])
    } finally { setSaving(false) }
  }
  const openJob = (job: DataGenerationJob) => showJob(job.id)
  useEffect(() => {
    if (!showJobs || !selectedJobId) return
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let failures = 0, polls = 0
    const refresh = async () => {
      try {
        const next = await getDataGenerationJob(problemId, selectedJobId)
        if (!live) return
        setSelectedJob(next)
        setJobs(current => current.map(item => item.id === next.id ? next : item))
        setJobError('')
        failures = 0
        if (['queued', 'running', 'finalizing', 'promotion_pending'].includes(next.status)) {
          if (++polls < 120) timer = setTimeout(refresh, 2500)
          else setJobError('任务仍在处理中，自动刷新已暂停；可继续读取原任务')
        }
      } catch (error) {
        if (!live) return
        const permanent = error instanceof ApiError && [401, 403, 404].includes(error.status)
        failures++
        setJobError(permanent ? '此任务无法访问，已停止读取' : failures >= 3 ? '任务状态读取暂时失败，自动刷新已暂停' : '任务状态读取失败，正在重试')
        if (!permanent && failures < 3) timer = setTimeout(refresh, 2500 * failures)
      }
    }
    void refresh()
    return () => { live = false; if (timer) clearTimeout(timer) }
  }, [problemId, selectedJobId, showJobs, pollRevision])

  const ongoingJobIds = jobs.filter(item => ['queued', 'running', 'finalizing', 'promotion_pending'].includes(item.status)).map(item => item.id).sort().join(',')
  useEffect(() => {
    if (!showJobs || !ongoingJobIds) return
    let live = true, polls = 0, failures = 0, timer: ReturnType<typeof setTimeout> | undefined
    const refresh = async () => {
      try {
        const current = await listDataGenerationJobs(problemId)
        if (!live) return
        setJobs(current); failures = 0
        if (current.some(item => ['queued', 'running', 'finalizing', 'promotion_pending'].includes(item.status)) && ++polls < 120) timer = setTimeout(refresh, 5000)
      } catch (error) {
        if (!live) return
        setLoadError('生成任务列表读取失败，已保留现有任务；可重新读取')
        if (!(error instanceof ApiError && [401, 403, 404].includes(error.status)) && ++failures < 3) timer = setTimeout(refresh, failures * 5000)
      }
    }
    timer = setTimeout(refresh, 5000)
    return () => { live = false; if (timer) clearTimeout(timer) }
  }, [showJobs, problemId, ongoingJobIds])

  const prepareAdoption = () => {
    if (!selectedJob || unknownJobId || saving || adoptionLock.current) return
    const valid = selectedJob.cases?.filter(item => item.status === 'validated' && selectedCases.has(item.id)) || []
    if (!valid.length) return toast.error('请选择检查通过的测试点')
    if (selectedJob.expectedEvolvingFencingToken == null) return toast.error('评测数据已经变化，请重新创建生成任务。')
    const body: PromoteRequest = { expectedEvolvingFencingToken: selectedJob.expectedEvolvingFencingToken, caseIds: valid.map(item => item.id) }
    if (judgeMode === 'oi') body.assignments = valid.map(item => { const [subtaskId, groupKey] = (assignments[item.id] || '').split(':'); return { caseId: item.id, subtaskId: Number(subtaskId), groupKey } })
    setAdoptionConfirm({ jobId: selectedJob.id, body })
  }

  const promote = async () => {
    if (!adoptionConfirm || adoptionLock.current || unknownJobId) return
    unknownJobKind.current = 'adoption'
    const attempt = adoptionConfirm
    adoptionLock.current = true; setSaving(true)
    try {
      const result = await promoteDataGenerationJob(problemId, attempt.jobId, attempt.body)
      if (!result.ok) {
        if (result.error.kind !== 'http' || result.error.status >= 500) { setUnknownJobId(attempt.jobId); setGenerationMessage('采用结果待确认，请查询原生成任务，不要重复采用') }
        else setGenerationMessage(result.error.userMessage || '数据未采用，选择仍保留')
        return
      }
      setGenerationMessage(result.data.status === 'SUCCEEDED' ? '所选数据已进入训练增强数据；正式数据仍需独立检查与更新' : ['FAILED', 'CANCELLED'].includes(result.data.status) ? '更新未生效，选择已保留' : '训练增强数据更新已排队，尚未生效')
      if (!['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(result.data.status)) setUnknownJobId(attempt.jobId)
      setPollRevision(value => value + 1)
    } catch { setUnknownJobId(attempt.jobId); setGenerationMessage('采用结果待确认，请查询原生成任务，不要重复采用') }
    finally { adoptionLock.current = false; setSaving(false); setAdoptionConfirm(null) }
  }

  return <div className={styles.panel} hidden={!workspaceActive}>
    {loadError && <div role="alert"><p>{loadError}</p><Button variant="ghost" onClick={() => void load()}>重新加载</Button></div>}
    {!managementSection && visibleTabs.length > 1 && <div className={styles.tabs}>{visibleTabs.map(([value, label]) => <Button key={value} variant="ghost" aria-selected={tab === value} onClick={() => setTab(value)}>{label}</Button>)}</div>}

    {managementSection === 'publish' && <div data-management-focus="checks"><ProblemLocalJudgeReadinessPanel problemId={problemId} active={active} platformProblem={libraryScope === undefined ? undefined : libraryScope === 'platform'} /></div>}
    {generationWorkspace && <label className={styles.generationMode}>生成方式
      <Select value={sourceMode} onChange={event => setSourceMode(event.target.value as 'generator' | 'input')}>
        <option value="input">已有输入补答案</option><option value="generator">用生成器生成输入</option>
      </Select>
    </label>}
    {generationWorkspace && <p className={styles.pipeline}>
      {sourceMode === 'generator' && '生成输入 → '}检查输入 → 生成答案{judgeMode === 'oi' && ' → 判定子任务'}
    </p>}
    {showPrograms && aiMessage && <p role="status">{aiMessage}{pendingAi && <Button variant="outline" disabled={saving} onClick={readAiResult}>读取原 AI 记录</Button>}</p>}
    {showPrograms && programActionMessage && <p role="status">{programActionMessage}{programAction && <Button variant="outline" onClick={() => setProgramActionReload(value => value + 1)}>读取原程序操作</Button>}</p>}
    <div data-management-focus="programs" hidden={!showPrograms}>
      {(programsVisited || showPrograms) && <>
      <section className={styles.card}>
        <h3>数据准备程序</h3>
        {programCapabilities?.canReadPrograms && (['standard', 'validator', 'generator', 'classifier'] as const)
          .filter(kind => kind !== 'classifier' || judgeMode === 'oi')
          .map(kind => {
            const label = judgeProgramKindLabel(kind)
            const programsOfKind = programs.filter(program => program.kind === kind)
            const enabled = generationVersions[kind]
            const selection = kind === 'standard' ? standardId : kind === 'validator' ? validatorId : generatorId
            const selectVersion = kind === 'standard' ? setStandardId : kind === 'validator' ? setValidatorId : setGeneratorId
            const editing = editingProgramKind === kind
            const opened = openProgramKinds.includes(kind)
            const current = enabled.length === 1 ? enabled[0] : undefined
            const target = current && programsOfKind.find(item => item.currentVersionId === current.id
              && (programCapabilities.canManageReview || item.createdBy === String(user?.userId)))
            const editSeed: JudgeProgramEditSeed | undefined = target && current
              ? { program: { id: Number(target.id), kind: target.kind, name: target.name }, language: current.language, protocol: current.protocol, source: current.source, protocolConfig: current.protocolConfig }
              : undefined
            const actionLabel = opened ? '继续编辑' : editSeed ? '编辑' : '新增'
            return <section className={styles.programGroup} key={kind} aria-label={label} data-management-focus={kind}>
              <div className={styles.programHeader}>
                <div><h4>{label}</h4>{enabled.length === 1
                  ? <span className={styles.muted}>{'第 ' + enabled[0].versionNumber + ' 版 · ' + judgeProgramLanguageLabel(enabled[0].language)}</span>
                  : <span className={styles.muted}>{enabled.length ? enabled.length + ' 个已启用版本' : programsOfKind.length ? '未启用' : '未配置'}</span>}</div>
                {generationWorkspace && kind !== 'classifier' && enabled.length > 1 && (kind !== 'generator' || sourceMode === 'generator') &&
                  <Select aria-label={'本次使用的' + label} value={selection} onChange={event => selectVersion(event.target.value)}>
                    <option value="">选择已启用版本</option>{enabled.map(version => <option key={version.id} value={version.id}>{version.programName + ' · 第 ' + version.versionNumber + ' 版'}</option>)}
                  </Select>}
                {programCapabilities.canCreatePrograms && !editing &&
                  <Button variant="outline" aria-label={actionLabel + label} onClick={() => {
                    if (!opened) setOpenProgramKinds(current => [...current, kind])
                    setEditingProgramKind(kind)
                  }}>{actionLabel === '新增' ? '添加' : actionLabel}</Button>}
              </div>
              {opened && <div hidden={!editing}><JudgeProgramEditor key={problemId} kind={kind} editSeed={editSeed} onClose={() => {
                setOpenProgramKinds(current => current.filter(openKind => openKind !== kind))
                setEditingProgramKind(current => current === kind ? null : current)
              }} problemId={problemId} subtasks={graph?.subtasks || []} onChanged={load} canSubmitReview={programCapabilities.canSubmitReview} /></div>}
              {programsOfKind.length > 0 && <details><summary>版本与审核</summary>{programsOfKind.map(program => <div className={styles.programBlock} key={program.id}>
                <div className={styles.program}><strong>{program.name}</strong><span>{program.currentVersionId ? '已启用' : '尚未启用'}</span></div>
                {(program.versionTotal || 0) > (program.versionPageSize || 20) && <div className={styles.actions}>
                  <span>历史版本 · 第 {program.versionPage || 1} 页</span>
                  {[-1, 1].map(delta => <Button key={delta} variant="ghost" disabled={(program.versionPage || 1) + delta < 1 || ((program.versionPage || 1) + delta - 1) * (program.versionPageSize || 20) >= (program.versionTotal || 0)} onClick={() => {
                    void listJudgePrograms(problemId, (program.versionPage || 1) + delta, program.id).then(rows => setPrograms(current => current.map(item => item.id === program.id && rows[0] ? toProgramView(rows[0]) : item))).catch(error => toast.error(publicErrorMessage(error, '版本历史加载失败')))
                  }}>{delta < 0 ? '上一页' : '下一页'}</Button>)}
                </div>}
                {program.versions.map(version => {
                  const review = reviewForVersion(version.id)
                  const own = String(version.createdBy) === String(user?.userId)
                  const canOperate = own || programCapabilities?.canManageReview
                  return <div className={styles.version} key={version.id}>
                    <div><span>版本 {version.versionNumber} · {judgeProgramLanguageLabel(version.language)} · {displayLabel(PROGRAM_STATUS_LABELS, version.lifecycleStatus)}</span>
                      {review && <small>审核：{reviewStatusLabel(review.status)}{review.status === 'rejected' && review.reviewNote ? ` · 原因：${review.reviewNote}` : ''}</small>}
                    </div>
                    <div className={styles.actions}>
                      {canOperate && programCapabilities?.canCreatePrograms && (version.lifecycleStatus === 'active' || review?.status === 'rejected' || review?.status === 'withdrawn') && <Button variant="outline" disabled={Boolean(programAction)} onClick={() => void cloneCandidate(program, version)}>复制为新候选</Button>}
                      {canOperate && ['draft', 'compiled'].includes(version.lifecycleStatus) && <Button variant="outline" disabled={Boolean(programAction)} onClick={() => transitionVersion(program, version)}>{version.lifecycleStatus === 'draft' ? '编译' : '运行规则检查'}</Button>}
                      {canOperate && version.lifecycleStatus === 'verified' && !review && programCapabilities?.canSubmitReview && <Button variant="outline" disabled={Boolean(programAction)} onClick={() => void submitReview(program, version)}>提交审核</Button>}
                      {version.lifecycleStatus === 'verified' && programCapabilities?.canActivate && review?.status === 'approved' && <Button variant="primary" disabled={Boolean(programAction)} onClick={() => void activate(program, version)}>启用</Button>}
                      {version.lifecycleStatus === 'verified' && review?.status === 'pending' && (programCapabilities?.canManageReview && String(review.requestedBy) !== String(user?.userId)
                        ? <><Button variant="outline" disabled={Boolean(programAction)} onClick={() => void decideReview(review, 'reject')}>退回</Button><Button variant="primary" disabled={Boolean(programAction)} onClick={() => void decideReview(review, 'approve')}>通过</Button></>
                        : <span>等待其他题目维护者审核</span>)}
                      {version.lifecycleStatus === 'verified' && review?.status === 'approved' && !programCapabilities?.canActivate && <span>审核通过，等待题目维护者启用</span>}
                      {review?.status === 'rejected' && own && <span>请复制为新候选，修改并重新验证后再提交</span>}
                    </div>
                  </div>
                })}
              </div>)}</details>}
            </section>
          })}
        {programCapabilities?.canReadPrograms === false && <p className={styles.muted}>当前账号无权查看评测程序</p>}
        {!contributorMode && crossChecks && <details className={styles.programOptions}>
          <summary>标准答案交叉校验</summary>
          <p className={styles.muted}>最多选择两份已检查的备用标准答案。</p>
          <div className={styles.actions}>{programs.filter(program => program.kind === 'standard').flatMap(program => program.versions.filter(version => version.id !== program.currentVersionId && version.compileStatus === 'passed' && ['active', 'verified'].includes(version.lifecycleStatus)).map(version => <label key={version.id}><Input type="checkbox" checked={crossCheckSelection.includes(version.id)} disabled={!programCapabilities?.canActivate || (crossCheckSelection.length >= 2 && !crossCheckSelection.includes(version.id))} onChange={event => setCrossCheckSelection(current => event.target.checked ? [...current, version.id] : current.filter(item => item !== version.id))} />{program.name} · 第 {version.versionNumber} 版</label>))}</div>
          {programCapabilities?.canActivate && <Button variant="outline" loading={crossCheckSaving} disabled={crossCheckSaving} onClick={() => void saveCrossChecks()}>保存交叉校验配置</Button>}
        </details>}
        {!contributorMode && <details className={styles.programOptions}>
          <summary>AI 生成输入检查</summary>
          <Select aria-label="Markdown 题面" value={statementId} onChange={event => setStatementId(event.target.value)}><option value="">选择 Markdown 题面</option>{aiUsage?.markdownStatements.map((item, index) => <option key={item.id} value={item.id}>{item.language || '未标注语言'} · 版本 {index + 1} · 最多预占 {item.maxReservedTokens} Token</option>)}</Select><div className={styles.actions}><Button variant="primary" disabled={saving || Boolean(pendingAi) || !statementId} onClick={generateValidatorDsl}>{saving ? '生成中…' : '生成输入检查规则'}</Button><Button variant="outline" disabled={saving || Boolean(pendingAi) || !statementId} onClick={() => generateValidator()}>生成 C++ 备用程序</Button></div>{aiRequest && <div className={styles.aiResult}><strong>Token：{aiRequest.promptTokens || 0} + {aiRequest.completionTokens || 0} = {aiRequest.totalTokens || 0}</strong><span>程序检查：{aiRequest.compileStatus === 'passed' ? '通过' : '失败'}</span>{(aiRequest.response?.assumptions?.length ?? 0) > 0 && <p>需确认：{aiRequest.response?.assumptions?.join('；')}</p>}{aiRequest.dsl
          ? <AiRuleSummary value={aiRequest.response?.spec} />
          : <details><summary>查看生成程序</summary><Textarea rows={12} readOnly value={aiRequest.response?.validatorSource || ''} /></details>}{aiRequest.compileMessage && <details><summary>诊断信息</summary><pre>{aiRequest.compileMessage}</pre></details>}<div className={styles.actions}>{aiRequest.compileStatus === 'passed' && !aiRequest.programVersionId && <Button variant="primary" disabled={saving || Boolean(pendingAi)} onClick={aiRequest.dsl ? saveAiDsl : saveAi}>{aiRequest.dsl ? '保存规则草稿' : '保存为输入检查程序'}</Button>}{!aiRequest.dsl && (aiRequest.repairDepth ?? 0) < 2 && <Button variant="outline" disabled={saving || Boolean(pendingAi)} onClick={() => generateValidator(aiRequest.id)}>让 AI 修复</Button>}</div></div>}</details>}
      </section>
      </>}
    </div>

    {tab === 'import' && <section className={styles.card}><div className={styles.sectionHeader}><div><h3>数据导入</h3><p className={styles.muted}>上传完整 `.in/.out`、`.in/.ans` 或 ZIP。系统不会覆盖已有文件，会按数字顺序为本批文件生成唯一编号；OI 数据导入后在“数据与分组”中注册并分配正式分组。</p></div><Button variant="outline" icon={<FileText size={16} />} onClick={() => downloadTestdataTemplate('official')}>下载数据模板</Button></div><div className={styles.templateGuide}><strong>文件怎么准备？</strong><span>同一测试点的输入和答案会自动使用同一个数字编号，例如 `1.in + 1.out`。原文件名只用于识别配对，上传后不会覆盖旧文件。</span></div><Input type="file" multiple accept=".in,.out,.ans,.zip" onChange={event => setImportFiles(Array.from(event.target.files || []))} /><Button variant="primary" disabled={saving || !importFiles.length} onClick={uploadTestdata}>{saving ? '上传中…' : `导入数据（${importFiles.length}）`}</Button></section>}
    {workspaceActive && tab === 'generate' && <section data-management-focus="generate" className={styles.card} aria-label="生成测试数据">
      <div className={styles.sectionHeader}><h3>生成测试数据</h3>
        {sourceMode === 'generator' && <Button variant="outline" loading={templateBusy} icon={<FileText size={16} />} onClick={() => void downloadGeneratorProgram()}>下载 C++ / Python 模板</Button>}
      </div>
      <div className={styles.formRow}>
      {!generationWorkspace && <>
        <label>生成方式<Select value={sourceMode} onChange={event => setSourceMode(event.target.value as 'generator' | 'input')}><option value="generator">使用生成程序</option><option value="input">已有输入补答案</option></Select></label>
        {([['standard', standardId, setStandardId], ['validator', validatorId, setValidatorId], ['generator', generatorId, setGeneratorId]] as const).filter(([kind]) => kind !== 'generator' || sourceMode === 'generator').map(([kind, selected, select]) =>
          <label key={kind}>{judgeProgramKindLabel(kind)}<Select value={selected} onChange={event => select(event.target.value)}>
            <option value="">选择已启用版本</option>{generationVersions[kind].map(version => <option key={version.id} value={version.id}>{version.programName + ' · 第 ' + version.versionNumber + ' 版'}</option>)}
          </Select></label>)}
      </>}
      {sourceMode === 'input' && <label>导入输入文件<Input type="file" multiple accept=".in" onChange={event => { void importInputs(Array.from(event.target.files || [])); event.target.value = '' }} /></label>}
    </div><DataGenerationInputs mode={sourceMode} protocol={selectedGenerator?.protocol} protocolConfig={selectedGenerator?.protocolConfig} rows={generationRows} onChange={setGenerationRows} />
    <Button variant="primary" disabled={saving || Boolean(unknownJobId) || Boolean(loadError) || !standardAvailable || !validatorAvailable || (sourceMode === 'generator' && !generatorAvailable) || !generationRows.length} onClick={createJob}>{saving ? '正在创建…' : '创建生成任务'}</Button></section>}
    {generationMessage && ['generate', 'candidates'].includes(tab) && <p role="status">{generationMessage}</p>}
    {unknownJobId && <Button variant="outline" disabled={saving} onClick={recoverOriginalJob}>读取原任务结果</Button>}
    {showJobs && <div className={styles.columns}><section className={styles.card}><h3>生成任务</h3>{jobs.map(job => <Button variant="ghost" className={styles.job} key={job.id} aria-pressed={selectedJobId === job.id} onClick={() => openJob(job)}><strong>生成任务 D-{job.id.replace(/[^a-zA-Z0-9]/g, '').slice(-12).toUpperCase()}</strong><span>{displayLabel(JOB_STATUS_LABELS, job.status)} · {new Date(job.createdAt).toLocaleString('zh-CN')}</span></Button>)}{!jobs.length && <p>暂无生成任务</p>}</section>
      {selectedJobId && <section className={styles.card} aria-label="生成任务详情"><h3>生成任务详情</h3>{jobError && <div role="alert">{jobError}<Button variant="outline" onClick={() => setPollRevision(value => value + 1)}>重新读取</Button></div>}{!selectedJob ? <p>正在读取任务…</p> : <>
        <p>{displayLabel(JOB_STATUS_LABELS, selectedJob.status)} · {selectedJob.cases.filter(item => ['validated', 'promoted'].includes(item.status)).length} 项检查通过 / {selectedJob.cases.length} 项</p>
        {selectedJob.adoption && <p role="status">数据使用：{selectedJob.adoption.status === 'SUCCEEDED' ? '所选数据已进入演进评测' : ['FAILED', 'CANCELLED'].includes(selectedJob.adoption.status) ? '更新未生效' : '更新排队，尚未生效'}。</p>}
        <TableRoot><TableHead><TableRow><TableHeaderCell>选择</TableHeaderCell><TableHeaderCell>名称</TableHeaderCell><TableHeaderCell>检查</TableHeaderCell>{judgeMode === 'oi' && <TableHeaderCell>评分分组</TableHeaderCell>}</TableRow></TableHead><TableBody>{selectedJob.cases.map(item => <TableRow key={item.id}><TableCell><Input type="checkbox" aria-label={`选择生成数据 ${item.name}`} checked={selectedCases.has(item.id)} disabled={item.status !== 'validated' || selectedJob.status !== 'completed'} onChange={event => setSelectedCases(current => { const next = new Set(current); event.target.checked ? next.add(item.id) : next.delete(item.id); return next })} /></TableCell><TableCell>{item.name}</TableCell><TableCell>{displayLabel(CASE_STATUS_LABELS, item.status)}{item.failureStage && <span> · {displayLabel(GENERATION_FAILURE_LABELS, item.failureStage, '需检查输入或程序')}</span>}</TableCell>{judgeMode === 'oi' && <TableCell><Select aria-label={`${item.name} 评分分组`} value={assignments[item.id] || ''} disabled={item.status !== 'validated'} onChange={event => setAssignments(current => ({ ...current, [item.id]: event.target.value }))}><option value="">选择分组</option>{officialGroups.map(group => <option key={group.value} value={group.value}>{group.label}</option>)}</Select></TableCell>}</TableRow>)}</TableBody></TableRoot>
        <div className={styles.preview}>{selectedJob.cases.filter(item => ['validated', 'promoted'].includes(item.status)).map(item => <details key={item.id}><summary>{item.name} 输入 / 答案</summary><pre>{item.inputPreview}</pre><pre>{item.outputPreview}</pre></details>)}</div>
        <div className={styles.actions}>{selectedJob.status === 'completed' && <Button variant="primary" disabled={saving || Boolean(unknownJobId) || !selectedCases.size || (judgeMode === 'oi' && selectedJob.cases.some(item => selectedCases.has(item.id) && !assignments[item.id]))} onClick={prepareAdoption}>采用所选数据</Button>}{selectedJob.retry && <Button variant="outline" loading={saving} disabled={Boolean(unknownJobId)} onClick={retryFailed}>仅重试失败项</Button>}</div>
      </>}</section>}
    </div>}
    {tab === 'pool' && <section data-management-focus="candidates" className={styles.card}>
      <h3>候选测试数据</h3>
      {candidatePool ? <>
        <p>当前共有 {candidatePool.activeCount} 条候选数据，占用 {(candidatePool.hotBytes / 1024 / 1024).toFixed(2)} MiB。</p>
        {candidatePool.subtasks.length > 0 && <TableRoot><TableHead><TableRow><TableHeaderCell>子任务</TableHeaderCell><TableHeaderCell>正式点</TableHeaderCell><TableHeaderCell>错误程序</TableHeaderCell><TableHeaderCell>行为簇</TableHeaderCell><TableHeaderCell>模式</TableHeaderCell></TableRow></TableHead><TableBody>{candidatePool.subtasks.map(item => <TableRow key={item.subtaskId}><TableCell>S{item.subtaskId}</TableCell><TableCell>{item.caseCount}/{item.caseLimit}</TableCell><TableCell>{item.wrongProgramCount}</TableCell><TableCell>{item.wrongClusterCount}</TableCell><TableCell>{displayLabel(CONTRIBUTION_MODE_LABELS, item.contributionMode)}{item.autoSelection ? ' · 可自动采用' : item.bootstrapAvailable ? ' · 可建立基础数据' : ' · 仅观察'}</TableCell></TableRow>)}</TableBody></TableRoot>}
        <details><summary>自动采用策略</summary>
        <p>启用后可将通过检查的候选纳入训练增强数据。</p>
        <div className={styles.actions}>
          <Button variant={candidatePool.policy.selectorMode === 'observe' ? 'primary' : 'outline'} disabled={selectorBusy || selectorUnknown} onClick={() => updateSelectorMode('observe')}>仅评估，不自动采用</Button>
          <Button variant={candidatePool.policy.selectorMode === 'auto' ? 'primary' : 'outline'} disabled={selectorBusy || selectorUnknown || (candidatePool.subtasks.length > 0 && !candidatePool.subtasks.some(item => item.autoSelection))} onClick={() => updateSelectorMode('auto')}>达到现有条件后自动采用</Button>
          <Button variant="outline" loading={saving} onClick={previewSelector}>预览自动质量检查</Button>
        </div>
        {selectorMessage && <p role="status">{selectorMessage}</p>}{emergencyMessage && <p role="status">{emergencyMessage}{pendingEmergency && <Button variant="outline" disabled={saving} onClick={readEmergencyResult}>读取原采用记录</Button>}</p>}
        {selectorUnknown && <Button variant="outline" loading={selectorBusy} onClick={readSelectorPolicy}>读取当前策略</Button>}
        {selectorUnknown && selectorObserved && <Button variant="outline" disabled={selectorBusy} onClick={() => { setSelectorUnknown(false); setSelectorObserved(false); setSelectorMessage('已采用刚读取的策略作为后续编辑基准；此前请求仍不作成功判断') }}>以当前策略继续编辑</Button>}
        </details>
        {selectorPreview && <div className={styles.protocolCard}><strong>{selectorPreview.publishable ? '存在可采用的候选数据' : '当前没有候选数据达到自动采用条件'}</strong><span>共检查 {selectorPreview.candidates.length} 条候选数据。</span>{selectorPreview.candidates.map((item, index) => <details key={item.id}><summary>候选数据 {index + 1} · {candidateStatusLabel(item.status)}</summary>{item.decisions?.map(decision => <p key={decision.subtaskId}>子任务 {decision.subtaskId}：{decision.selected ? '建议采用' : '暂不采用'} · 质量提升 {decision.qualityGain.toFixed(1)} / 要求 {decision.requiredGain.toFixed(1)}</p>)}</details>)}</div>}
        <TableRoot><TableHead><TableRow><TableHeaderCell>候选数据</TableHeaderCell><TableHeaderCell>来源</TableHeaderCell><TableHeaderCell>用途</TableHeaderCell><TableHeaderCell>状态</TableHeaderCell><TableHeaderCell>预计提升</TableHeaderCell><TableHeaderCell>操作</TableHeaderCell></TableRow></TableHead><TableBody>{candidatePool.candidates.map((item, index) => <TableRow key={item.id}><TableCell>候选数据 {index + 1}</TableCell><TableCell>{displayLabel(SOURCE_LABELS, item.source, '其他来源')}</TableCell><TableCell>{displayLabel(TARGET_LABELS, item.targetRole, '用途待确认')}</TableCell><TableCell>{candidateStatusLabel(item.status)}</TableCell><TableCell>{item.marginalValue}</TableCell><TableCell>{item.targetRole === 'hack_gate' && ['ELIGIBLE', 'ELIGIBLE_NOT_SELECTED', 'WAITING_REPLACEMENT'].includes(item.status) ? <Button variant="outline" disabled={saving || Boolean(pendingEmergency)} onClick={() => { setEmergencyCandidate(item.id); setEmergencyReason('') }}>紧急发布</Button> : '—'}</TableCell></TableRow>)}</TableBody></TableRoot>
        {candidatePool.retirements.length > 0 && <details><summary>历史成员替换审计（{candidatePool.retirements.length}）</summary><TableRoot><TableHead><TableRow><TableHeaderCell>子任务</TableHeaderCell><TableHeaderCell>变更</TableHeaderCell><TableHeaderCell>时间</TableHeaderCell></TableRow></TableHead><TableBody>{candidatePool.retirements.map(item => <TableRow key={item.id}><TableCell>子任务 {item.subtaskId}</TableCell><TableCell>{item.replacementTestcaseId ? '已替换一条测试数据' : '已移除一条测试数据'}</TableCell><TableCell>{new Date(item.createdAt).toLocaleString('zh-CN')}</TableCell></TableRow>)}</TableBody></TableRoot></details>}
      </> : <p className={styles.muted}>正在加载候选测试数据…</p>}
      <FormDialog isOpen={Boolean(emergencyCandidate)} onClose={() => { if (!saving && !pendingEmergency) { setEmergencyCandidate(null); setEmergencyReason('') } }} onSubmit={emergencyPublish} title="紧急采用候选数据" description="仅跳过自动质量门槛；仍会执行结构、数量、保护期和数据变化检查。" submitText="确认紧急采用" danger loading={saving} dirty={Boolean(emergencyReason)}><label>审计原因（10～1000 字）<Textarea rows={5} value={emergencyReason} onChange={event => setEmergencyReason(event.target.value)} /></label></FormDialog>
    </section>}
    {(tab === 'corpus' || managementSection === 'contributions') && <details className={styles.card} onToggle={event => setCorpusOpen(event.currentTarget.open)}><summary>历史错误行为</summary><p className={styles.muted}>系统只使用去标识化的错误行为帮助检查测试数据覆盖，不展示源码、用户或提交标识。</p>{corpus?.revision ? <p>{corpus.revision.clusterCount} 个代表行为 · 常规检查 {corpus.revision.evaluationCount} · 隐藏检查 {corpus.revision.holdoutCount}</p> : <p>尚未建立历史错误行为样本。</p>}<Button variant="primary" loading={saving} onClick={rebuildCorpus}>重新分析历史错误提交</Button></details>}
    <ConfirmDialog isOpen={Boolean(adoptionConfirm)} onClose={() => { if (!saving) setAdoptionConfirm(null) }} onConfirm={promote} loading={saving} title="采用所选测试数据？" message="只采用本次明确选中的测试点及分组安排。该操作不等于正式数据更新，也不改变历史评测结果。" confirmText="确认采用" />
    {qualityVisited && <details hidden={tab !== 'quality'} onToggle={event => setQualityOpen(event.currentTarget.open)}>
      <summary>质量报告与参考解法</summary><ProblemQualityPanel problemId={problemId} active={workspaceActive && tab === 'quality' && qualityOpen} />
    </details>}
    {formalVisited && <div data-management-focus="promotion" hidden={tab !== 'slots'}><ProblemFormalDataPanel problemId={problemId} active={active && tab === 'slots'} onTechnicalRows={onTechnicalRows} /></div>}


  </div>
}
