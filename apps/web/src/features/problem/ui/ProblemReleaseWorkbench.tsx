'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { AlertCircle, CheckCircle2, ChevronRight, Clock, MinusCircle, RefreshCw } from 'lucide-react'
import type { EndpointData, ProblemContracts } from '@oi-manager/contracts'
import { Button } from '@/components/ui/Button'
import { Select, Textarea } from '@/components/ui/FormControls'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { useToast } from '@/components/ui/Toast'
import { publicErrorMessage } from '@/lib/humanErrors'
import { saveProblemHackConfig } from '../api/problemHackConfigApi'
import { getProblemReleaseWorkbench, verifyPlatformProblemQualification } from '../api/problemJudgeSettingsApi'
import { requestProblemQualityEvaluation } from '../api/problemQualityApi'
import styles from './ProblemReleaseWorkbench.module.css'

type Workbench = EndpointData<typeof ProblemContracts.getReleaseWorkbench>
type Check = Workbench['layers']['basic']['checks'][number]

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
  const [formalValidating, setFormalValidating] = useState(false)
  const [qualificationBusy, setQualificationBusy] = useState(false)
  const [probeOpen, setProbeOpen] = useState(false)
  const [probe, setProbe] = useState({
    validInput: '',
    invalidInput: '',
    wrongSource: '',
    wrongLanguage: 'cpp17' as 'cpp14' | 'cpp17' | 'python3',
  })
  const probeRef = useRef<HTMLDivElement | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setData(await getProblemReleaseWorkbench(problemId))
    } catch (cause) {
      setError(publicErrorMessage(cause, '检查结果读取失败'))
    } finally {
      setLoading(false)
    }
  }, [problemId])

  useEffect(() => {
    if (active) void load()
  }, [active, load])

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

  const { capabilities, layers, sections, overview } = data
  const effectiveScope = libraryScope ?? (data.problem.libraryScope === 'personal' ? 'personal' : data.problem.libraryScope === 'platform' ? 'platform' : 'organization')
  const isPersonal = effectiveScope === 'personal'
  const isPlatform = effectiveScope === 'platform'
  const effectiveStatus = problemStatus ?? data.problem.status
  const statusInfo = problemStatusLabel(effectiveStatus, isPersonal)
  const qualInfo = qualificationLabel(layers.platformPublish.qualificationStatus)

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
      ? '当前题目已就绪，支持普通提交评测、作业、比赛以及 Hack。'
      : capabilities.hackEnabled && !capabilities.hackReady
        ? '当前题目可正常提交和评测；Hack 相关资产已变化，请完成重新验证后继续使用 Hack。'
        : capabilities.hackReady
          ? '当前题目可以正常提交和评测，高级配置已就绪，可在下方主动启用 Hack。'
          : '当前题目可以正常提交和评测，暂不支持 Hack。'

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
        toast.error(result.error.userMessage || (nextEnabled ? '启用 Hack 失败' : '停用 Hack 失败'))
        return
      }
      toast.success(nextEnabled ? 'Hack 已启用' : 'Hack 已停用')
      await load()
    } catch (cause) {
      toast.error(publicErrorMessage(cause, nextEnabled ? '启用 Hack 失败' : '停用 Hack 失败'))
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

  const verifyFormalData = async () => {
    if (formalValidating) return
    setFormalValidating(true)
    try {
      const result = await requestProblemQualityEvaluation(problemId, 'STABLE')
      if (!result.ok) {
        toast.error(result.error.userMessage || '正式数据合法性验证提交失败')
        return
      }
      toast.success('已发起正式数据合法性验证，完成后请点击重新检查')
      await load()
    } catch (cause) {
      toast.error(publicErrorMessage(cause, '正式数据合法性验证提交失败'))
    } finally {
      setFormalValidating(false)
    }
  }

  const handleOperation = (operation: string) => {
    if (operation === 'open_hack_probe') {
      setProbeOpen(true)
      requestAnimationFrame(() => probeRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }))
      return
    }
    if (operation === 'verify_formal_data') {
      void verifyFormalData()
      return
    }
    if (operation === 'verify_qualification') {
      void verifyQualification()
    }
  }

  const busyOp = qualificationBusy ? 'verify_qualification' : formalValidating ? 'verify_formal_data' : hackToggling ? 'toggle_hack' : null
  const failedQualChecks = (sections.admission.qualification?.checks || []).filter(item => !item.passed)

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
            <span className={styles.capabilityLabel}>Hack 能力</span>
            <strong className={styles.capabilityValue}>{hackCardText}</strong>
            <span className={styles.capabilityHint}>
              {!capabilities.hackSupported
                ? '仅传统题支持 Hack'
                : capabilities.hackEnabled && capabilities.hackReady
                  ? '反例验证与数据增强已就绪'
                  : `已完成 ${layers.advanced.passedCount}/${layers.advanced.totalCount} 项高级配置`}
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
            <p>完成高级配置后，可安全启用 Hack 与测试数据增强能力（数据生成程序为可选项）。</p>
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
              ? '当前题型不支持 Hack'
              : capabilities.hackEnabled
                ? (capabilities.hackReady ? 'Hack 当前已启用' : 'Hack 已启用，部分验证证据尚未通过或已过期')
                : capabilities.canEnableHack
                  ? '基础配置与核心程序已就绪，可启用 Hack（系统将自动维护增强数据）'
                  : data.problem.judgeMode === 'oi'
                    ? 'Hack 当前不可启用，请先完成基础配置、STD、Validator、Classifier 与子任务分组规则'
                    : 'Hack 当前不可启用，请先完成基础配置、标准程序（STD）与输入检查程序（Validator）'}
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
              {capabilities.hackEnabled ? '停用 Hack' : '启用 Hack'}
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
