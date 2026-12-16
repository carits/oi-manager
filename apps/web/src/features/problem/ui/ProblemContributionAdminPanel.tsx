'use client'

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  ProblemContributionReadiness,
  ProblemContributionTask,
  ProblemHackAttempt,
} from '@oi-manager/contracts'
import { Button } from '@/components/ui/Button'
import { Pagination } from '@/components/ui/Pagination'
import { Tabs } from '@/components/ui/Tabs'
import { StatusBadge, type StatusBadgeVariant } from '@/components/ui/StatusBadge'
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRoot,
  TableRow,
} from '@/components/ui/TablePrimitives'
import { useToast } from '@/components/ui/Toast'
import { UserIdentityLink } from '@/features/user-profile'
import { publicErrorMessage } from '@/lib/humanErrors'
import { getLanguageLabel, judgeResultLabel } from '@/lib/judge-constants'
import {
  getProblemContributionReadiness,
  getProblemHackAttempt,
  listProblemContributions,
  listProblemHackAttempts,
  retryProblemHackAttempt,
} from '../api/problemContributionApi'
import {
  buildContributionTimeline,
  candidateLifecyclePresentation,
  contributionStageLabel,
  hackCanonicalPresentation,
  type LifecycleTone,
} from '../model/problem-contribution-display'
import { ProblemFormalDataPanel } from './ProblemFormalDataPanel'
import { ProblemHackConfigPanel } from './ProblemHackConfigPanel'
import type { ProblemTechnicalRow } from './ProblemTechnicalDetails'
import styles from './ProblemContributionAdminPanel.module.css'

const HACK_PAGE_SIZE = 50

const CORPUS_LABEL: Record<ProblemContributionReadiness['wrongCorpus']['mode'], string> = {
  closed: '样本准备中',
  limited: '观察模式',
  open: '自动评估',
}

const HACK_TECHNICAL_STATUS: Record<string, { text: string; variant: StatusBadgeVariant }> = {
  queuing: { text: '排队中', variant: 'pending' },
  judging: { text: '检查中', variant: 'pending' },
  accepted: { text: '有效', variant: 'success' },
  rejected: { text: '反例无效', variant: 'warning' },
  system_error: { text: '系统异常', variant: 'error' },
  stale: { text: '已过期', variant: 'warning' },
}

const FAILURE_STAGE_LABEL: Record<string, string> = {
  input: '候选输入',
  generator: '数据生成器',
  validator: '输入合法性检查',
  classifier: '子任务分组',
  standard: '标准答案生成',
  checker: '答案检查',
  baseline: '原测试集基准评测',
  candidate: '加入候选后对比评测',
  persist: '候选数据入库',
  stale: '配置版本核对',
}

function toneToVariant(tone: LifecycleTone): StatusBadgeVariant {
  if (tone === 'success') return 'success'
  if (tone === 'error') return 'error'
  if (tone === 'warning') return 'warning'
  if (tone === 'pending') return 'pending'
  return 'neutral'
}

