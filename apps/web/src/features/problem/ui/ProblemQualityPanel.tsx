'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { problemManagementHref } from '../model/problemManagementRouting'
import { publicErrorMessage } from '@/lib/humanErrors'
import { createClientUUID } from '@/lib/uuid'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError } from '@/lib/apiClient'
import { useUnsavedChanges } from '@/components/navigation/UnsavedChangesProvider'
import { Button } from '@/components/ui/Button'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { FormDialog } from '@/components/ui/Dialogs'
import { Checkbox, Input, SearchField, Select, Textarea } from '@/components/ui/FormControls'
import { TableRoot, TableHead, TableBody, TableRow, TableHeaderCell, TableCell } from '@/components/ui/TablePrimitives'
import { useToast } from '@/components/ui/Toast'
import {
  createProblemSolutionProfile,
  getProblemQualityDashboard,
  listProblemReferenceSubmissions,
  requestProblemQualityEvaluation,
  runAutomatedProblemQuality,
  submitExpertProblemQuality,
  updateProblemSolutionProfile,
} from '../api/problemQualityApi'
import { qualityIssueMessage, qualityIssueTarget, displayScore, qualityJobPresentation, qualityStatusPresentation, type QualityStatus } from '../model/problem-quality-display'
import { getProblemTestGraph, getProblemTestSetSlots } from '../api/problemTestGraphApi'
import { judgeResultLabel } from '@/lib/judge-constants'
import styles from './ProblemQualityPanel.module.css'

type EvidenceIssue = { code: string; message: string }
type QualityEvidence = {
  pinnedInputs?: Record<string, unknown>
  gates?: Record<string, boolean>
  criticalIssues?: EvidenceIssue[]
  warnings?: EvidenceIssue[]
  scoring?: {
    solutionProfileAlignment?: number | null
    evaluatedSolutionProfileCount?: number
    solutionProfileCount?: number
  }
}
type QualitySnapshot = {
  id: string
  slot: 'STABLE' | 'EVOLVING'
  graphHash: string
  qualityRuleVersion: string
  correctnessScore: number
  discriminationScore: number
  coverageScore: number
  diversityScore: number
  subtaskQualityScore: number
  stabilityScore: number
  overallScore: number | null
  confidenceScore: number
  confidenceLevel: string
  maturityLevel: string
  wrongProgramCount: number
  behaviorClusterCount: number
  evaluationClusterCount: number
  holdoutClusterCount: number
  weightedKillCoverage: number
  evaluationCoverage: number
  holdoutCoverage: number
  featureCoverage: number
  criticalFeatureCoverage: number
  realSubmissionCount: number
  validHackCount: number
  criticalIssueCount: number
  warningCount: number
  qualityStatus: QualityStatus
  createdAt: string
  isStale?: boolean
  reasons?: string[]
  evidence?: QualityEvidence
}
type QualityJob = {
  id: string
  slot: 'STABLE' | 'EVOLVING'
  graphHash: string
  corpusRevisionId: string
  qualityRuleVersion: string
  status: string
  attempts: number
  errorCode?: string | null
  errorMessage?: string | null
  queuedAt: string
  startedAt?: string | null
  finishedAt?: string | null
}
type ProblemQuality = {
  id: string
  status: string
  statementScore: number
  solutionCorrectnessScore: number
  algorithmicValueScore?: number | null
  difficultyDesignScore: number
  constraintDesignScore: number
  subtaskDesignScore: number
  editorialScore?: number | null
  originalityScore?: number | null
  automatedScore: number
  expertScore?: number | null
  overallScore?: number | null
  confidenceScore: number
  confidenceLevel: string
  automatedEvidence?: Record<string, unknown>
  expertEvidence?: Record<string, unknown>
  evaluatedAt: string
  reviewedAt?: string | null
  isStale?: boolean
  staleReasons?: string[]
}
type SolutionProfile = {
  id: string
  key: string
  name: string
  expectedClass: string
  expectedComplexity?: string | null
  expectedScoreMin: number
  expectedScoreMax: number
  expectedSubtaskScores: Array<{ subtaskId: number; min: number; max: number }>
  submissionId: number
  revision: number
  status: 'active' | 'retired'
  observed?: { evaluatedSlot?: 'STABLE' | 'EVOLVING' | null; evaluatedGraphHash?: string | null; result?: string | null; score?: number | null; subtasks: Array<{ subtaskId: number; score: number }> } | null
}
type QualityDashboard = {
  permissions: { canManage: boolean; canExpertReview: boolean }
  stableTestSet?: { graphHash: string; fencingToken: number; updatedAt: string } | null
  testSetQuality?: QualitySnapshot | null
  problemQuality?: ProblemQuality | null
  jobs?: QualityJob[]
  qualityHistory?: QualitySnapshot[]
  solutionProfiles?: SolutionProfile[]
}

