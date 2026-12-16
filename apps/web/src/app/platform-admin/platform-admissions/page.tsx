'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { CheckCircle2, Clock } from 'lucide-react'
import { type EndpointData, ProblemContracts } from '@oi-manager/contracts'
import { Button } from '@/components/ui/Button'
import { DetailDialog, FormDialog } from '@/components/ui/Dialogs'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import { MarkdownRenderer } from '@/components/ui/MarkdownRenderer'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { useToast } from '@/components/ui/Toast'
import { UserIdentityLink } from '@/features/user-profile'
import { publicErrorMessage } from '@/lib/humanErrors'
import {
  approvePlatformAdmission,
  getPlatformAdmission,
  listPlatformAdmissions,
  reviewPlatformAdmission,
  visibilityLabels,
} from '@/features/problem'
import styles from './page.module.css'

type Admission = EndpointData<typeof ProblemContracts.listPlatformAdmissions>['items'][number]
type AdmissionDetail = EndpointData<typeof ProblemContracts.getPlatformAdmission>

const STATUS_META: Record<Admission['status'], { label: string; variant: 'neutral' | 'info' | 'warning' | 'success' | 'error' }> = {
  NOT_APPLIED: { label: '未申请', variant: 'neutral' },
  SUBMITTED: { label: '待审核', variant: 'info' },
  REVIEWING: { label: '审核中', variant: 'info' },
  NEEDS_WORK: { label: '待修改', variant: 'warning' },
  QUALIFYING: { label: '收录处理中', variant: 'info' },
  APPROVED: { label: '已收录', variant: 'success' },
  REJECTED: { label: '已拒绝', variant: 'error' },
  WITHDRAWN: { label: '已撤回', variant: 'neutral' },
}

const PROGRAM_KIND_LABELS: Record<string, string> = {
  standard: '标准程序（STD）',
  validator: '输入检查程序（Validator）',
  classifier: '分组判定程序（Classifier）',
  generator: '数据生成程序（Generator）',
}

function admissionChecks(snapshot: unknown): Array<{ code: string; passed: boolean; message: string }> {
  if (!snapshot || typeof snapshot !== 'object' || !('checks' in snapshot) || !Array.isArray(snapshot.checks)) return []
  return snapshot.checks.filter((item): item is { code: string; passed: boolean; message: string } => Boolean(item && typeof item.code === 'string' && typeof item.message === 'string' && typeof item.passed === 'boolean'))
}

function sourceScopeText(item: Pick<Admission, 'sourceLibraryScope' | 'organization'>) {
  if (item.sourceLibraryScope === 'personal') return '个人题库'
  return item.organization?.name ? `组织题库 · ${item.organization.name}` : '组织题库'
}

