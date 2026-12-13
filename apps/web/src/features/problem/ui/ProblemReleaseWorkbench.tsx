'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { AlertCircle, CheckCircle2, ChevronRight, Clock, MinusCircle, Play, RefreshCw, Server, ShieldCheck, Trash2 } from 'lucide-react'
import type { EndpointData, ProblemAccessGrantList, ProblemContracts, ProblemVisibility } from '@oi-manager/contracts'
import { Button } from '@/components/ui/Button'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { Input, Select } from '@/components/ui/FormControls'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { useToast } from '@/components/ui/Toast'
import { publicErrorMessage } from '@/lib/humanErrors'
import { saveProblemHackConfig } from '../api/problemHackConfigApi'
import {
  grantProblemAccess,
  listProblemAccessGrants,
  revokeProblemAccess,
  updateProblemVisibility,
} from '../api/problemEditorApi'
import {
  getProblemReleaseWorkbench,
  runProblemReleaseQualityCheck,
} from '../api/problemJudgeSettingsApi'
import { getPublishStatusPresentation, getVisibilityPresentation } from '../model/problemVisibilityPresentation'
import { PlatformAdmissionDialog, platformAdmissionStatusPresentation } from './PlatformAdmissionDialog'
import { QualityFailureDetailDialog } from './QualityFailureDetailDialog'
import styles from './ProblemReleaseWorkbench.module.css'

type Workbench = EndpointData<typeof ProblemContracts.getReleaseWorkbench>
type Check = Workbench['layers']['basic']['checks'][number]
type QualityStage = Workbench['releaseQuality']['stages'][number]

type Props = {
  problemId: string
  active?: boolean
  libraryScope?: 'platform' | 'organization' | 'personal'
  problemStatus?: string
  problemVisibility?: ProblemVisibility
  expectedUpdatedAt?: string
  canPublish?: boolean
  canManageVisibility?: boolean
  publicationSaving?: boolean
  onPublish?: () => void
  onRequestUnpublish?: () => void
  onVisibilityChanged?: (next: { visibility: ProblemVisibility; updatedAt: string }) => void
}

function checkStatusLabel(item: Check): string {
  if (item.status === 'passed') return '已通过'
  if (item.status === 'checking') return '检查中'
  if (item.status === 'not_applicable') return '无需配置'
  if (item.status === 'evidence_expired') return '证据过期'
  if (item.status === 'pending') {
    if (['STANDARD_PROGRAM', 'VALIDATOR_PROGRAM', 'CLASSIFIER_PROGRAM'].includes(item.code)) return '未配置'
    if (['FORMAL_DATA_VALIDATOR', 'HACK_END_TO_END_VERIFIED'].includes(item.code)) return '待验证'
    if (item.code === 'PLATFORM_QUALIFICATION') return '尚未检查'
    return '待处理'
  }
  if (item.code === 'EVOLVING_READY') return '未就绪'
  return '未通过'
}

function checkStatusVariant(status: Check['status']): 'success' | 'error' | 'warning' | 'info' | 'neutral' {
  if (status === 'passed') return 'success'
  if (status === 'checking') return 'info'
  if (status === 'evidence_expired') return 'warning'
  if (status === 'pending' || status === 'not_applicable') return 'neutral'
  return 'error'
}

function CheckIcon({ status }: { status: Check['status'] }) {
  if (status === 'passed') return <CheckCircle2 size={16} className={styles.iconPassed} aria-hidden="true" />
  if (status === 'checking') return <Clock size={16} className={styles.iconInfo} aria-hidden="true" />
  if (status === 'not_applicable') return <MinusCircle size={16} className={styles.iconMuted} aria-hidden="true" />
  if (status === 'pending' || status === 'evidence_expired') return <AlertCircle size={16} className={styles.iconWarning} aria-hidden="true" />
  return <AlertCircle size={16} className={styles.iconError} aria-hidden="true" />
}

function qualityStageBadge(status: QualityStage['status']): { text: string; variant: 'success' | 'error' | 'warning' | 'info' | 'neutral' } {
  if (status === 'passed') return { text: '通过', variant: 'success' }
  if (status === 'failed') return { text: '失败', variant: 'error' }
  if (status === 'running') return { text: '执行中', variant: 'info' }
  if (status === 'stale') return { text: '已过期', variant: 'warning' }
  if (status === 'skipped') return { text: '不要求', variant: 'neutral' }
  return { text: '待执行', variant: 'neutral' }
}

function qualityOverallBadge(status: Workbench['releaseQuality']['status']): { text: string; variant: 'success' | 'error' | 'warning' | 'info' | 'neutral' } {
  if (status === 'passed') return { text: '已通过', variant: 'success' }
  if (status === 'failed') return { text: '未通过', variant: 'error' }
  if (status === 'running') return { text: '检查中', variant: 'info' }
  if (status === 'stale') return { text: '检查已过期', variant: 'warning' }
  return { text: '尚未检查', variant: 'neutral' }
}