const DQS_PARTS: Array<{ key: keyof QualitySnapshot; label: string; maximum: number }> = [
  { key: 'correctnessScore', label: '正确性', maximum: 30 },
  { key: 'discriminationScore', label: '区分能力', maximum: 25 },
  { key: 'coverageScore', label: '语义覆盖', maximum: 15 },
  { key: 'diversityScore', label: '数据多样性', maximum: 10 },
  { key: 'subtaskQualityScore', label: '分组设计', maximum: 10 },
  { key: 'stabilityScore', label: '稳定性', maximum: 10 },
]

function percent(value: number) {
  return `${(value * 100).toFixed(1)}%`
}

function confidenceLabel(value: string) {
  if (value === 'HIGH') return '高'
  if (value === 'MEDIUM') return '中'
  if (value === 'LOW') return '低'
  return '待确认'
}

function maturityLabel(value: string) {
  if (value === 'MATURE') return '成熟'
  if (value === 'GROWING') return '持续完善'
  if (value === 'EARLY') return '初步可用'
  return '待确认'
}

function qualityConclusion(snapshot: QualitySnapshot) {
  if (snapshot.isStale) return { title: '需要重新检查', description: '题目或测试数据已变化，当前结论不再适用。', variant: 'warning' as const }
  if (snapshot.criticalIssueCount > 0 || snapshot.overallScore === null) return { title: '暂不建议用于正式比赛', description: '数据存在必须先解决的正确性或稳定性问题。', variant: 'error' as const }
  if (snapshot.qualityStatus !== 'READY') return { title: '检查尚未通过', description: '请先处理未通过的检查项；质量分不代表正式数据已采用或题目已发布。', variant: 'warning' as const }
  if (snapshot.overallScore >= 85 && snapshot.confidenceScore >= 70) return { title: '数据质量良好', description: '本次数据检查已通过；正式数据采用与题目发布仍需分别确认。', variant: 'success' as const }
  if (snapshot.overallScore >= 70) return { title: '可用，但建议继续完善', description: '数据已具备基本可用性，仍有覆盖或区分度提升空间。', variant: 'warning' as const }
  return { title: '建议补充数据后再发布', description: '当前版本的覆盖和区分能力不足，请优先处理下方提示。', variant: 'warning' as const }
}

