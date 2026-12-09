'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { AlertCircle, CheckCircle2, ChevronRight, Clock, MinusCircle, Play, RefreshCw, Server } from 'lucide-react'
import type { EndpointData, ProblemContracts } from '@oi-manager/contracts'
import { Button } from '@/components/ui/Button'
import { Select, Textarea } from '@/components/ui/FormControls'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { useToast } from '@/components/ui/Toast'
import { publicErrorMessage } from '@/lib/humanErrors'
import { saveProblemHackConfig } from '../api/problemHackConfigApi'
import {
  getProblemReleaseWorkbench,
  runProblemReleaseQualityCheck,
  verifyPlatformProblemQualification,
} from '../api/problemJudgeSettingsApi'
import styles from './ProblemReleaseWorkbench.module.css'

type Workbench = EndpointData<typeof ProblemContracts.getReleaseWorkbench>
type Check = Workbench['layers']['basic']['checks'][number]
type QualityStage = Workbench['releaseQuality']['stages'][number]

type Props = {
  problemId: string
  active?: boolean
  libraryScope?: 'platform' | 'organization' | 'personal'
  problemStatus?: string
  canPublish?: boolean
  publicationSaving?: boolean
  onPublish?: () => void
  onRequestUnpublish?: () => void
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

function qualificationLabel(status: string | null): { text: string; variant: 'success' | 'error' | 'warning' | 'info' | 'neutral' } {
  if (status === 'qualified') return { text: '已通过', variant: 'success' }
  if (status === 'checking') return { text: '检查中', variant: 'info' }
  if (status === 'stale') return { text: '需重新检查', variant: 'warning' }
  if (status === 'rejected') return { text: '未通过', variant: 'error' }
  return { text: '尚未检查', variant: 'neutral' }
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
  if (status === 'stale') return { text: '报告已过期', variant: 'warning' }
  return { text: '尚未检查', variant: 'neutral' }
}

function problemStatusLabel(status: string, isPersonal: boolean): { text: string; variant: 'success' | 'neutral' | 'warning' } {
  if (isPersonal) {
    if (status === 'active') return { text: '已启用', variant: 'success' }
    if (status === 'archived') return { text: '已停用', variant: 'warning' }
    return { text: '草稿', variant: 'neutral' }
  }
  if (status === 'published') return { text: '已发布', variant: 'success' }
  if (status === 'archived') return { text: '已归档', variant: 'warning' }
  return { text: '尚未发布', variant: 'neutral' }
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
  canPublish = false,
  publicationSaving = false,
  onPublish,
  onRequestUnpublish,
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
  const [qualificationBusy, setQualificationBusy] = useState(false)
  const [probeOpen, setProbeOpen] = useState(false)
  const [probe, setProbe] = useState({
    validInput: '',
    invalidInput: '',
    wrongSource: '',
    wrongLanguage: 'cpp17' as 'cpp14' | 'cpp17' | 'python3',
  })
  const probeRef = useRef<HTMLDivElement | null>(null)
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

  useEffect(() => {
    if (active) void load()
  }, [active, load])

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

  const { capabilities, layers, sections, overview, releaseQuality } = data
  const effectiveScope = libraryScope ?? (data.problem.libraryScope === 'personal' ? 'personal' : data.problem.libraryScope === 'platform' ? 'platform' : 'organization')
  const isPersonal = effectiveScope === 'personal'
  const isPlatform = effectiveScope === 'platform'
  const effectiveStatus = problemStatus ?? data.problem.status
  const statusInfo = problemStatusLabel(effectiveStatus, isPersonal)
  const qualInfo = qualificationLabel(layers.platformPublish.qualificationStatus)
  const qualityBadge = qualityOverallBadge(releaseQuality.status)
  const activeQualityMode: 'basic' | 'advanced' = selectedQualityMode ?? releaseQuality.recommendedMode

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

  const verifyQualification = async () => {
    if (qualificationBusy) return
    setQualificationBusy(true)
    try {
      const hasProbe = Boolean(probe.validInput.trim() && probe.invalidInput.trim() && probe.wrongSource.trim())
      const result = await verifyPlatformProblemQualification(
        problemId,
        layers.platformPublish.qualificationRevision,
        hasProbe ? probe : undefined,
      )
      if (!result.ok) {
        toast.error(result.error.userMessage || '资格检查失败')
        return
      }
      if (result.data.status === 'qualified') toast.success('平台收录资格检查已通过')
      else if (result.data.status === 'checking') toast.success('验证任务已提交，完成后请重新检查')
      else toast.error('平台收录资格尚未通过，请查看具体未满足项')
      await load()
    } catch (cause) {
      toast.error(publicErrorMessage(cause, '资格检查失败'))
    } finally {
      setQualificationBusy(false)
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
    if (operation === 'open_hack_probe') {
      setProbeOpen(true)
      requestAnimationFrame(() => probeRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }))
      return
    }
    if (operation === 'verify_formal_data') {
      void triggerReleaseQuality('advanced')
      return
    }
    if (operation === 'verify_qualification') {
      void verifyQualification()
    }
  }

  const busyOp = qualificationBusy ? 'verify_qualification' : (qualityTriggering || releaseQuality.running) ? 'verify_formal_data' : hackToggling ? 'toggle_hack' : null
  const failedQualChecks = (sections.admission.qualification?.checks || []).filter(item => !item.passed)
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
          <div>
            <h3>基础配置</h3>
            <p>满足正常提交与评测所需的基本条件，通过后即可用于练习、作业和比赛。</p>
          </div>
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
            <p>完成高级配置后，可同时启用 Hack 反例验证与候选数据贡献能力（数据生成程序为可选项）。</p>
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
          <span className={styles.footerStatus}>
            {!capabilities.hackSupported
              ? '当前题型不支持 Hack 与数据贡献'
              : capabilities.hackEnabled
                ? (capabilities.hackReady ? '高级能力已启用（同时开放 Hack 与数据贡献）' : '高级能力已启用（同时开放 Hack 与数据贡献），部分验证证据尚未通过或已过期')
                : capabilities.canEnableHack
                  ? '基础配置与核心程序已就绪，启用后将同时开放 Hack 与数据贡献（系统自动维护增强数据）'
                  : data.problem.judgeMode === 'oi'
                    ? '高级能力当前不可启用，请先完成基础配置、STD、Validator、Classifier 与子任务分组规则'
                    : '高级能力当前不可启用，请先完成基础配置、标准程序（STD）与输入检查程序（Validator）'}
          </span>
          {capabilities.hackSupported && (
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
          )}
        </div>

        {isPlatform && (
          <div ref={probeRef} className={styles.probeWrap}>
            <details open={probeOpen} onToggle={event => setProbeOpen((event.currentTarget as HTMLDetailsElement).open)}>
              <summary className={styles.probeSummary}>Hack 运行验证用例（反例探针）</summary>
              <div className={styles.probeBody}>
                <p className={styles.probeHint}>
                  用于端到端验证：合法反例应使已知错误程序失败；非法输入应被 Validator 拒绝；STD 在原有数据上保持通过。验证用例不会被采用为正式数据。
                </p>
                <div className={styles.probeGrid}>
                  <label className={styles.probeField}>
                    <span>合法反例输入</span>
                    <Textarea value={probe.validInput} onChange={event => setProbe(curr => ({ ...curr, validInput: event.target.value }))} rows={3} placeholder="能卡掉下方错误程序的合法输入" />
                  </label>
                  <label className={styles.probeField}>
                    <span>非法输入</span>
                    <Textarea value={probe.invalidInput} onChange={event => setProbe(curr => ({ ...curr, invalidInput: event.target.value }))} rows={3} placeholder="应被 Validator 拒绝的越界或格式错误输入" />
                  </label>
                </div>
                <label className={styles.probeField}>
                  <span>错误程序语言</span>
                  <Select value={probe.wrongLanguage} onChange={event => setProbe(curr => ({ ...curr, wrongLanguage: event.target.value as typeof probe.wrongLanguage }))}>
                    <option value="cpp17">C++17</option>
                    <option value="cpp14">C++14</option>
                    <option value="python3">Python 3</option>
                  </Select>
                </label>
                <label className={styles.probeField}>
                  <span>已知错误程序</span>
                  <Textarea value={probe.wrongSource} onChange={event => setProbe(curr => ({ ...curr, wrongSource: event.target.value }))} rows={6} placeholder="粘贴一份会在合法反例输入上出错的程序源码" />
                </label>
                <div className={styles.probeActions}>
                  <Button type="button" variant="outline" size="sm" loading={qualificationBusy} disabled={qualificationBusy || loading} onClick={() => void verifyQualification()}>
                    {qualificationBusy ? '提交检查中…' : '提交并检查 Hack 验证与发布资格'}
                  </Button>
                </div>
              </div>
            </details>
          </div>
        )}
      </section>

      <section ref={qualityRef} className={styles.layerCard} aria-label="发布前质量检查">
        <header className={styles.layerHeader}>
          <div>
            <h3>发布前质量检查</h3>
            <p>一键提交至独立评测机自动执行 6 步质量流水线，验证正式数据、标程与检查程序无明显问题。</p>
          </div>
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
              <option value="basic">基础质量检查（不要求 STD / Validator）</option>
              <option value="advanced">高级质量检查（含 Validator 与 STD 全量核验）</option>
            </Select>
          </label>
        </div>

        <ol className={styles.pipelineList}>
          {releaseQuality.stages.map(stage => {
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
              ? '评测机正在沙箱中执行检查，完成后将自动生成报告…'
              : !releaseQuality.canTriggerBasic
                ? '请先完成上方 5 项基础配置后，再发起发布前质量检查。'
                : activeQualityMode === 'advanced' && !releaseQuality.canTriggerAdvanced
                  ? '高级质量检查需先配置并启用 STD 与 Validator（OI 题需配置 Classifier），或可切换为「基础质量检查」。'
                  : '程序编译与测试数据核验均在独立评测机执行，检查期间正式数据版本会被锁定。'}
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

        {releaseQuality.report && (
          <div className={styles.reportCard} data-tone={qualityCardState}>
            <div className={styles.reportHeader}>
              <div>
                <h4>质量检查报告</h4>
                <p className={styles.reportSub}>
                  {releaseQuality.checkedAt ? `检查时间：${new Date(releaseQuality.checkedAt).toLocaleString('zh-CN')}` : ''}
                  {releaseQuality.judgeId ? ` · 执行评测机：${releaseQuality.judgeId}` : ''}
                  {` · 资产指纹：${releaseQuality.assetFingerprint.slice(0, 12)}`}
                </p>
              </div>
              <StatusBadge variant={qualityBadge.variant}>{qualityBadge.text}</StatusBadge>
            </div>

            <div className={styles.reportMetrics}>
              <div className={styles.reportMetric}>
                <span>检查阶段</span>
                <strong>{releaseQuality.report.executedStages}</strong>
              </div>
              <div className={styles.reportMetric} data-tone="passed">
                <span>通过</span>
                <strong>{releaseQuality.report.passedStages}</strong>
              </div>
              <div className={styles.reportMetric} data-tone={releaseQuality.report.failedStages > 0 ? 'failed' : 'neutral'}>
                <span>失败</span>
                <strong>{releaseQuality.report.failedStages}</strong>
              </div>
            </div>

            <p className={styles.reportConsistency}>{releaseQuality.report.stdConsistencyNote}</p>

            {releaseQuality.failures.length > 0 && (
              <div className={styles.failureBox}>
                <strong className={styles.failureHeading}>失败详情（共 {releaseQuality.failures.length} 项）</strong>
                <ul className={styles.failureList}>
                  {releaseQuality.failures.map((item, idx) => {
                    const href = item.actionHref.replace(/^\/problems\//, `${hrefPrefix}/problems/`)
                    return (
                      <li key={`${item.stageCode}-${item.caseIndex ?? idx}`} className={styles.failureItem}>
                        <div className={styles.failureContent}>
                          <div className={styles.failureTitle}>
                            <span>{item.title}</span>
                            {item.inputName && <code className={styles.failureFile}>{item.inputName}</code>}
                            {item.timeMs != null && <span className={styles.failureMeta}>{item.timeMs} ms</span>}
                          </div>
                          <p className={styles.failureDetail}>{item.detail}</p>
                        </div>
                        <Link className={styles.rowActionLink} href={href}>
                          <span>{item.actionLabel}</span>
                          <ChevronRight size={14} aria-hidden="true" />
                        </Link>
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}

            <p className={styles.reportVerdict} data-allow={releaseQuality.report.allowPublish}>
              {releaseQuality.report.summary}
            </p>
          </div>
        )}
      </section>

      <section className={styles.layerCard} aria-label={isPersonal ? '个人题目启用' : isPlatform ? '平台题库发布' : '题目发布'}>
        <header className={styles.layerHeader}>
          <div>
            <h3>{isPersonal ? '个人题目启用' : isPlatform ? '平台题库发布' : '组织题库发布'}</h3>
            <p>
              {isPersonal
                ? '个人题目仅自己可见，基础配置通过后即可启用练习。'
                : isPlatform
                  ? '根据平台公开题库的收录标准进行资格检查与正式发布。'
                  : '基础配置通过后即可在本组织内发布用于作业、训练与比赛；如需进入平台公开题库，请通过平台收录审核。'}
            </p>
          </div>
          <StatusBadge variant={statusInfo.variant}>{statusInfo.text}</StatusBadge>
        </header>

        {isPlatform && (
          <>
            <ul className={styles.checkList}>
              <li className={styles.checkItem}>
                <div className={styles.checkLead}>
                  <CheckIcon status={layers.platformPublish.qualificationStatus === 'qualified' ? 'passed' : layers.platformPublish.qualificationStatus === 'checking' ? 'checking' : layers.platformPublish.qualificationStatus === 'stale' ? 'evidence_expired' : layers.platformPublish.qualificationStatus === 'rejected' ? 'failed' : 'pending'} />
                  <div className={styles.checkCopy}>
                    <span className={styles.checkName}>平台收录资格</span>
                    <span className={styles.checkMuted}>要求基础配置、高级配置及真实 Hack 验证全部满足平台标准</span>
                  </div>
                </div>
                <div className={styles.checkRight}>
                  <StatusBadge variant={qualInfo.variant}>{qualInfo.text}</StatusBadge>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    loading={qualificationBusy}
                    disabled={qualificationBusy || loading}
                    onClick={() => void verifyQualification()}
                  >
                    {qualificationBusy ? '检查中…' : '检查发布资格'}
                  </Button>
                </div>
              </li>
            </ul>
            {failedQualChecks.length > 0 && (
              <div className={styles.qualDetails}>
                <strong>最近一次资格检查未满足项：</strong>
                <ul>
                  {failedQualChecks.map(item => <li key={item.code}>{item.message}</li>)}
                </ul>
              </div>
            )}
          </>
        )}

        <div className={styles.layerFooter}>
          <div className={styles.publishMeta}>
            <span>当前状态：{statusInfo.text}</span>
            {layers.platformPublish.admissionId && (
              <Link className={styles.rowActionLink} href={`/platform-admin/platform-admissions?admission=${encodeURIComponent(layers.platformPublish.admissionId)}`}>
                <span>打开平台收录中心</span>
                <ChevronRight size={14} aria-hidden="true" />
              </Link>
            )}
          </div>
          {canPublish && (
            <div className={styles.publishActions}>
              {(isPersonal ? effectiveStatus === 'draft' : effectiveStatus !== 'published') && onPublish && (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={publicationSaving}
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
      </section>

      <details className={styles.techDetails}>
        <summary>查看技术详情与检查历史（{sections.history.length} 条记录）</summary>
        <div className={styles.techBody}>
          <dl className={styles.techMeta}>
            <div><dt>最近检查时间</dt><dd>{new Date(overview.checkedAt).toLocaleString('zh-CN')}</dd></div>
            <div><dt>资产快照指纹</dt><dd className={styles.mono}>{overview.assetFingerprint.slice(0, 16)}</dd></div>
            <div><dt>评测赛制</dt><dd>{data.problem.judgeMode.toUpperCase()}</dd></div>
          </dl>
          {sections.history.length > 0 ? (
            <ol className={styles.historyList}>
              {sections.history.slice(0, 10).map(item => (
                <li key={`${item.type}-${item.id}`}>
                  <span>{item.summary}</span>
                  <span className={styles.historyMeta}>{new Date(item.createdAt).toLocaleString('zh-CN')} · {item.status}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className={styles.checkMuted}>暂无历史检查记录。</p>
          )}
        </div>
      </details>
    </div>
  )
}