function CheckListRow({
  item,
  hrefPrefix,
  onOperation,
  busyOperation,
}: {
  item: Check
  hrefPrefix: string
  onOperation: (operation: string) => void
  busyOperation: string | null
}) {
  const actionHref = item.action?.href?.replace(/^\/problems\//, `${hrefPrefix}/problems/`) || null
  return (
    <li className={styles.checkItem} data-status={item.status}>
      <div className={styles.checkLead}>
        <CheckIcon status={item.status} />
        <div className={styles.checkCopy}>
          <span className={styles.checkName}>{item.name}</span>
          {item.status !== 'passed' && item.status !== 'not_applicable' && item.failureReason && (
            <span className={styles.checkReason}>{item.failureReason}</span>
          )}
          {item.status === 'not_applicable' && (
            <span className={styles.checkMuted}>{item.code === 'CLASSIFIER_PROGRAM' ? 'ACM 赛制无需配置' : '当前题型不适用'}</span>
          )}
        </div>
      </div>
      <div className={styles.checkRight}>
        <StatusBadge variant={checkStatusVariant(item.status)}>{checkStatusLabel(item)}</StatusBadge>
        {item.action && item.action.operation ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busyOperation !== null}
            onClick={() => onOperation(item.action!.operation!)}
          >
            {item.action.label}
          </Button>
        ) : item.action && actionHref ? (
          <Link className={styles.rowActionLink} href={actionHref}>
            <span>{item.action.label}</span>
            <ChevronRight size={14} aria-hidden="true" />
          </Link>
        ) : (
          <span className={styles.rowActionPlaceholder} aria-hidden="true" />
        )}
      </div>
    </li>
  )
}