export default function PlatformAdmissionsPage() {
  const toast = useToast()
  const deepLink = useSearchParams().get('admission')
  const [items, setItems] = useState<Admission[]>([])
  const [pendingCount, setPendingCount] = useState(0)
  const [status, setStatus] = useState('')
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [detailId, setDetailId] = useState<string | null>(null)
  const [detail, setDetail] = useState<AdmissionDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [reviewModal, setReviewModal] = useState<{ item: Admission; decision: 'request_changes' | 'reject' } | null>(null)
  const [reviewNote, setReviewNote] = useState('')
  const pageSize = 20

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      if (deepLink) {
        const item = await getPlatformAdmission(deepLink)
        setItems([item])
        setTotal(1)
        setPendingCount(item.status === 'SUBMITTED' ? 1 : 0)
        return
      }
      const [result, pendingResult] = await Promise.all([
        listPlatformAdmissions({
          page,
          pageSize,
          ...(status ? { status: status as Admission['status'] } : {}),
          ...(q.trim() ? { q: q.trim() } : {}),
        }),
        listPlatformAdmissions({ page: 1, pageSize: 1, status: 'SUBMITTED' }),
      ])
      setItems(result.items)
      setTotal(result.total)
      setPendingCount(pendingResult.total)
    } catch (error) {
      if (!silent) toast.error(publicErrorMessage(error, '收录申请加载失败'))
    } finally {
      if (!silent) setLoading(false)
    }
  }, [deepLink, page, q, status, toast])

  const loadDetail = useCallback(async (id: string, silent = false) => {
    if (!silent) setDetailLoading(true)
    try {
      setDetail(await getPlatformAdmission(id))
    } catch (error) {
      if (!silent) toast.error(publicErrorMessage(error, '申请详情加载失败'))
    } finally {
      if (!silent) setDetailLoading(false)
    }
  }, [toast])

  useEffect(() => { void load() }, [load])

  useEffect(() => {
    if (deepLink) {
      setDetailId(deepLink)
      void loadDetail(deepLink)
    }
  }, [deepLink, loadDetail])

  const hasQualifying = items.some(item => item.status === 'QUALIFYING') || detail?.status === 'QUALIFYING'
  useEffect(() => {
    if (!hasQualifying) return
    const timer = window.setInterval(() => {
      void load(true)
      if (detailId) void loadDetail(detailId, true)
    }, 3500)
    return () => window.clearInterval(timer)
  }, [hasQualifying, load, detailId, loadDetail])

  const openDetail = (id: string) => {
    setDetailId(id)
    setDetail(null)
    void loadDetail(id)
  }

  const handleApprove = async (item: Pick<Admission, 'id' | 'revision'>) => {
    setBusyId(item.id)
    try {
      const result = await approvePlatformAdmission(item.id, item.revision)
      if (!result.ok) {
        toast.error(result.error.userMessage)
        await load(true)
        if (detailId === item.id) await loadDetail(item.id, true)
        return
      }
      if (result.data.status === 'APPROVED') {
        toast.success(`审核通过，已独立复制收录至平台题库（默认${visibilityLabels.private}）`)
      } else {
        toast.info(result.data.reviewNote || '已开始复制题目资产并在评测机复核，稍后点击「继续完成收录」即可')
      }
      await load(true)
      if (detailId === item.id) await loadDetail(item.id, true)
    } catch (error) {
      toast.error(publicErrorMessage(error, '审核通过操作失败'))
    } finally {
      setBusyId(null)
    }
  }

  const submitDecision = async () => {
    if (!reviewModal || !reviewNote.trim()) return
    setBusyId(reviewModal.item.id)
    try {
      const result = await reviewPlatformAdmission(reviewModal.item.id, {
        decision: reviewModal.decision,
        note: reviewNote.trim(),
        expectedRevision: reviewModal.item.revision,
      })
      if (!result.ok) {
        toast.error(result.error.userMessage)
        return
      }
      const targetId = reviewModal.item.id
      setReviewModal(null)
      setReviewNote('')
      toast.success(reviewModal.decision === 'reject' ? '已拒绝该收录申请' : '已退回申请人修改补充')
      await load(true)
      if (detailId === targetId) await loadDetail(targetId, true)
    } catch (error) {
      toast.error(publicErrorMessage(error, '审核操作失败'))
    } finally {
      setBusyId(null)
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize))

  return (
    <main className={styles.root}>
      <header className={styles.header}>
        <div className={styles.headerTitle}>
          <h1>题目收录审核</h1>
          {pendingCount > 0 && <StatusBadge variant="info">待审核 {pendingCount}</StatusBadge>}
          <span className={styles.countPill}>共 {total} 条</span>
        </div>
        {deepLink && <Link prefetch={false} className={styles.linkAction} href="/platform-admin/platform-admissions">查看全部申请</Link>}
      </header>

      {!deepLink && (
        <section className={styles.toolbar} aria-label="筛选收录申请">
          <Input
            value={q}
            onChange={event => setQ(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter') { setPage(1); void load() } }}
            placeholder="搜索题目标题、题号或申请人"
            aria-label="搜索收录申请"
          />
          <Select value={status} onChange={event => { setStatus(event.target.value); setPage(1) }} aria-label="按申请状态筛选">
            <option value="">全部状态</option>
            {Object.entries(STATUS_META)
              .filter(([value]) => value !== 'NOT_APPLIED')
              .map(([value, meta]) => <option value={value} key={value}>{meta.label}</option>)}
          </Select>
          <Button type="button" onClick={() => { setPage(1); void load() }}>搜索</Button>
        </section>
      )}

      <section className={styles.list} aria-label="收录申请列表">
        {loading ? (
          <div className={styles.emptyCard} role="status">正在加载收录申请…</div>
        ) : items.length === 0 ? (
          <div className={styles.emptyCard}>暂无收录申请</div>
        ) : items.map(item => {
          const meta = STATUS_META[item.status]
          const canReview = ['SUBMITTED', 'REVIEWING', 'QUALIFYING'].includes(item.status)
          const archivedSource = Boolean(item.sourceSummary?.sourceArchivedOrMissing)
          return (
            <article key={item.id} className={styles.card}>
              <div className={styles.cardHeader}>
                <div className={styles.cardTitleGroup}>
                  <div className={styles.cardTitleRow}>
                    <h2 className={styles.cardTitle}>{item.sourceProblem?.title || '未命名题目'}</h2>
                    <StatusBadge variant={meta.variant}>{meta.label}</StatusBadge>
                    {archivedSource && <StatusBadge variant="warning">原题已归档</StatusBadge>}
                  </div>
                  <div className={styles.cardMeta}>
                    <span>来源：{sourceScopeText(item)}</span>
                    <span>申请人：<UserIdentityLink id={item.applicantUserId} name={item.applicant?.username || `用户 #${item.applicantUserId}`} /></span>
                    {item.authorDeclaration?.authorName && <span>原作者：{item.authorDeclaration.authorName}</span>}
                    <span>提交时间：{new Date(item.createdAt).toLocaleString('zh-CN')}</span>
                  </div>
                </div>
                <div className={styles.summaryRow}>
                  {item.sourceSummary && (
                    <>
                      <StatusBadge variant="neutral">
                        {item.sourceSummary.judgeMode.toUpperCase()} · {item.sourceSummary.formalCaseCount} 组正式数据
                      </StatusBadge>
                      <StatusBadge variant={item.sourceSummary.releaseQualityPassed ? 'success' : 'warning'}>
                        {item.sourceSummary.releaseQualityPassed ? '质量检查已通过' : '待复核质量'}
                      </StatusBadge>
                    </>
                  )}
                </div>
              </div>

              {item.requestReason && <p className={styles.reasonPreview}>{item.requestReason}</p>}

              {item.reviewNote && (
                <div className={styles.muted}>
                  {item.status === 'QUALIFYING' ? `进度：${item.reviewNote}` : `审核记录：${item.reviewNote}`}
                </div>
              )}

              <div className={styles.cardFooter}>
                <div className={styles.actions}>
                  <Button type="button" size="sm" variant="ghost" onClick={() => openDetail(item.id)}>
                    查看详情
                  </Button>
                  {item.status === 'APPROVED' && item.approvedProblemId && (
                    <Link prefetch={false} className={styles.linkAction} href={`/platform-admin/problems/${item.approvedProblemId}/manage?section=publish`}>
                      查看平台题目{item.approvedProblem ? `（${item.approvedProblem.problemId} · ${item.approvedProblem.visibility === 'public' ? visibilityLabels.public : visibilityLabels.private}）` : ''}
                    </Link>
                  )}
                  {item.status === 'QUALIFYING' && item.candidate?.problemId && (
                    <Link prefetch={false} className={styles.linkAction} href={`/platform-admin/problems/${item.candidate.problemId}/manage?section=publish`}>
                      查看平台候选题
                    </Link>
                  )}
                  {item.candidate?.hasError && <span className={styles.muted}>题目数据同步未完成，可重试</span>}
                </div>

                {canReview && (
                  <div className={styles.actions}>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busyId === item.id}
                      onClick={() => { setReviewModal({ item, decision: 'request_changes' }); setReviewNote('') }}
                    >
                      退回修改
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={busyId === item.id}
                      onClick={() => { setReviewModal({ item, decision: 'reject' }); setReviewNote('') }}
                    >
                      拒绝
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="primary"
                      loading={busyId === item.id}
                      disabled={archivedSource}
                      onClick={() => void handleApprove(item)}
                    >
                      {item.status === 'QUALIFYING' ? '继续完成收录' : '审核通过'}
                    </Button>
                  </div>
                )}
              </div>
            </article>
          )
        })}
      </section>

      {!deepLink && (
        <footer className={styles.footer}>
          <span>第 {page} / {totalPages} 页</span>
          <div className={styles.footerButtons}>
            <Button type="button" variant="secondary" size="sm" disabled={page <= 1 || loading} onClick={() => setPage(value => value - 1)}>上一页</Button>
            <Button type="button" variant="secondary" size="sm" disabled={page >= totalPages || loading} onClick={() => setPage(value => value + 1)}>下一页</Button>
          </div>
        </footer>
      )}

      <DetailDialog
        isOpen={detailId !== null}
        onClose={() => { setDetailId(null); setDetail(null) }}
        title={detail ? `收录审阅 · ${detail.sourceProblem?.title || '未命名题目'}` : '收录审阅详情'}
        size="xl"
      >
        <div className={styles.detailBody}>
          {detailLoading && !detail && <div role="status">正在加载完整审阅信息…</div>}
          {detail && (() => {
            const meta = STATUS_META[detail.status]
            const checks = admissionChecks(detail.snapshot)
            const archivedSource = Boolean(detail.sourceSummary?.sourceArchivedOrMissing)
            const canReview = ['SUBMITTED', 'REVIEWING', 'QUALIFYING'].includes(detail.status)
            return (
              <>
                {archivedSource && (
                  <div className={styles.noticeBanner} role="alert">
                    来源题目已归档或不存在，无法直接通过收录，请退回或拒绝本次申请。
                  </div>
                )}

                <dl className={styles.detailGrid}>
                  <div>
                    <dt>申请状态</dt>
                    <dd><StatusBadge variant={meta.variant}>{meta.label}</StatusBadge></dd>
                  </div>
                  <div>
                    <dt>来源题库</dt>
                    <dd>{sourceScopeText(detail)}</dd>
                  </div>
                  <div>
                    <dt>申请人</dt>
                    <dd><UserIdentityLink id={detail.applicantUserId} name={detail.applicant?.username || `用户 #${detail.applicantUserId}`} openInNewTab /></dd>
                  </div>
                  {detail.authorDeclaration?.authorName && (
                    <div>
                      <dt>历史署名记录</dt>
                      <dd>
                        {detail.authorDeclaration.authorName}
                        {detail.authorDeclaration.contributors ? `（贡献者：${detail.authorDeclaration.contributors}）` : ''}
                      </dd>
                    </div>
                  )}
                  <div>
                    <dt>难度与测试数据</dt>
                    <dd>
                      难度：{detail.sourceSummary?.difficulty || '未设置'} · {detail.sourceSummary?.judgeMode?.toUpperCase() || 'ACM'} · {detail.sourceSummary?.formalCaseCount ?? 0} 组正式 / {detail.sourceSummary?.sampleCount ?? 0} 组样例
                    </dd>
                  </div>
                  <div>
                    <dt>收录授权确认</dt>
                    <dd>
                      {detail.authorDeclaration?.authorizationConfirmed
                        ? `已确认授权（${detail.authorDeclaration.confirmedAt ? new Date(detail.authorDeclaration.confirmedAt).toLocaleString('zh-CN') : '提交时确认'}）`
                        : '未记录授权确认'}
                    </dd>
                  </div>
                </dl>

                {detail.sourceSummary && detail.sourceSummary.tags.length > 0 && (
                  <section className={styles.detailSection}>
                    <h4>题目标签</h4>
                    <div className={styles.tagList}>
                      {detail.sourceSummary.tags.map(tag => <StatusBadge key={tag} variant="neutral">{tag}</StatusBadge>)}
                    </div>
                  </section>
                )}

                {detail.sourceSummary && detail.sourceSummary.programs.length > 0 && (
                  <section className={styles.detailSection}>
                    <h4>评测程序配置（冻结快照）</h4>
                    <div className={styles.programGrid}>
                      {detail.sourceSummary.programs.map(program => (
                        <div key={program.kind} className={styles.programCard}>
                          <span>{PROGRAM_KIND_LABELS[program.kind] || '评测程序'}</span>
                          <StatusBadge variant={program.active ? 'success' : 'neutral'}>
                            {program.active ? '已启用' : '未配置'}
                          </StatusBadge>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {detail.requestReason && (
                  <section className={styles.detailSection}>
                    <h4>补充说明</h4>
                    <p className={styles.reasonPreview}>{detail.requestReason}</p>
                  </section>
                )}

                <section className={styles.detailSection}>
                  <h4>题目内容预览（提交时冻结快照）</h4>
                  <div className={styles.statementPreview}>
                    {detail.sourceSummary?.statements && detail.sourceSummary.statements.length > 0 ? (
                      detail.sourceSummary.statements.map(statement => (
                        <div key={statement.id}>
                          {statement.content
                            ? <MarkdownRenderer content={statement.content} />
                            : statement.fileUrl
                              ? <p className={styles.muted}>本题使用 PDF 题面文件。</p>
                              : <p className={styles.muted}>题面内容为空</p>}
                        </div>
                      ))
                    ) : (
                      <p className={styles.muted}>暂无可预览的冻结题面内容。</p>
                    )}
                  </div>
                </section>

                {checks.length > 0 && (
                  <section className={styles.detailSection}>
                    <h4>平台副本复制与资格复核进度</h4>
                    <ul className={styles.checkList}>
                      {checks.map(check => (
                        <li key={check.code} className={styles.checkRow}>
                          {check.passed
                            ? <CheckCircle2 size={15} aria-hidden="true" />
                            : <Clock size={15} aria-hidden="true" />}
                          <span>{check.message}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {detail.history && detail.history.length > 0 && (
                  <section className={styles.detailSection}>
                    <h4>申请与审核历史</h4>
                    <ul className={styles.historyList}>
                      {detail.history.map(item => (
                        <li key={item.id} className={styles.historyItem}>
                          <div>
                            <strong>{item.action}{item.actorName ? ` · ${item.actorName}` : ''}</strong>
                            {item.note && <div className={styles.muted}>{item.note}</div>}
                          </div>
                          <span className={styles.muted}>{new Date(item.createdAt).toLocaleString('zh-CN')}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                <div className={styles.detailFooter}>
                  {detail.status === 'APPROVED' && detail.approvedProblemId && (
                    <Link prefetch={false} className={styles.linkAction} href={`/platform-admin/problems/${detail.approvedProblemId}/manage?section=publish`}>
                      前往管理已收录平台题目
                    </Link>
                  )}
                  {canReview && (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={busyId === detail.id}
                        onClick={() => { setReviewModal({ item: detail, decision: 'request_changes' }); setReviewNote('') }}
                      >
                        退回修改
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        disabled={busyId === detail.id}
                        onClick={() => { setReviewModal({ item: detail, decision: 'reject' }); setReviewNote('') }}
                      >
                        拒绝申请
                      </Button>
                      <Button
                        type="button"
                        variant="primary"
                        loading={busyId === detail.id}
                        disabled={archivedSource}
                        onClick={() => void handleApprove(detail)}
                      >
                        {detail.status === 'QUALIFYING' ? '继续完成收录' : '审核通过'}
                      </Button>
                    </>
                  )}
                  <Button type="button" variant="secondary" onClick={() => { setDetailId(null); setDetail(null) }}>关闭</Button>
                </div>
              </>
            )
          })()}
        </div>
      </DetailDialog>

      <FormDialog
        isOpen={Boolean(reviewModal)}
        onClose={() => { if (!busyId) setReviewModal(null) }}
        onSubmit={() => void submitDecision()}
        title={reviewModal?.decision === 'reject' ? '拒绝平台收录申请' : '退回修改'}
        submitText={reviewModal?.decision === 'reject' ? '确认拒绝' : '确认退回'}
        loading={Boolean(busyId)}
        dirty={Boolean(reviewNote)}
      >
        <label>
          审核理由 *
          <Textarea
            rows={5}
            maxLength={2000}
            value={reviewNote}
            onChange={event => setReviewNote(event.target.value)}
            placeholder={reviewModal?.decision === 'reject' ? '请填写拒绝原因，将展示给申请人' : '请明确需要补充或修改的内容'}
            required
          />
        </label>
      </FormDialog>
    </main>
  )
}