export function ProblemQualityPanel({ problemId, active = true }: { problemId: string; active?: boolean }) {
  const toast = useToast()
  const pathname = usePathname()
  const workspace = pathname.split('/problems/')[0]
  const issueAction = (code: string) => {
    const target = qualityIssueTarget(code)
    if (target) return <Link href={problemManagementHref(workspace, problemId, target)}>前往处理</Link>
    if (code === 'SOLUTION_PROFILE_EMPTY') return <Button variant="outline" size="sm" onClick={() => setProfileOpen(true)}>添加参考解法</Button>
    return null
  }
  const [data, setData] = useState<QualityDashboard | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const request = useRef(0)
  const invalidateRequest = useCallback(() => { request.current++ }, [])
  const [pollRevision, setPollRevision] = useState(0)
  const [referencePage, setReferencePage] = useState(1)
  const [referenceReload, setReferenceReload] = useState(0)
  const [referenceQuery, setReferenceQuery] = useState('')
  const [referenceSearch, setReferenceSearch] = useState('')
  const [profileSubtasks, setProfileSubtasks] = useState<Array<{ id: number; score: number }>>([])
  const [profileSubtaskScores, setProfileSubtaskScores] = useState<Record<number, { enabled: boolean; min: string; max: string }>>({})
  const [referenceData, setReferenceData] = useState<Awaited<ReturnType<typeof listProblemReferenceSubmissions>> | null>(null)
  const [referenceError, setReferenceError] = useState('')
  const [referencesLoading, setReferencesLoading] = useState(false)
  const [selectedReferenceLabel, setSelectedReferenceLabel] = useState('')
  const [busy, setBusy] = useState(false)
  const writeLock = useRef(false)
  const [expertAssessmentId, setExpertAssessmentId] = useState('')
  const [pendingWrite, setPendingWrite] = useState<
    { kind: 'profile'; key: string } |
    { kind: 'expert'; id: string } |
    { kind: 'profile-status'; id: string; revision: number; status: 'active' | 'retired' } |
    { kind: 'data-quality'; graphHash: string } |
    { kind: 'content-quality'; evaluatedAt: string }
  | null>(null)
  const [writeMessage, setWriteMessage] = useState('')
  const unknownWrite = (error: ApiError, original: NonNullable<typeof pendingWrite>) => {
    const rejected = error.kind === 'http' && error.status >= 400 && error.status < 500
    if (!rejected) setPendingWrite(original)
    setWriteMessage(rejected ? error.userMessage || '操作未生效，输入已保留' : '操作结果待确认，输入已保留；请读取现有记录，不要重复写入')
  }
  const [expertOpen, setExpertOpen] = useState(false)
  const [algorithmicValueScore, setAlgorithmicValueScore] = useState('')
  const [editorialScore, setEditorialScore] = useState('')
  const [originalityScore, setOriginalityScore] = useState('')
  const [comment, setComment] = useState('')
  const [profileOpen, setProfileOpen] = useState(false)
  const [profileName, setProfileName] = useState('')
  const [profileClass, setProfileClass] = useState('')
  const [profileComplexity, setProfileComplexity] = useState('')
  const [profileScoreMin, setProfileScoreMin] = useState('')
  const [profileScoreMax, setProfileScoreMax] = useState('')
  const [profileSubmissionId, setProfileSubmissionId] = useState('')

  const expertFingerprint = JSON.stringify([algorithmicValueScore, editorialScore, originalityScore, comment])
  const profileFingerprint = JSON.stringify([profileName, profileClass, profileComplexity, profileScoreMin, profileScoreMax, profileSubmissionId, profileSubtaskScores])
  const draftFingerprints = useRef({ expert: expertFingerprint, profile: profileFingerprint })
  draftFingerprints.current = { expert: expertFingerprint, profile: profileFingerprint }

  const load = useCallback(async () => {
    const generation = ++request.current
    try {
      const next = await getProblemQualityDashboard(problemId) as QualityDashboard
      if (generation === request.current) { setData(next); setLoadError(''); setLoading(false) }
      return next
    } catch (error) {
      if (generation === request.current) { setLoadError(publicErrorMessage(error, '质量评估加载失败')); setLoading(false) }
      throw error
    }
  }, [problemId])

  useEffect(() => {
    if (!active) return
    let stopped = false, failures = 0, polls = 0, timer: ReturnType<typeof setTimeout> | undefined
    const refresh = async () => {
      try {
        const next = await load()
        if (stopped) return
        failures = 0
        if (next.jobs?.some(job => ['QUEUED', 'RUNNING'].includes(job.status))) {
          if (++polls < 120) timer = setTimeout(refresh, 2500)
          else setWriteMessage('检查仍在处理中，自动刷新已暂停；可以手动读取现有检查，不必重新排队')
        }
      } catch (error) {
        if (!stopped && !(error instanceof ApiError && [401, 403, 404].includes(error.status)) && ++failures <= 3) timer = setTimeout(refresh, failures * 3000)
      }
    }
    void refresh()
    return () => { stopped = true; clearTimeout(timer); invalidateRequest() }
  }, [active, load, pollRevision, invalidateRequest])

  useEffect(() => {
    if (!active || !profileOpen) return
    let live = true
    setReferencesLoading(true); setReferenceError('')
    Promise.all([listProblemReferenceSubmissions(problemId, referencePage, referenceSearch), getProblemTestSetSlots(problemId)]).then(async ([next, slots]) => {
      if (!live) return
      const graph = slots.slots.some(item => item.slot === 'STABLE' && item.mode === 'oi') ? await getProblemTestGraph(problemId, 'STABLE') : null
      if (live) { setReferenceData(next); setProfileSubtasks(graph ? graph.subtasks.map(item => ({ id: item.id, score: item.score })) : []) }
    })
      .catch(() => { if (live) { setReferenceData(null); setReferenceError('可用提交读取失败，请重新读取') } })
      .finally(() => { if (live) setReferencesLoading(false) })
    return () => { live = false }
  }, [active, profileOpen, problemId, referencePage, referenceReload, referenceSearch])

  useEffect(() => { const timer = setTimeout(() => { setReferenceSearch(referenceQuery.trim()); setReferencePage(1) }, 250); return () => clearTimeout(timer) }, [referenceQuery])

  const refreshAfterWrite = async () => {
    setPollRevision(value => value + 1)
    await load().catch(() => {})
  }

  const triggerDqs = async () => {
    if (busy || writeLock.current || pendingWrite) return
    if (!data?.stableTestSet) return toast.error('题目尚无可用于正式评测的数据')
    const original = { kind: 'data-quality', graphHash: data.stableTestSet.graphHash } as const
    writeLock.current = true; setBusy(true)
    try {
      const result = await requestProblemQualityEvaluation(problemId, 'STABLE')
      if (!result.ok) { unknownWrite(result.error, original); return }
      toast.success('质量评估已加入队列')
      await refreshAfterWrite()
    } catch { setPendingWrite(original); setWriteMessage('请求结果待确认，请读取现有检查记录；不会再次入队') } finally { writeLock.current = false; setBusy(false) }
  }

  const runPqs = async () => {
    if (busy || writeLock.current || pendingWrite) return
    const original = { kind: 'content-quality', evaluatedAt: data?.problemQuality?.evaluatedAt || '' } as const
    writeLock.current = true; setBusy(true)
    try {
      const result = await runAutomatedProblemQuality(problemId)
      if (!result.ok) { unknownWrite(result.error, original); return }
      toast.success('题目质量机器评估已完成')
      await refreshAfterWrite()
    } catch { setPendingWrite(original); setWriteMessage('内容检查结果待确认，请读取现有记录；没有重新检查') } finally { writeLock.current = false; setBusy(false) }
  }

  const submitExpert = async () => {
    if (!expertAssessmentId || busy || writeLock.current || pendingWrite) return
    const submittedFingerprint = expertFingerprint
    const original = { kind: 'expert', id: expertAssessmentId } as const
    writeLock.current = true; setBusy(true)
    try {
      const result = await submitExpertProblemQuality(problemId, expertAssessmentId, {
        algorithmicValueScore: Number(algorithmicValueScore),
        editorialScore: Number(editorialScore),
        originalityScore: Number(originalityScore),
        comment,
      })
      if (!result.ok) { unknownWrite(result.error, original); return }
      toast.success('专家评估已固化')
      if (draftFingerprints.current.expert === submittedFingerprint) {
        setExpertOpen(false)
        setAlgorithmicValueScore(''); setEditorialScore(''); setOriginalityScore(''); setComment('')
      } else toast.success('本次评估已保存，提交后新增的输入仍保留')
      await refreshAfterWrite()
    } catch { setPendingWrite(original); setWriteMessage('审核结果待确认，输入已保留；没有再次审核') } finally { writeLock.current = false; setBusy(false) }
  }

  const resetProfileForm = () => {
    setProfileName(''); setProfileClass(''); setProfileComplexity('')
    setProfileScoreMin(''); setProfileScoreMax(''); setProfileSubmissionId(''); setSelectedReferenceLabel(''); setProfileSubtaskScores({})
  }

  const submitProfile = async () => {
    if (busy || writeLock.current || pendingWrite) return
    const submittedFingerprint = profileFingerprint
    if (referencesLoading || referenceError) return toast.error('请先成功读取可用提交')
    const invalid = profileSubtasks.some(item => { const scores = profileSubtaskScores[item.id]; return scores?.enabled && (!scores.min.trim() || !scores.max.trim() || !Number.isFinite(Number(scores.min)) || !Number.isFinite(Number(scores.max)) || Number(scores.min) < 0 || Number(scores.max) > item.score || Number(scores.min) > Number(scores.max)) })
    if (invalid) return toast.error('请检查子任务预期分数区间，不得为空或超出该子任务满分')
    const original = { kind: 'profile', key: `profile-${createClientUUID()}` } as const
    writeLock.current = true; setBusy(true)
    try {
      const result = await createProblemSolutionProfile(problemId, {
        key: original.key,
        name: profileName,
        expectedClass: profileClass,
        expectedComplexity: profileComplexity || null,
        expectedScoreMin: Number(profileScoreMin),
        expectedScoreMax: Number(profileScoreMax),
        expectedSubtaskScores: profileSubtasks.filter(item => profileSubtaskScores[item.id]?.enabled).map(item => ({ subtaskId: item.id, min: Number(profileSubtaskScores[item.id].min), max: Number(profileSubtaskScores[item.id].max) })),
        submissionId: Number(profileSubmissionId),
      })
      if (!result.ok) { unknownWrite(result.error, original); return }
      toast.success('参考解法档案已保存，并已重新进行质量评估')
      if (draftFingerprints.current.profile === submittedFingerprint) { setProfileOpen(false); resetProfileForm() }
      else toast.success('本次档案已保存，提交后新增的输入仍保留')
      await refreshAfterWrite()
    } catch { setPendingWrite(original); setWriteMessage('档案保存结果待确认，输入已保留；请读取原档案') } finally { writeLock.current = false; setBusy(false) }
  }

  const setProfileStatus = async (profile: SolutionProfile, status: SolutionProfile['status']) => {
    if (busy || writeLock.current || pendingWrite) return
    const original = { kind: 'profile-status', id: profile.id, revision: profile.revision, status } as const
    writeLock.current = true; setBusy(true)
    try {
      const result = await updateProblemSolutionProfile(problemId, profile.id, profile.revision, status)
      if (!result.ok) { unknownWrite(result.error, original); return }
      toast.success(status === 'active' ? '参考解法已启用' : '参考解法已停用')
      await refreshAfterWrite()
    } catch { setPendingWrite(original); setWriteMessage('档案状态待确认，请读取原档案；没有重复更新') } finally { writeLock.current = false; setBusy(false) }
  }

  const readPendingWrite = async () => {
    const original = pendingWrite
    if (!original || writeLock.current) return
    writeLock.current = true; setBusy(true)
    try {
      const current = await load()
      const confirmed = original.kind === 'profile' ? current.solutionProfiles?.some(item => item.key === original.key)
        : original.kind === 'profile-status' ? current.solutionProfiles?.some(item => item.id === original.id && item.revision === original.revision + 1 && item.status === original.status)
        : original.kind === 'expert' ? current.problemQuality?.id === original.id && current.problemQuality.status === 'EXPERT_REVIEWED'
        : original.kind === 'data-quality' ? current.jobs?.some(item => item.graphHash === original.graphHash)
        : Boolean(current.problemQuality && !current.problemQuality.isStale && current.problemQuality.evaluatedAt !== original.evaluatedAt)
      if (confirmed) {
        setPendingWrite(null)
        setWriteMessage('已读取到对应现有记录，当前输入仍保留；采用、发布与奖励需分别确认')
      } else setWriteMessage('现有记录尚不能确认本次操作，输入继续保留；不会重复写入')
    } catch { setWriteMessage('读取失败，输入继续保留；没有重复写入') }
    finally { writeLock.current = false; setBusy(false) }
  }

  const pending = useMemo(() => data?.jobs?.some(job => ['QUEUED', 'RUNNING'].includes(job.status)) || false, [data?.jobs])
  const expertDirty = Boolean(algorithmicValueScore || editorialScore || originalityScore || comment)
  const profileDirty = Boolean(profileName || profileClass || profileComplexity || profileScoreMin || profileScoreMax || profileSubmissionId || Object.keys(profileSubtaskScores).length)
  useUnsavedChanges(`problem-quality:${problemId}`, expertDirty || profileDirty || Boolean(pendingWrite), JSON.stringify([algorithmicValueScore, editorialScore, originalityScore, comment, profileName, profileClass, profileComplexity, profileScoreMin, profileScoreMax, profileSubmissionId, profileSubtaskScores]))

  if (loading) return <section className={styles.card} aria-busy="true">正在加载质量评估…</section>
  if (!data) return <section className={styles.card}>暂时无法加载质量评估。<Button variant="outline" onClick={() => { void load().catch(() => {}) }}>重试</Button></section>

  const snapshot = data.testSetQuality
  const status = snapshot ? qualityStatusPresentation(snapshot.qualityStatus, snapshot.isStale) : null
  const conclusion = snapshot ? qualityConclusion(snapshot) : null
  const pqs = data.problemQuality

  return <div className={styles.panel}>
    {writeMessage && <p role="status">{writeMessage}{pendingWrite && <Button variant="outline" disabled={busy} onClick={readPendingWrite}>读取现有记录</Button>}</p>}
    {loadError && <p role="alert">{loadError}<Button variant="ghost" onClick={() => { void load().catch(() => {}) }}>重新读取</Button></p>}
    <section className={styles.card}>
      <header className={styles.heading}>
        <div><h3>数据质量评估</h3><p>先告诉你当前数据是否适合使用，详细证据收在技术证书中。</p></div>
        <Button variant="primary" loading={busy} disabled={busy || Boolean(pendingWrite) || !data.stableTestSet || pending} onClick={triggerDqs}>{pending ? '评估进行中' : '评估当前版本'}</Button>
      </header>
      {snapshot ? <>
        <div className={styles.conclusion}>
          <div><StatusBadge variant={conclusion!.variant}>{conclusion!.title}</StatusBadge><p>{conclusion!.description}</p></div>
          <strong>{displayScore(snapshot.overallScore)} / 100</strong>
        </div>
        {(snapshot.criticalIssueCount > 0 || snapshot.warningCount > 0 || snapshot.isStale) && <div className={styles.diagnostics}>
          {snapshot.isStale && <p><strong>需重新评估：</strong>题目或评测数据已经变化。</p>}
          {snapshot.evidence?.criticalIssues?.map((item, index) => <p key={item.code || index} className={styles.critical}><strong>必须处理：</strong>{qualityIssueMessage(item.code)} {issueAction(item.code)}</p>)}
          {snapshot.evidence?.warnings?.map((item, index) => <p key={item.code || index}><strong>建议：</strong>{qualityIssueMessage(item.code)} {issueAction(item.code)}</p>)}
        </div>}
        <details className={styles.technicalCertificate}><summary>查看质量指标与评估依据</summary>
        <div className={styles.summary}>
          <div className={styles.overall}><span>数据质量</span><strong>{displayScore(snapshot.overallScore)}</strong><small>/ 100</small></div>
          <div><span>状态</span><StatusBadge variant={status!.variant}>{status!.label}</StatusBadge><small>{status!.description}</small></div>
          <div><span>依据充足度</span><strong>{confidenceLabel(snapshot.confidenceLevel)} · {snapshot.confidenceScore}</strong><small>用于说明本次结论的可靠程度</small></div>
          <div><span>数据成熟度</span><strong>{maturityLabel(snapshot.maturityLevel)}</strong><small>{snapshot.realSubmissionCount} 次真实提交 · {snapshot.validHackCount} 次有效补充</small></div>
        </div>
        <div className={styles.scoreGrid}>{DQS_PARTS.map(item => <div key={item.key}><span>{item.label}</span><strong>{String(snapshot[item.key])} / {item.maximum}</strong></div>)}</div>
        <div className={styles.metrics}>
          <span>常规检查覆盖 {percent(snapshot.evaluationCoverage)}</span>
          <span>隐藏检查覆盖 {percent(snapshot.holdoutCoverage)}</span>
          <span>加权错误簇覆盖 {percent(snapshot.weightedKillCoverage)}</span>
          <span>特征覆盖 {percent(snapshot.featureCoverage)}</span>
          {snapshot.evidence?.scoring?.solutionProfileCount != null && snapshot.evidence.scoring.solutionProfileCount > 0 && <span>参考解法一致性 {snapshot.evidence.scoring.evaluatedSolutionProfileCount ?? 0}/{snapshot.evidence.scoring.solutionProfileCount} · {percent(snapshot.evidence.scoring.solutionProfileAlignment || 0)}</span>}
        </div>
        {snapshot.evidence?.pinnedInputs && <div className={styles.evidence}><strong>评估依据</strong><ul><li>测试数据：已固定</li><li>标准答案：{snapshot.evidence?.gates?.standardReady === true ? '检查通过' : '尚未通过检查'}</li><li>输入检查：{snapshot.evidence?.gates?.validatorReady === true ? '检查通过' : '尚未通过检查'}</li></ul></div>}
        </details>
      </> : <div className={styles.empty}>尚无质量评估结果。请先完善评测数据、标准答案和输入检查。</div>}
    </section>

    <section className={styles.card}>
      <header className={styles.heading}><div><h3>题目内容质量</h3><p>自动检查与专家审核分别记录，普通用户评分不影响质量结论。</p></div><div className={styles.actions}><Button variant="outline" loading={busy} disabled={Boolean(pendingWrite)} onClick={runPqs}>{pqs ? '重新检查当前内容' : '运行机器评估'}</Button>{pqs && data.permissions.canExpertReview && pqs.status !== 'EXPERT_REVIEWED' && <Button variant="primary" disabled={Boolean(pendingWrite)} onClick={() => { setExpertAssessmentId(pqs.id); setExpertOpen(true) }}>平台专家审核</Button>}</div></header>
      {pqs ? <div className={styles.pqs}>
        <div><span>机器分</span><strong>{pqs.automatedScore} / 70</strong></div>
        <div><span>专家分</span><strong>{displayScore(pqs.expertScore)} / 30</strong></div>
        <div><span>综合质量</span><strong>{displayScore(pqs.overallScore)} / 100</strong></div>
        <div><span>依据充足度</span><strong>{confidenceLabel(pqs.confidenceLevel)} · {pqs.confidenceScore}</strong>{pqs.isStale && <StatusBadge variant="warning">内容已变化</StatusBadge>}</div>
      </div> : <div className={styles.empty}>尚未评估题面、题解、难度与约束设计。</div>}
    </section>

    <section className={styles.card}>
      <header className={styles.heading}>
        <div><h3>参考解法档案</h3><p>记录代表性解法的预期表现，用于检查评测数据能否正确区分不同解法。</p></div>
        <Button variant="outline" onClick={() => setProfileOpen(true)}>新增参考解法</Button>
      </header>
      {data.solutionProfiles?.length ? <div className={styles.tableScroll}><TableRoot><TableHead><TableRow>
        <TableHeaderCell>参考解法</TableHeaderCell><TableHeaderCell>预期算法</TableHeaderCell><TableHeaderCell>预期分</TableHeaderCell><TableHeaderCell>当前结果</TableHeaderCell><TableHeaderCell>状态</TableHeaderCell>
      </TableRow></TableHead><TableBody>{data.solutionProfiles.map(profile => <TableRow key={profile.id}>
        <TableCell><strong>{profile.name}</strong></TableCell>
        <TableCell>{profile.expectedClass}<small className={styles.blockMeta}>{profile.expectedComplexity || '未填写复杂度'}</small></TableCell>
        <TableCell>{profile.expectedScoreMin}–{profile.expectedScoreMax}</TableCell>
        <TableCell>{profile.observed?.score ?? '—'}<small className={styles.blockMeta}>{profile.observed?.result ? judgeResultLabel(profile.observed.result) : '尚无最终结果'}</small></TableCell>
        <TableCell><div className={styles.profileStatus}><StatusBadge variant={profile.status === 'active' ? 'success' : 'neutral'}>{profile.status === 'active' ? '启用' : '停用'}</StatusBadge><Button size="sm" variant="ghost" loading={busy} disabled={Boolean(pendingWrite)} onClick={() => void setProfileStatus(profile, profile.status === 'active' ? 'retired' : 'active')}>{profile.status === 'active' ? '停用' : '启用'}</Button></div></TableCell>
      </TableRow>)}</TableBody></TableRoot></div> : <div className={styles.empty}>尚未配置参考解法，暂时无法验证评测数据对不同解法的区分能力。</div>}
    </section>

    <section className={styles.card}>
      <h3>评估任务</h3>
      {data.jobs?.length ? <div className={styles.tableScroll}><TableRoot><TableHead><TableRow><TableHeaderCell>任务</TableHeaderCell><TableHeaderCell>状态</TableHeaderCell><TableHeaderCell>尝试</TableHeaderCell><TableHeaderCell>时间</TableHeaderCell></TableRow></TableHead><TableBody>{data.jobs.map((job, index) => { const presentation = qualityJobPresentation(job.status); return <TableRow key={job.id}><TableCell>质量检查 {data.jobs!.length - index}</TableCell><TableCell><StatusBadge variant={presentation.variant}>{presentation.label}</StatusBadge>{job.errorMessage && <small className={styles.error}>任务执行失败，请重试。</small>}</TableCell><TableCell>{job.attempts}/3</TableCell><TableCell>{new Date(job.queuedAt).toLocaleString('zh-CN')}</TableCell></TableRow> })}</TableBody></TableRoot></div> : <div className={styles.empty}>暂无评估任务。</div>}
    </section>

    <section className={styles.card}>
      <h3>历史质量记录</h3>
      {data.qualityHistory?.length ? <div className={styles.tableScroll}><TableRoot><TableHead><TableRow><TableHeaderCell>质量评分</TableHeaderCell><TableHeaderCell>状态</TableHeaderCell><TableHeaderCell>依据充足度</TableHeaderCell><TableHeaderCell>成熟度</TableHeaderCell><TableHeaderCell>评估时间</TableHeaderCell></TableRow></TableHead><TableBody>{data.qualityHistory.map(item => { const presentation = qualityStatusPresentation(item.qualityStatus, item.isStale); return <TableRow key={item.id}><TableCell>{displayScore(item.overallScore)}</TableCell><TableCell><StatusBadge variant={presentation.variant}>{presentation.label}</StatusBadge></TableCell><TableCell>{confidenceLabel(item.confidenceLevel)} · {item.confidenceScore}</TableCell><TableCell>{maturityLabel(item.maturityLevel)}</TableCell><TableCell>{new Date(item.createdAt).toLocaleString('zh-CN')}</TableCell></TableRow> })}</TableBody></TableRoot></div> : <div className={styles.empty}>还没有历史质量记录。</div>}
    </section>

    <FormDialog isOpen={expertOpen} onClose={() => setExpertOpen(false)} onSubmit={submitExpert} title="平台专家质量审核" description="只写入 30 分专家部分；已固化的机器分和证据不会被覆盖。" loading={busy} dirty={expertDirty} submitText="固化专家结论" submitDisabled={Boolean(pendingWrite) || !algorithmicValueScore || !editorialScore || !originalityScore || comment.trim().length < 20}>
      <div className={styles.expertForm}>
        <label>算法价值（0–20）<Input type="number" min={0} max={20} value={algorithmicValueScore} onChange={event => setAlgorithmicValueScore(event.target.value)} /></label>
        <label>题解质量（0–5）<Input type="number" min={0} max={5} value={editorialScore} onChange={event => setEditorialScore(event.target.value)} /></label>
        <label>原创性 / 来源（0–5）<Input type="number" min={0} max={5} value={originalityScore} onChange={event => setOriginalityScore(event.target.value)} /></label>
        <label className={styles.comment}>专家评语（20–4000 字）<Textarea rows={6} maxLength={4000} value={comment} onChange={event => setComment(event.target.value)} /></label>
      </div>
    </FormDialog>

    <FormDialog isOpen={profileOpen} onClose={() => setProfileOpen(false)} onSubmit={submitProfile} title="新增参考解法" description="选择一条本题已有的最终提交作为参考，保存后会重新检查评测数据。" loading={busy} dirty={profileDirty} submitText="保存并重新评估" submitDisabled={Boolean(pendingWrite) || referencesLoading || Boolean(referenceError) || !profileName.trim() || !profileClass.trim() || !profileScoreMin || !profileScoreMax || !profileSubmissionId}>
      <div className={styles.profileForm}>
        <label>名称<Input value={profileName} placeholder="O(n²) 部分解" onChange={event => setProfileName(event.target.value)} /></label>
        <label>预期算法类别<Input value={profileClass} placeholder="partial" onChange={event => setProfileClass(event.target.value)} /></label>
        <label>预期复杂度<Input value={profileComplexity} placeholder="O(n²)" onChange={event => setProfileComplexity(event.target.value)} /></label>
        <label>最低预期总分<Input type="number" min={0} max={100} value={profileScoreMin} onChange={event => setProfileScoreMin(event.target.value)} /></label>
        <label>最高预期总分<Input type="number" min={0} max={100} value={profileScoreMax} onChange={event => setProfileScoreMax(event.target.value)} /></label>
        <SearchField aria-label="筛选参考提交" placeholder="按语言或评测结果筛选" value={referenceQuery} onChange={event => setReferenceQuery(event.target.value)} />
        <label>参考提交<Select value={profileSubmissionId} disabled={referencesLoading || Boolean(referenceError)} onChange={event => { setProfileSubmissionId(event.target.value); setSelectedReferenceLabel(event.target.selectedOptions[0]?.textContent || '') }}><option value="">{referencesLoading ? '正在读取可用提交…' : '选择本题已有提交'}</option>{profileSubmissionId && !referenceData?.items.some(item => String(item.id) === profileSubmissionId) && <option value={profileSubmissionId}>{selectedReferenceLabel}</option>}{referenceData?.items.map(item => <option key={item.id} value={item.id}>{new Date(item.createdAt).toLocaleString('zh-CN')} · {item.language} · {judgeResultLabel(item.result)} · {item.score == null ? '未出分' : `${item.score} 分`}</option>)}</Select></label>
        {profileSubtasks.map(item => { const scores = profileSubtaskScores[item.id] || { enabled: false, min: '0', max: String(item.score) }; return <fieldset key={item.id}><legend>子任务 {item.id}（满分 {item.score}）</legend><Checkbox label="设置预期得分区间" checked={scores.enabled} onChange={event => setProfileSubtaskScores(current => ({ ...current, [item.id]: { ...scores, enabled: event.target.checked } }))} />{scores.enabled && <div><Input type="number" aria-label={`子任务 ${item.id} 最低预期分`} min={0} max={item.score} value={scores.min} onChange={event => setProfileSubtaskScores(current => ({ ...current, [item.id]: { ...scores, min: event.target.value } }))} /><Input type="number" aria-label={`子任务 ${item.id} 最高预期分`} min={0} max={item.score} value={scores.max} onChange={event => setProfileSubtaskScores(current => ({ ...current, [item.id]: { ...scores, max: event.target.value } }))} /></div>}</fieldset> })}
        {referenceError && <p role="alert">{referenceError}</p>}
        {!referencesLoading && !referenceError && referenceData?.total === 0 && <p>暂无可选提交，请先用当前正式数据完成本题的本地评测。</p>}
        <div><Button variant="ghost" disabled={referencesLoading || referencePage <= 1} onClick={() => setReferencePage(page => page - 1)}>上一页</Button><Button variant="ghost" disabled={referencesLoading || !referenceData || referencePage * referenceData.pageSize >= referenceData.total} onClick={() => setReferencePage(page => page + 1)}>下一页</Button><Button variant="ghost" onClick={() => setReferenceReload(value => value + 1)}>重新读取</Button></div>
      </div>
    </FormDialog>
  </div>
}