export function ProblemReleaseWorkbench({
  problemId,
  active = true,
  libraryScope,
  problemStatus,
  problemVisibility,
  expectedUpdatedAt,
  canPublish = false,
  canManageVisibility = false,
  publicationSaving = false,
  onPublish,
  onRequestUnpublish,
  onVisibilityChanged,
}: Props) {
  const toast = useToast()
  const pathname = usePathname()
  const hrefPrefix = pathname.split('/problems/')[0] || ''
  const [data, setData] = useState<Workbench | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [hackToggling, setHackToggling] = useState(false)
  const [qualityTriggering, setQualityTriggering] = useState(false)
  const [selectedQualityMode, setSelectedQualityMode] = useState<'basic' | 'advanced' | null>(null)
  const [visibilitySaving, setVisibilitySaving] = useState(false)
  const [pendingVisibilityTarget, setPendingVisibilityTarget] = useState<ProblemVisibility | null>(null)
  const [grantsData, setGrantsData] = useState<ProblemAccessGrantList | null>(null)
  const [grantsLoading, setGrantsLoading] = useState(false)
  const [selectedOrgId, setSelectedOrgId] = useState('')
  const [grantNote, setGrantNote] = useState('')
  const [grantBusy, setGrantBusy] = useState(false)
  const [admissionModalMode, setAdmissionModalMode] = useState<'apply' | 'resubmit' | 'detail' | null>(null)
  const [selectedFailure, setSelectedFailure] = useState<Workbench['releaseQuality']['failures'][number] | null>(null)
  const qualityRef = useRef<HTMLElement | null>(null)

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    setError('')
    try {
      setData(await getProblemReleaseWorkbench(problemId))
    } catch (cause) {
      if (!silent) setError(publicErrorMessage(cause, '检查结果读取失败'))
    } finally {
      if (!silent) setLoading(false)
    }
  }, [problemId])

  const loadAccessGrants = useCallback(async () => {
    if (!canManageVisibility) return
    setGrantsLoading(true)
    try {
      setGrantsData(await listProblemAccessGrants(problemId))
    } catch {
      // 非平台题或无权限时静默忽略
    } finally {
      setGrantsLoading(false)
    }
  }, [canManageVisibility, problemId])

  useEffect(() => {
    if (active) {
      void load()
      if (canManageVisibility) void loadAccessGrants()
    }
  }, [active, load, canManageVisibility, loadAccessGrants])

  const qualityRunning = Boolean(data?.releaseQuality?.running)
  useEffect(() => {
    if (!active || !qualityRunning) return
    const timer = window.setInterval(() => {
      void load(true)
    }, 2500)
    return () => window.clearInterval(timer)
  }, [active, qualityRunning, load])

  if (!active) return null
  if (loading && !data) {
    return (
      <section className={styles.card} aria-label="检查与发布">
        <p role="status" className={styles.loadingText}>正在核对基础配置、高级配置与发布资格…</p>
      </section>
    )
  }
  if (error && !data) {
    return (
      <section className={styles.card} aria-label="检查与发布">
        <p role="alert" className={styles.errorText}>{error}</p>
        <div><Button variant="outline" onClick={() => void load()}>重试</Button></div>
      </section>
    )
  }
  if (!data) return null

  const { capabilities, layers, releaseQuality } = data
  const effectiveScope = libraryScope ?? (data.problem.libraryScope === 'personal' ? 'personal' : data.problem.libraryScope === 'platform' ? 'platform' : 'organization')
  const isPersonal = effectiveScope === 'personal'
  const isPlatform = effectiveScope === 'platform'
  const effectiveStatus = problemStatus ?? data.problem.status
  const effectiveVisibility: ProblemVisibility = problemVisibility ?? data.problem.visibility
  const statusInfo = getPublishStatusPresentation(effectiveStatus, effectiveScope)
  const visibilityInfo = getVisibilityPresentation(effectiveVisibility, effectiveStatus, effectiveScope)
  const qualityBadge = qualityOverallBadge(releaseQuality.status)
  const releaseQualityPassed = releaseQuality.status === 'passed' && !releaseQuality.stale
  const activeQualityMode: 'basic' | 'advanced' = selectedQualityMode ?? releaseQuality.recommendedMode

  const confirmVisibilitySwitch = async () => {
    if (!pendingVisibilityTarget || visibilitySaving) return
    const target = pendingVisibilityTarget
    const version = expectedUpdatedAt || data.problem.updatedAt
    setVisibilitySaving(true)
    try {
      const result = await updateProblemVisibility(problemId, {
        visibility: target,
        expectedUpdatedAt: version,
      })
      if (!result.ok) {
        toast.error(result.error.userMessage || '可见范围修改失败')
        return
      }
      onVisibilityChanged?.({ visibility: result.data.visibility, updatedAt: result.data.updatedAt })
      toast.success(target === 'public' ? '已设为公开题库' : '已设为仅授权使用')
      setPendingVisibilityTarget(null)
      await load(true)
      if (target === 'private') await loadAccessGrants()
    } catch (cause) {
      toast.error(publicErrorMessage(cause, '可见范围修改失败'))
    } finally {
      setVisibilitySaving(false)
    }
  }

  const handleGrantOrg = async () => {
    const orgId = Number(selectedOrgId)
    if (!orgId || grantBusy) return
    setGrantBusy(true)
    try {
      const result = await grantProblemAccess(problemId, {
        organizationId: orgId,
        ...(grantNote.trim() ? { note: grantNote.trim() } : {}),
      })
      if (!result.ok) {
        toast.error(result.error.userMessage || '添加组织授权失败')
        return
      }
      toast.success(`已授权「${result.data.organizationName}」使用此题`)
      setSelectedOrgId('')
      setGrantNote('')
      await loadAccessGrants()
    } catch (cause) {
      toast.error(publicErrorMessage(cause, '添加组织授权失败'))
    } finally {
      setGrantBusy(false)
    }
  }

  const handleRevokeOrg = async (organizationId: number, organizationName: string) => {
    if (grantBusy) return
    setGrantBusy(true)
    try {
      const result = await revokeProblemAccess(problemId, organizationId)
      if (!result.ok) {
        toast.error(result.error.userMessage || '移除组织授权失败')
        return
      }
      toast.success(`已取消「${organizationName}」的使用授权`)
      await loadAccessGrants()
    } catch (cause) {
      toast.error(publicErrorMessage(cause, '移除组织授权失败'))
    } finally {
      setGrantBusy(false)
    }
  }

  const qualityCardState = releaseQuality.status === 'passed'
    ? 'ready'
    : releaseQuality.status === 'failed'
      ? 'blocked'
      : releaseQuality.status === 'stale'
        ? 'warning'
        : releaseQuality.status === 'running'
          ? 'info'
          : 'neutral'

  const basicCardState = capabilities.basicPending ? 'pending' : capabilities.basicReady ? 'ready' : 'blocked'
  const basicCardText = capabilities.basicPending ? '数据更新中' : capabilities.basicReady ? '已就绪' : '尚未就绪'

  const hackCardState = !capabilities.hackSupported
    ? 'neutral'
    : capabilities.hackEnabled && capabilities.hackReady
      ? 'ready'
      : capabilities.hackEnabled && !capabilities.hackReady
        ? 'warning'
        : capabilities.hackReady
          ? 'info'
          : 'neutral'
  const hackCardText = !capabilities.hackSupported
    ? '不支持'
    : capabilities.hackEnabled && capabilities.hackReady
      ? '已启用'
      : capabilities.hackEnabled && !capabilities.hackReady
        ? '待重新验证'
        : capabilities.hackReady
          ? '可启用'
          : '尚未就绪'

  const summarySentence = !capabilities.basicReady
    ? capabilities.basicPending
      ? '正式测试数据正在安全切换，完成后即可恢复提交与评测。'
      : '基础配置尚未完成，请先补齐下方基础配置中的待处理项。'
    : capabilities.hackEnabled && capabilities.hackReady
      ? '当前题目已就绪，支持普通提交评测、作业、比赛，以及 Hack 与数据贡献。'
      : capabilities.hackEnabled && !capabilities.hackReady
        ? '当前题目可正常提交和评测；高级能力已启用，请补充完成验证以获得完整 Hack 保障。'
        : capabilities.hackReady
          ? '当前题目可以正常提交和评测，高级配置已就绪，可在下方一键同时启用 Hack 与数据贡献。'
          : '当前题目可以正常提交和评测，高级能力（Hack 与数据贡献）暂未启用。'

  const toggleHack = async () => {
    if (hackToggling) return
    const nextEnabled = !capabilities.hackEnabled
    setHackToggling(true)
    try {
      const result = await saveProblemHackConfig(problemId, {
        enabled: nextEnabled,
        expectedRevision: layers.advanced.hackConfigRevision,
        standardSource: '',
        validatorSource: '',
        classifierSource: '',
        standardProgramVersionId: layers.advanced.programs.standardVersionId,
        validatorProgramVersionId: layers.advanced.programs.validatorVersionId,
        classifierProgramVersionId: layers.advanced.programs.classifierVersionId,
      })
      if (!result.ok) {
        toast.error(result.error.userMessage || (nextEnabled ? '启用高级能力失败' : '停用高级能力失败'))
        return
      }
      toast.success(nextEnabled ? '高级能力（Hack 与数据贡献）已启用' : '高级能力（Hack 与数据贡献）已停用')
      await load()
    } catch (cause) {
      toast.error(publicErrorMessage(cause, nextEnabled ? '启用高级能力失败' : '停用高级能力失败'))
    } finally {
      setHackToggling(false)
    }
  }

  const triggerReleaseQuality = async (modeOverride?: 'basic' | 'advanced') => {
    if (qualityTriggering || releaseQuality.running) return
    const targetMode = modeOverride ?? activeQualityMode
    setQualityTriggering(true)
    try {
      const result = await runProblemReleaseQualityCheck(problemId, targetMode)
      if (!result.ok) {
        toast.error(result.error.userMessage || '发布前质量检查触发失败')
        return
      }
      setSelectedQualityMode(result.data.mode)
      toast.success(`已提交${result.data.mode === 'advanced' ? '高级' : '基础'}质量检查到评测机执行，页面将自动刷新进度`)
      await load(true)
      requestAnimationFrame(() => qualityRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }))
    } catch (cause) {
      toast.error(publicErrorMessage(cause, '发布前质量检查触发失败'))
    } finally {
      setQualityTriggering(false)
    }
  }

  const handleOperation = (operation: string) => {
    if (operation === 'verify_formal_data') {
      void triggerReleaseQuality('advanced')
    }
  }

  const busyOp = (qualityTriggering || releaseQuality.running) ? 'verify_formal_data' : hackToggling ? 'toggle_hack' : null
  const canStartSelectedQuality = activeQualityMode === 'advanced'
    ? releaseQuality.canTriggerAdvanced
    : releaseQuality.canTriggerBasic

  return (
    <div className={styles.workbench}>
      <section className={styles.heroCard} aria-label="能力总览">
        <div className={styles.heroHeader}>
          <div>
            <h2>{isPersonal ? '检查与启用' : '检查与发布'}</h2>
            <p className={styles.heroSummary}>{summarySentence}</p>
          </div>
          <Button variant="outline" size="sm" icon={<RefreshCw size={15} />} disabled={loading} onClick={() => void load()}>
            {loading ? '检查中…' : '重新检查'}
          </Button>
        </div>

        <div className={styles.capabilityGrid}>
          <div className={styles.capabilityBox} data-tone={basicCardState}>
            <span className={styles.capabilityLabel}>基础评测</span>
            <strong className={styles.capabilityValue}>{basicCardText}</strong>
            <span className={styles.capabilityHint}>
              {capabilities.basicReady ? '支持普通提交、作业、训练与比赛' : `已完成 ${layers.basic.passedCount}/${layers.basic.totalCount} 项基础配置`}
            </span>
          </div>
          <div className={styles.capabilityBox} data-tone={hackCardState}>
            <span className={styles.capabilityLabel}>高级能力（Hack 与数据贡献）</span>
            <strong className={styles.capabilityValue}>{hackCardText}</strong>
            <span className={styles.capabilityHint}>
              {!capabilities.hackSupported
                ? '仅传统题支持 Hack 与数据贡献'
                : capabilities.hackEnabled
                  ? '已同时开放 Hack 反例验证与候选数据贡献'
                  : `已完成 ${layers.advanced.passedCount}/${layers.advanced.totalCount} 项高级配置`}
            </span>
          </div>
          <div className={styles.capabilityBox} data-tone={qualityCardState}>
            <span className={styles.capabilityLabel}>发布前质量检查</span>
            <strong className={styles.capabilityValue}>{qualityBadge.text}</strong>
            <span className={styles.capabilityHint}>
              {releaseQuality.running
                ? '正在独立评测机执行 6 步自动检查…'
                : releaseQuality.report
                  ? `${releaseQuality.mode === 'advanced' ? '高级检查' : '基础检查'} · ${releaseQuality.report.passedStages}/${releaseQuality.report.executedStages} 阶段通过`
                  : '一键在评测机校验数据、标程与检查程序'}
            </span>
          </div>
        </div>

        {layers.basic.runtimeStatus.message && (
          <div className={styles.runtimeNotice} role="status">
            <Clock size={15} aria-hidden="true" />
            <span>{layers.basic.runtimeStatus.message}</span>
          </div>
        )}
        {error && <p role="alert" className={styles.errorText}>{error}</p>}
      </section>

      <section className={styles.layerCard} aria-label="基础配置">
        <header className={styles.layerHeader}>
          <h3>基础配置</h3>
          <span className={styles.progressPill} data-complete={layers.basic.passedCount === layers.basic.totalCount}>
            {layers.basic.passedCount}/{layers.basic.totalCount} 项通过
          </span>
        </header>
        <ul className={styles.checkList}>
          {layers.basic.checks.map(item => (
            <CheckListRow
              key={item.code}
              item={item}
              hrefPrefix={hrefPrefix}
              onOperation={handleOperation}
              busyOperation={busyOp}
            />
          ))}
        </ul>
      </section>

      <section className={styles.layerCard} aria-label="高级配置">
        <header className={styles.layerHeader}>
          <div>
            <h3>高级配置</h3>
            <p>数据生成程序为可选项，其余项通过后可启用高级能力。</p>
          </div>
          <span className={styles.progressPill} data-complete={layers.advanced.applicable && layers.advanced.passedCount === layers.advanced.totalCount}>
            {layers.advanced.applicable ? `${layers.advanced.passedCount}/${layers.advanced.totalCount} 项通过` : '当前题型不适用'}
          </span>
        </header>
        <ul className={styles.checkList}>
          {layers.advanced.checks.map(item => (
            <CheckListRow
              key={item.code}
              item={item}
              hrefPrefix={hrefPrefix}
              onOperation={handleOperation}
              busyOperation={busyOp}
            />
          ))}
        </ul>

        <div className={styles.layerFooter}>
          {(!capabilities.hackSupported || (!capabilities.hackEnabled && !capabilities.canEnableHack)) && (
            <span className={styles.footerStatus}>
              {!capabilities.hackSupported
                ? '当前题型不支持 Hack 与数据贡献'
                : '请先完成上方全部必填配置项后再启用'}
            </span>
          )}
          {capabilities.hackSupported && (
            <div className={styles.publishActions}>
              <Button
                type="button"
                variant={capabilities.hackEnabled ? 'outline' : 'primary'}
                size="sm"
                loading={hackToggling}
                disabled={hackToggling || (!capabilities.hackEnabled && !capabilities.canEnableHack)}
                onClick={() => void toggleHack()}
              >
                {capabilities.hackEnabled ? '停用高级能力' : '启用高级能力'}
              </Button>
            </div>
          )}
        </div>
      </section>

      <section ref={qualityRef} className={styles.layerCard} aria-label="发布前质量检查">
        <header className={styles.layerHeader}>
          <h3>发布前质量检查</h3>
          <StatusBadge variant={qualityBadge.variant}>{qualityBadge.text}</StatusBadge>
        </header>

        <div className={styles.qualityScopeBar}>
          <div className={styles.qualityScopeItem}>
            <span>正式测试数据</span>
            <strong>当前版本（{releaseQuality.caseCount} 个测试点）</strong>
          </div>
          <div className={styles.qualityScopeItem}>
            <span>评测方式</span>
            <strong>{releaseQuality.judgeMode.toUpperCase()}</strong>
          </div>
          <label className={styles.qualityScopeSelect}>
            <span>检查模式</span>
            <Select
              aria-label="发布前质量检查模式"
              value={activeQualityMode}
              disabled={releaseQuality.running || qualityTriggering}
              onChange={event => setSelectedQualityMode(event.target.value as 'basic' | 'advanced')}
            >
              <option value="basic">基础质量检查（不要求标程与输入检查）</option>
              <option value="advanced">高级质量检查（含标程与输入检查全量核验）</option>
            </Select>
          </label>
        </div>

        <ol className={styles.pipelineList}>
          {releaseQuality.stages.filter(stage => stage.code !== 'quality_report').map(stage => {
            const badge = qualityStageBadge(stage.status)
            return (
              <li key={stage.code} className={styles.pipelineStep} data-status={stage.status}>
                <span className={styles.stepIndex}>{String(stage.step).padStart(2, '0')}</span>
                <div className={styles.stepBody}>
                  <div className={styles.stepTitleRow}>
                    <span className={styles.stepName}>{stage.name}</span>
                    <span className={styles.stepDesc}>{stage.description}</span>
                  </div>
                  <span className={styles.stepSummary}>{stage.summary}</span>
                </div>
                <StatusBadge variant={badge.variant}>{badge.text}</StatusBadge>
              </li>
            )
          })}
        </ol>

        <div className={styles.layerFooter}>
          <span className={styles.footerStatus}>
            <Server size={14} className={styles.inlineIcon} aria-hidden="true" />
            {releaseQuality.running
              ? '质量检查执行中…'
              : !releaseQuality.canTriggerBasic
                ? '请先完成上方 5 项基础配置后，再发起发布前质量检查。'
                : activeQualityMode === 'advanced' && !releaseQuality.canTriggerAdvanced
                  ? '高级检查需先启用标准答案与输入检查程序（OI 题需启用子任务判定程序），或切换为基础检查。'
                  : '检查期间正式数据将暂时锁定。'}
          </span>
          <Button
            type="button"
            variant="primary"
            size="sm"
            icon={<Play size={14} />}
            loading={qualityTriggering || releaseQuality.running}
            disabled={qualityTriggering || releaseQuality.running || !canStartSelectedQuality}
            onClick={() => void triggerReleaseQuality()}
          >
            {releaseQuality.running
              ? '评测机检查中…'
              : releaseQuality.status === 'not_started'
                ? '开始质量检查'
                : '重新执行质量检查'}
          </Button>
        </div>

        {releaseQuality.failures.length > 0 && (
          <div className={styles.failureBox}>
            <strong className={styles.failureHeading}>失败详情（共 {releaseQuality.failures.length} 项）</strong>
            <ul className={styles.failureList}>
              {releaseQuality.failures.map((item, idx) => (
                <li key={`${item.stageCode}-${item.caseIndex ?? idx}-${item.inputName ?? ''}`} className={styles.failureItem}>
                  <div className={styles.failureContent}>
                    <div className={styles.failureTitle}>
                      <span>{item.title}</span>
                      {item.inputName && <code className={styles.failureFile}>{item.inputName}</code>}
                      {item.outputName && <code className={styles.failureFile}>{item.outputName}</code>}
                      {item.timeMs != null && <span className={styles.failureMeta}>{item.timeMs} ms</span>}
                    </div>
                    <p className={styles.failureDetail}>{item.detail}</p>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setSelectedFailure(item)}
                  >
                    <span>{item.inputName || item.outputName ? '查看测试点详情' : '查看详情'}</span>
                    <ChevronRight size={14} aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section className={styles.layerCard} aria-label={isPersonal ? '个人题目启用' : '发布状态'}>
        <header className={styles.layerHeader}>
          <div>
            <h3>{isPersonal ? '个人题目启用' : '发布状态'}</h3>
            <p>
              {isPersonal
                ? '个人题目仅自己可见，基础配置通过后即可启用练习。'
                : isPlatform
                  ? '发布状态决定题目是否正式启用（不自动改变可见范围）。通过上方「发布前质量检查」后即可正式发布。'
                  : '基础配置通过后即可在本组织内发布用于作业、训练与比赛；如需进入平台公开题库，请提交平台收录。'}
            </p>
          </div>
          <StatusBadge variant={statusInfo.variant}>{statusInfo.text}</StatusBadge>
        </header>

        {(() => {
          const publishNotice = isPlatform && effectiveStatus !== 'published' && !releaseQualityPassed
            ? releaseQuality.running
              ? '发布前质量检查执行中，完成后即可发布'
              : releaseQuality.stale
                ? '数据或程序已更新，请重新通过上方「发布前质量检查」后再发布'
                : '请先通过上方「发布前质量检查」后再发布'
            : null
          if (!publishNotice && !(isPlatform && layers.platformPublish.admissionId) && !canPublish) return null
          return (
            <div className={styles.layerFooter}>
              {(publishNotice || (isPlatform && layers.platformPublish.admissionId)) && (
                <div className={styles.publishMeta}>
                  {publishNotice && <span>{publishNotice}</span>}
                  {isPlatform && layers.platformPublish.admissionId && (
                    <Link className={styles.rowActionLink} href={`/platform-admin/platform-admissions?admission=${encodeURIComponent(layers.platformPublish.admissionId)}`}>
                      <span>查看收录申请</span>
                      <ChevronRight size={14} aria-hidden="true" />
                    </Link>
                  )}
                </div>
              )}
              {canPublish && (
                <div className={styles.publishActions}>
                  {(isPersonal ? effectiveStatus === 'draft' : effectiveStatus !== 'published') && onPublish && (
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      disabled={publicationSaving || (isPlatform && !layers.platformPublish.canPublish)}
                      onClick={onPublish}
                    >
                      {isPersonal ? '启用个人题目' : '发布题目内容'}
                    </Button>
                  )}
                  {((isPersonal && effectiveStatus === 'active') || (!isPersonal && effectiveStatus === 'published')) && onRequestUnpublish && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={publicationSaving}
                      onClick={onRequestUnpublish}
                    >
                      {isPersonal ? '取消启用' : '撤回发布'}
                    </Button>
                  )}
                </div>
              )}
            </div>
          )
        })()}
      </section>

      {!isPlatform && (() => {
        const admission = data.sections.admission.admission
        const admissionStatus = admission?.status || 'NOT_APPLIED'
        const admissionBadge = platformAdmissionStatusPresentation(admissionStatus)
        const isActive = ['SUBMITTED', 'REVIEWING', 'QUALIFYING'].includes(admissionStatus)
        const isNeedsWork = admissionStatus === 'NEEDS_WORK'
        const isApproved = admissionStatus === 'APPROVED'
        const canReapply = admissionStatus === 'REJECTED' || admissionStatus === 'WITHDRAWN'
        return (
          <section className={styles.layerCard} aria-label="平台题库收录">
            <header className={styles.layerHeader}>
              <div>
                <h3>平台题库收录</h3>
                <p>
                  {isApproved
                    ? '本题已复制收录为独立平台题目，原题目可继续在当前题库独立维护。'
                    : isNeedsWork
                      ? `审核退回：${admission?.reviewNote || '请按意见补充后重新提交。'}`
                      : admissionStatus === 'REJECTED'
                        ? `未通过原因：${admission?.reviewNote || '本次收录申请未通过，可修改后重新申请。'}`
                        : isActive
                          ? '收录申请正在平台审核流程中，审核通过后将独立复制收录至平台题库。'
                          : '将这道题提交至平台题库审核。审核通过后将作为独立平台题目收录，原题目不受影响。'}
                </p>
              </div>
              <StatusBadge variant={admissionBadge.variant}>{admissionBadge.label}</StatusBadge>
            </header>

            <div className={styles.layerFooter}>
              <div className={styles.publishMeta}>
                {isApproved && admission?.approvedProblem && (
                  <span>
                    平台题目：{admission.approvedProblem.platform} {admission.approvedProblem.problemId}（{admission.approvedProblem.visibility === 'public' ? '公开题库' : '仅授权使用'}）
                  </span>
                )}
              </div>
              <div className={styles.publishActions}>
                {!admission && (
                  <Button type="button" variant="primary" size="sm" onClick={() => setAdmissionModalMode('apply')}>
                    申请收录至平台题库
                  </Button>
                )}
                {isNeedsWork && (
                  <>
                    <Button type="button" variant="outline" size="sm" onClick={() => setAdmissionModalMode('detail')}>
                      查看申请
                    </Button>
                    <Button type="button" variant="primary" size="sm" onClick={() => setAdmissionModalMode('resubmit')}>
                      修改并重新提交
                    </Button>
                  </>
                )}
                {isActive && (
                  <Button type="button" variant="outline" size="sm" onClick={() => setAdmissionModalMode('detail')}>
                    查看申请
                  </Button>
                )}
                {isApproved && (
                  <Button type="button" variant="outline" size="sm" onClick={() => setAdmissionModalMode('detail')}>
                    查看收录记录
                  </Button>
                )}
                {canReapply && (
                  <>
                    <Button type="button" variant="outline" size="sm" onClick={() => setAdmissionModalMode('detail')}>
                      查看原因
                    </Button>
                    <Button type="button" variant="primary" size="sm" onClick={() => setAdmissionModalMode('apply')}>
                      重新申请
                    </Button>
                  </>
                )}
              </div>
            </div>
          </section>
        )
      })()}

      {isPlatform && data.provenance && (
        <section className={styles.layerCard} aria-label="题目来源追溯">
          <header className={styles.layerHeader}>
            <div>
              <h3>来源追溯</h3>
              <p>该平台题目通过平台题库收录审核独立复制生成。</p>
            </div>
            <Link className={styles.rowActionLink} href={`/platform-admin/platform-admissions?admission=${encodeURIComponent(data.provenance.admissionId)}`}>
              <span>查看收录申请</span>
              <ChevronRight size={14} aria-hidden="true" />
            </Link>
          </header>
          <dl className={styles.provenanceGrid}>
            <div>
              <dt>来源题库</dt>
              <dd>{data.provenance.sourceLibraryScope === 'personal' ? '个人题库' : (data.provenance.organizationName ? `组织题库 · ${data.provenance.organizationName}` : '组织题库')}</dd>
            </div>
            <div>
              <dt>申请人</dt>
              <dd>{data.provenance.applicantName || '-'}</dd>
            </div>
            {data.provenance.authorName && (
              <div>
                <dt>历史署名</dt>
                <dd>{data.provenance.authorName}{data.provenance.contributors ? `（${data.provenance.contributors}）` : ''}</dd>
              </div>
            )}
            <div>
              <dt>收录时间</dt>
              <dd>{data.provenance.approvedAt ? new Date(data.provenance.approvedAt).toLocaleString('zh-CN') : '-'}</dd>
            </div>
          </dl>
        </section>
      )}

      {isPlatform && (
        <section className={styles.layerCard} aria-label="可见范围">
          <header className={styles.layerHeader}>
            <div>
              <h3>可见范围</h3>
              <p>{visibilityInfo.detail}</p>
            </div>
            <StatusBadge variant={visibilityInfo.variant}>{visibilityInfo.text}</StatusBadge>
          </header>

          {canManageVisibility && (
            <div className={styles.layerFooter}>
              <div className={styles.publishActions}>
                {effectiveVisibility === 'private' ? (
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    loading={visibilitySaving}
                    disabled={visibilitySaving || (effectiveStatus === 'published' && !releaseQualityPassed)}
                    onClick={() => setPendingVisibilityTarget('public')}
                  >
                    设为公开题库
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    loading={visibilitySaving}
                    disabled={visibilitySaving}
                    onClick={() => setPendingVisibilityTarget('private')}
                  >
                    设为仅授权使用
                  </Button>
                )}
              </div>
            </div>
          )}

          {canManageVisibility && effectiveVisibility === 'private' && (
            <div className={styles.grantsSection}>
              <div className={styles.grantsHeader}>
                <ShieldCheck size={16} aria-hidden="true" />
                <strong>已授权使用的组织</strong>
                <span className={styles.checkMuted}>
                  仅以下组织内具备建题权限的教师可在平台题库搜索和引用本题；普通用户与未授权组织不可见。
                </span>
              </div>
              {grantsLoading && !grantsData ? (
                <p className={styles.checkMuted}>正在加载组织授权列表…</p>
              ) : (
                <>
                  {grantsData && grantsData.grants.length > 0 ? (
                    <ul className={styles.grantList}>
                      {grantsData.grants.map(grant => (
                        <li key={grant.id} className={styles.grantItem}>
                          <div>
                            <span className={styles.grantOrgName}>{grant.organizationName}</span>
                            {grant.note && <span className={styles.grantNote}> · {grant.note}</span>}
                          </div>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            icon={<Trash2 size={14} />}
                            disabled={grantBusy}
                            onClick={() => void handleRevokeOrg(grant.organizationId, grant.organizationName)}
                          >
                            移除授权
                          </Button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className={styles.checkMuted}>暂未授权任何外部组织（当前仅平台管理员可见和使用）。</p>
                  )}
                  {grantsData && grantsData.availableOrganizations.length > 0 && (
                    <div className={styles.grantForm}>
                      <Select
                        aria-label="选择要授权的组织"
                        value={selectedOrgId}
                        disabled={grantBusy}
                        onChange={event => setSelectedOrgId(event.target.value)}
                      >
                        <option value="">选择组织添加授权…</option>
                        {grantsData.availableOrganizations.map(org => (
                          <option key={org.id} value={String(org.id)}>{org.name}</option>
                        ))}
                      </Select>
                      <Input
                        aria-label="授权备注"
                        value={grantNote}
                        disabled={grantBusy}
                        maxLength={120}
                        placeholder="备注（可选，例如：联考使用）"
                        onChange={event => setGrantNote(event.target.value)}
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        loading={grantBusy}
                        disabled={grantBusy || !selectedOrgId}
                        onClick={() => void handleGrantOrg()}
                      >
                        添加组织授权
                      </Button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </section>
      )}

      <ConfirmModal
        isOpen={pendingVisibilityTarget !== null}
        onClose={() => { if (!visibilitySaving) setPendingVisibilityTarget(null) }}
        onConfirm={() => void confirmVisibilitySwitch()}
        title={pendingVisibilityTarget === 'public' ? '确认设为公开题库？' : '确认设为仅授权使用？'}
        message={
          pendingVisibilityTarget === 'public'
            ? '设为公开题库后，题目将在平台公开题库中展示，符合平台访问政策的用户可以搜索和发现。'
            : '修改后，题目将从平台公开题库中移除，但不会撤回发布，也不会自动取消已有作业、训练和比赛中的题目引用。'
        }
        confirmText={pendingVisibilityTarget === 'public' ? '确认公开' : '确认设为仅授权使用'}
      />

      {!isPlatform && (
        <PlatformAdmissionDialog
          isOpen={admissionModalMode !== null}
          mode={admissionModalMode || 'apply'}
          problemId={problemId}
          admissionId={data.sections.admission.admission?.id ?? null}
          hrefPrefix={hrefPrefix}
          onClose={() => setAdmissionModalMode(null)}
          onCompleted={() => void load(true)}
        />
      )}

      <QualityFailureDetailDialog
        isOpen={selectedFailure !== null}
        problemId={problemId}
        failure={selectedFailure}
        hrefPrefix={hrefPrefix}
        onClose={() => setSelectedFailure(null)}
      />
    </div>
  )
}