export function ProblemContributionAdminPanel({
  problemId,
  judgeMode,
  problemType,
  active,
  onTechnicalRows,
}: {
  problemId: string
  judgeMode: 'acm' | 'oi'
  problemType: string
  active: boolean
  onTechnicalRows?: (rows: ProblemTechnicalRow[]) => void
}) {
  const toast = useToast()
  const [recordTab, setRecordTab] = useState<'contributions' | 'hacks'>('contributions')
  const [readiness, setReadiness] = useState<ProblemContributionReadiness | null>(null)
  const [contributions, setContributions] = useState<ProblemContributionTask[]>([])
  const [attempts, setAttempts] = useState<ProblemHackAttempt[]>([])
  const [refreshKey, setRefreshKey] = useState(0)
  const [recordRevision, setRecordRevision] = useState(0)
  const [hackPage, setHackPage] = useState(1)
  const [hackTotal, setHackTotal] = useState(0)
  const [acceptedHackCount, setAcceptedHackCount] = useState(0)
  const [loading, setLoading] = useState(true)
  const [readinessError, setReadinessError] = useState('')
  const [contributionError, setContributionError] = useState('')
  const [hackError, setHackError] = useState('')

  const [expandedAttemptId, setExpandedAttemptId] = useState<string | null>(null)
  const [attemptDetails, setAttemptDetails] = useState<Record<string, ProblemHackAttempt>>({})
  const [loadingDetailId, setLoadingDetailId] = useState<string | null>(null)
  const [retryingId, setRetryingId] = useState<string | null>(null)

  const sequenceRef = useRef(0)
  const invalidateSequence = useCallback(() => { sequenceRef.current++ }, [])

  const load = useCallback(async () => {
    const seq = ++sequenceRef.current
    const [readinessRes, contribRes, hackRes] = await Promise.allSettled([
      getProblemContributionReadiness(problemId),
      listProblemContributions(problemId),
      listProblemHackAttempts(problemId, { page: hackPage, pageSize: HACK_PAGE_SIZE }),
    ])
    if (seq !== sequenceRef.current) return
    setReadinessError('')
    setContributionError('')
    setHackError('')

    if (readinessRes.status === 'fulfilled') setReadiness(readinessRes.value)
    else setReadinessError(publicErrorMessage(readinessRes.reason, '贡献运行状态读取失败'))

    if (contribRes.status === 'fulfilled') setContributions(contribRes.value)
    else setContributionError(publicErrorMessage(contribRes.reason, '普通贡献记录读取失败'))

    if (hackRes.status === 'fulfilled') {
      const lastPage = Math.max(1, Math.ceil(hackRes.value.total / HACK_PAGE_SIZE))
      if (hackPage > lastPage) {
        setHackPage(lastPage)
        setExpandedAttemptId(null)
        setLoading(true)
        return
      }
      setAttempts(hackRes.value.attempts)
      setHackTotal(hackRes.value.total)
      setAcceptedHackCount(hackRes.value.acceptedCount)
    } else {
      setHackError(publicErrorMessage(hackRes.reason, 'Hack 记录读取失败'))
    }
    setLoading(false)
  }, [problemId, hackPage])

  useEffect(() => {
    if (!active) return
    setLoading(true)
    void load()
    return invalidateSequence
  }, [active, load, invalidateSequence, recordRevision])

  const hasActiveJobs = useMemo(
    () =>
      attempts.some(item => item.status === 'queuing' || item.status === 'judging')
      || contributions.some(item => ['queued', 'running', 'finalizing'].includes(item.status)),
    [attempts, contributions],
  )

  useEffect(() => {
    if (!active || !hasActiveJobs) return
    let stopped = false
    let polls = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = async () => {
      await load()
      if (!stopped && ++polls < 120) timer = setTimeout(tick, 4000)
    }
    timer = setTimeout(tick, 4000)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [active, hasActiveJobs, load])

  const contributionCount = loading || contributionError ? undefined : contributions.length
  const hackCount = loading || hackError ? undefined : hackTotal

  const toggleHackDetail = async (attempt: ProblemHackAttempt) => {
    const id = String(attempt.id)
    if (expandedAttemptId === id) {
      setExpandedAttemptId(null)
      return
    }
    setExpandedAttemptId(id)
    if (attemptDetails[id]) return
    setLoadingDetailId(id)
    try {
      const detail = await getProblemHackAttempt(problemId, id)
      setAttemptDetails(prev => ({ ...prev, [id]: detail }))
    } catch (error) {
      toast.error(publicErrorMessage(error, 'Hack 详情读取失败'))
    } finally {
      setLoadingDetailId(current => (current === id ? null : current))
    }
  }

  const handleRetryHack = async (id: string) => {
    if (retryingId) return
    setRetryingId(id)
    try {
      const result = await retryProblemHackAttempt(problemId, id)
      if (!result.ok) {
        toast.error(result.error.userMessage || '重试失败')
        return
      }
      toast.success('系统异常任务已重新加入评测队列')
      setRecordRevision(value => value + 1)
    } catch (error) {
      toast.error(publicErrorMessage(error, '重试失败'))
    } finally {
      setRetryingId(null)
    }
  }

  return (
    <div className={styles.workbench}>
      <div className={styles.summaryGrid} aria-label="本题贡献概览">
        <div className={styles.statCard}>
          <span className={styles.statLabel}>数据贡献</span>
          <strong className={styles.statValue}>{contributionCount ?? '—'}</strong>
        </div>
        <div className={styles.statCard}>
          <span className={styles.statLabel}>Hack 提交</span>
          <strong className={styles.statValue}>{hackCount ?? '—'}</strong>
        </div>
        <div className={styles.statCard}>
          <span className={styles.statLabel}>有效 Hack</span>
          <strong className={styles.statValue}>{loading || hackError ? '—' : acceptedHackCount}</strong>
        </div>
      </div>

      <section className={styles.card} aria-label="贡献开放与评测资产状态">
        <div className={styles.cardHeader}>
          <div className={styles.cardTitleGroup}>
            <h3 className={styles.cardTitle}>贡献设置</h3>
            {readiness && !readinessError && (
              <StatusBadge variant={readiness.canContribute ? 'success' : 'neutral'}>
                {readiness.canContribute ? '当前可提交数据' : '当前不可提交数据'}
              </StatusBadge>
            )}
          </div>
          <Button type="button" variant="outline" size="sm" loading={loading} onClick={() => { setLoading(true); setRefreshKey(value => value + 1); void load() }}>
            刷新
          </Button>
        </div>

        {readinessError && (
          <div className={styles.alertRow} role="alert">
            <span>{readinessError}</span>
            <Button type="button" variant="outline" size="sm" onClick={() => void load()}>
              重试
            </Button>
          </div>
        )}

        <ProblemHackConfigPanel
          key={problemId}
          problemId={problemId}
          judgeMode={judgeMode}
          problemType={problemType}
          active={active}
          readiness={readinessError ? null : readiness}
          refreshKey={refreshKey}
          onSaved={() => setRecordRevision(value => value + 1)}
        />
        {readiness && !readinessError && (
          <div className={styles.notes}>
            {readiness.wrongCorpus.mode !== 'open' && (
              <span>错误程序样本 · {CORPUS_LABEL[readiness.wrongCorpus.mode]}</span>
            )}
            {readiness.blockers.filter(item => !['STD_NOT_ACTIVE', 'VALIDATOR_NOT_ACTIVE'].includes(item.code))
              .map(item => <span key={item.code}>{item.message}</span>)}
          </div>
        )}
      </section>

      <section className={styles.card} aria-label="本题贡献与 Hack 记录管理">
        <Tabs<typeof recordTab>
          label="贡献记录分类"
          value={recordTab}
          onChange={setRecordTab}
          items={[
            { value: 'contributions', label: '数据贡献', count: contributionCount },
            { value: 'hacks', label: 'Hack 记录', count: hackCount },
          ]}
        />

        {recordTab === 'contributions' ? (
          contributionError ? (
            <div className={styles.alertRow} role="alert">
              <span>{contributionError}</span>
              <Button type="button" variant="outline" size="sm" onClick={() => void load()}>
                重新加载
              </Button>
            </div>
          ) : loading ? (
            <div className={styles.empty}>正在加载本题普通贡献记录…</div>
          ) : contributions.length === 0 ? (
            <div className={styles.empty}>暂无数据贡献记录</div>
          ) : (
            <div className={styles.taskList}>
              {contributions.map(task => {
                const currentStage = task.cases[0]?.stage || task.stage
                const primaryCandidate = task.cases.find(item => item.candidateStatus)
                const lifecycle = candidateLifecyclePresentation(primaryCandidate?.candidateStatus, currentStage)
                return (
                  <article className={styles.taskCard} key={task.jobId}>
                    <div className={styles.taskHeader}>
                      <strong>
                        任务 D-{task.jobId.replace(/[^a-zA-Z0-9]/g, '').slice(-12).toUpperCase()}
                      </strong>
                      <StatusBadge variant={toneToVariant(lifecycle.tone)}>{lifecycle.label}</StatusBadge>
                    </div>
                    <div className={styles.taskMeta}>
                      <span>时间：{new Date(task.createdAt).toLocaleString('zh-CN')}</span>
                      <span>归属：{task.contributionOrganizationName || '个人贡献'}</span>
                      <span>方式：{task.sourceMode === 'generator' ? '生成器' : '直接输入数据'}</span>
                      <span>当前环节：{contributionStageLabel(currentStage)}</span>
                    </div>
                    <ol className={styles.timeline}>
                      {buildContributionTimeline({
                        sourceMode: task.sourceMode,
                        status: task.status,
                        stage: currentStage,
                      }).map(step => (
                        <li
                          key={step.stage}
                          className={
                            step.state === 'done'
                              ? styles.timelineDone
                              : step.state === 'failed'
                                ? styles.timelineFailed
                                : step.state === 'current'
                                  ? styles.timelineCurrent
                                  : undefined
                          }
                        >
                          <span>{step.state === 'done' ? '✓' : step.state === 'failed' ? '×' : '○'}</span>
                          <span>{step.label}</span>
                        </li>
                      ))}
                    </ol>
                    {task.cases.map(item => {
                      const caseLifecycle = candidateLifecyclePresentation(item.candidateStatus, item.stage)
                      return (
                        <div className={styles.caseRow} key={item.caseId}>
                          <span>{item.name}</span>
                          <span>{contributionStageLabel(item.stage)}</span>
                          <StatusBadge variant={toneToVariant(caseLifecycle.tone)}>
                            {caseLifecycle.label}
                          </StatusBadge>
                        </div>
                      )
                    })}
                  </article>
                )
              })}
            </div>
          )
        ) : hackError ? (
          <div className={styles.alertRow} role="alert">
            <span>{hackError}</span>
            <Button type="button" variant="outline" size="sm" onClick={() => void load()}>
              重新加载
            </Button>
          </div>
        ) : loading ? (
          <div className={styles.empty}>正在加载本题 Hack 记录…</div>
        ) : attempts.length === 0 ? (
          <div className={styles.empty}>暂无 Hack 记录</div>
        ) : (
          <div className={styles.tableWrap}>
            <TableRoot>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>提交时间</TableHeaderCell>
                  <TableHeaderCell>贡献者</TableHeaderCell>
                  <TableHeaderCell>归属</TableHeaderCell>
                  <TableHeaderCell>输入方式</TableHeaderCell>
                  <TableHeaderCell>程序语言</TableHeaderCell>
                  <TableHeaderCell>双阶段结果</TableHeaderCell>
                  <TableHeaderCell>技术验证 / 候选采用</TableHeaderCell>
                  <TableHeaderCell>失败环节</TableHeaderCell>
                  <TableHeaderCell>操作</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {attempts.map(item => {
                  const itemId = String(item.id)
                  const detail = attemptDetails[itemId]
                  const comparison =
                    judgeMode === 'oi' && item.baselineScore != null
                      ? `${item.baselineScore} → ${item.candidateScore ?? '—'}${item.scoreDelta ? `（-${item.scoreDelta}）` : ''}${item.affectedSubtaskIds?.length ? ` · S${item.affectedSubtaskIds.join(', S')}` : ''}`
                      : item.baselineResult
                        ? `${judgeResultLabel(item.baselineResult)} → ${judgeResultLabel(item.candidateResult)}`
                        : '—'
                  const techBadge = HACK_TECHNICAL_STATUS[item.status] || {
                    text: '状态待确认',
                    variant: 'neutral' as const,
                  }
                  const canonical = hackCanonicalPresentation({
                    technicalStatus: item.status,
                    canonicalStatus: item.canonicalStatus,
                    candidateStatus: item.testcaseCandidateStatus,
                    promotedGraphHash: item.promotedGraphHash,
                  })

                  return (
                    <Fragment key={item.id}>
                      <TableRow>
                        <TableCell>{new Date(item.createdAt).toLocaleString('zh-CN')}</TableCell>
                        <TableCell>{item.username ? <UserIdentityLink id={item.userId} name={item.username} /> : '—'}</TableCell>
                        <TableCell>{item.contributionOrganizationName || '个人贡献'}</TableCell>
                        <TableCell>
                          {item.inputMode === 'data' ? '直接输入' : getLanguageLabel(item.generatorLanguage)}
                        </TableCell>
                        <TableCell>{getLanguageLabel(item.hackLanguage)}</TableCell>
                        <TableCell>{comparison}</TableCell>
                        <TableCell>
                          <div className={styles.lifecycleCell}>
                            <StatusBadge variant={techBadge.variant}>{techBadge.text}</StatusBadge>
                            <StatusBadge variant={toneToVariant(canonical.tone)}>{canonical.label}</StatusBadge>
                          </div>
                        </TableCell>
                        <TableCell>
                          {item.failureStage ? FAILURE_STAGE_LABEL[item.failureStage] || '环节待确认' : '—'}
                        </TableCell>
                        <TableCell>
                          <div className={styles.rowActions}>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={loadingDetailId === itemId}
                              onClick={() => void toggleHackDetail(item)}
                            >
                              {loadingDetailId === itemId
                                ? '读取中…'
                                : expandedAttemptId === itemId
                                  ? '收起详情'
                                  : '查看详情'}
                            </Button>
                            {item.status === 'system_error' && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                loading={retryingId === itemId}
                                disabled={retryingId !== null}
                                onClick={() => void handleRetryHack(itemId)}
                              >
                                重新执行
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>

                      {expandedAttemptId === itemId && (
                        <TableRow>
                          <TableCell colSpan={9} className={styles.detailCell}>
                            {detail ? (
                              <div className={styles.detailGrid}>
                                <section className={styles.detailSection}>
                                  <strong>
                                    {detail.inputMode === 'data'
                                      ? '候选测试输入'
                                      : `${getLanguageLabel(detail.generatorLanguage)} 生成器源码`}
                                  </strong>
                                  <span className={styles.detailMeta}>
                                    贡献归属：{detail.contributionOrganizationName || '个人贡献'}
                                  </span>
                                  <pre className={styles.codePre}>
                                    {detail.inputMode === 'data' ? detail.inputData : detail.generatorSource}
                                  </pre>
                                </section>
                                <section className={styles.detailSection}>
                                  <strong>被 Hack 程序（{getLanguageLabel(detail.hackLanguage)}）</strong>
                                  <span className={styles.detailMeta}>
                                    输入：{detail.inputFilename || '标准输入'} · 输出：{detail.outputFilename || '标准输出'}
                                  </span>
                                  <pre className={styles.codePre}>{detail.hackSource}</pre>
                                </section>
                              </div>
                            ) : (
                              <div className={styles.empty}>正在加载 Hack 输入与源码详情…</div>
                            )}
                          </TableCell>
                        </TableRow>
                      )}
                    </Fragment>
                  )
                })}
              </TableBody>
            </TableRoot>
          </div>
        )}
        {recordTab === 'hacks' && hackCount !== undefined && (
          <Pagination
            currentPage={hackPage}
            totalPages={Math.ceil(hackCount / HACK_PAGE_SIZE)}
            total={hackCount}
            pageSize={HACK_PAGE_SIZE}
            onPageChange={page => {
              if (page === hackPage) return
              setLoading(true)
              setExpandedAttemptId(null)
              setHackPage(page)
            }}
          />
        )}
      </section>

      <ProblemFormalDataPanel refreshKey={refreshKey} problemId={problemId} active={active} onTechnicalRows={onTechnicalRows} />
    </div>
  )
}
