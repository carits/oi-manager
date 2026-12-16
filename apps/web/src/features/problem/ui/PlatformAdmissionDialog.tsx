'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { AlertCircle, CheckCircle2, Info } from 'lucide-react'
import { type EndpointData, ProblemContracts } from '@oi-manager/contracts'
import { Button } from '@/components/ui/Button'
import { ConfirmDialog, DetailDialog } from '@/components/ui/Dialogs'
import { Input } from '@/components/ui/FormControls'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { useToast } from '@/components/ui/Toast'
import { UserIdentityLink } from '@/features/user-profile'
import { publicErrorMessage } from '@/lib/humanErrors'
import { ojPlatformDisplayName } from '@/lib/oj-platforms'
import {
  createPlatformAdmission,
  getPlatformAdmission,
  precheckPlatformAdmission,
  submitPlatformAdmission,
  withdrawPlatformAdmission,
} from '../api/platformProblemAdminApi'
import { visibilityLabels } from '../model/problemVisibilityPresentation'
import styles from './PlatformAdmissionDialog.module.css'

type PrecheckData = EndpointData<typeof ProblemContracts.precheckPlatformAdmission>
type AdmissionDetail = EndpointData<typeof ProblemContracts.getPlatformAdmission>

const ADMISSION_STATUS_META: Record<string, { label: string; variant: 'neutral' | 'info' | 'warning' | 'success' | 'error' }> = {
  NOT_APPLIED: { label: '尚未申请', variant: 'neutral' },
  SUBMITTED: { label: '审核中', variant: 'info' },
  REVIEWING: { label: '审核中', variant: 'info' },
  QUALIFYING: { label: '收录处理中', variant: 'info' },
  NEEDS_WORK: { label: '待修改', variant: 'warning' },
  APPROVED: { label: '已收录', variant: 'success' },
  REJECTED: { label: '已拒绝', variant: 'error' },
  WITHDRAWN: { label: '已撤回', variant: 'neutral' },
}

export function platformAdmissionStatusPresentation(status?: string | null) {
  return ADMISSION_STATUS_META[status || 'NOT_APPLIED'] || ADMISSION_STATUS_META.NOT_APPLIED
}

export function problemDetailAdmissionAction(
  admission?: { id: string; status: string; approvedProblemId?: number | null; approvedProblemPublic?: boolean } | null,
): { label: string; mode: 'apply' | 'resubmit' | 'detail' | 'view_platform' } {
  if (!admission || admission.status === 'NOT_APPLIED') {
    return { label: '申请平台收录', mode: 'apply' }
  }
  if (admission.status === 'SUBMITTED' || admission.status === 'REVIEWING') {
    return { label: '查看申请', mode: 'detail' }
  }
  if (admission.status === 'QUALIFYING') {
    return { label: '查看进度', mode: 'detail' }
  }
  if (admission.status === 'NEEDS_WORK') {
    return { label: '重新提交', mode: 'resubmit' }
  }
  if (admission.status === 'APPROVED') {
    return {
      label: '查看平台题目',
      mode: admission.approvedProblemId && admission.approvedProblemPublic ? 'view_platform' : 'detail',
    }
  }
  return { label: '重新申请', mode: 'apply' }
}

function sourceDisplayLabel(platform: string, problemId: string) {
  const normalized = platform.toLowerCase()
  const label = normalized === 'carits' || normalized === 'local' ? 'Carits' : ojPlatformDisplayName(platform)
  return `${label} ${problemId}`
}

export function PlatformAdmissionDialog({
  isOpen,
  mode,
  problemId,
  admissionId,
  hrefPrefix,
  onClose,
  onCompleted,
}: {
  isOpen: boolean
  mode: 'apply' | 'resubmit' | 'detail'
  problemId: string
  admissionId?: string | null
  hrefPrefix: string
  onClose: () => void
  onCompleted: () => void
}) {
  const toast = useToast()
  const [loading, setLoading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [precheck, setPrecheck] = useState<PrecheckData | null>(null)
  const [detail, setDetail] = useState<AdmissionDetail | null>(null)
  const [authorizationConfirmed, setAuthorizationConfirmed] = useState(false)
  const [withdrawConfirmOpen, setWithdrawConfirmOpen] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    try {
      if (mode === 'detail') {
        if (!admissionId) {
          setLoadError('缺少申请编号')
          return
        }
        const data = await getPlatformAdmission(admissionId)
        setDetail(data)
        return
      }
      const [precheckData, existingDetail] = await Promise.all([
        precheckPlatformAdmission(Number(problemId)),
        mode === 'resubmit' && admissionId ? getPlatformAdmission(admissionId).catch(() => null) : Promise.resolve(null),
      ])
      setPrecheck(precheckData)
      setDetail(existingDetail)
      setAuthorizationConfirmed(false)
    } catch (cause) {
      setLoadError(publicErrorMessage(cause, '加载平台收录信息失败'))
    } finally {
      setLoading(false)
    }
  }, [admissionId, mode, problemId])

  useEffect(() => {
    if (!isOpen) return
    void load()
  }, [isOpen, load])

  const handleSubmit = async () => {
    if (submitting || !precheck) return
    if (!authorizationConfirmed) {
      toast.error('请先勾选确认授权声明')
      return
    }
    setSubmitting(true)
    try {
      const result = mode === 'resubmit' && detail
        ? await submitPlatformAdmission(detail.id, detail.revision, { authorizationConfirmed: true })
        : await createPlatformAdmission({ sourceProblemId: Number(problemId), authorizationConfirmed: true })
      if (!result.ok) {
        toast.error(result.error.userMessage || '提交平台收录申请失败')
        await load()
        return
      }
      toast.success(mode === 'resubmit' ? '已重新提交平台收录申请' : '已提交平台题库收录申请')
      onCompleted()
      onClose()
    } catch (cause) {
      toast.error(publicErrorMessage(cause, '提交平台收录申请失败'))
    } finally {
      setSubmitting(false)
    }
  }

  const handleWithdraw = async () => {
    if (!detail || submitting) return
    setSubmitting(true)
    try {
      const result = await withdrawPlatformAdmission(detail.id, detail.revision)
      if (!result.ok) {
        toast.error(result.error.userMessage || '撤回申请失败')
        return
      }
      setWithdrawConfirmOpen(false)
      toast.success('已撤回平台收录申请')
      onCompleted()
      onClose()
    } catch (cause) {
      toast.error(publicErrorMessage(cause, '撤回申请失败'))
    } finally {
      setSubmitting(false)
    }
  }

  const isApplyForm = mode === 'apply' || mode === 'resubmit'
  const visibleBlockingChecks = precheck
    ? precheck.blockingChecks.filter(item => !(mode === 'resubmit' && item.code === 'ACTIVE_ADMISSION_EXISTS'))
    : []
  const allBlockingPassed = visibleBlockingChecks.length > 0 && visibleBlockingChecks.every(item => item.passed)
  const effectiveCanSubmit = Boolean(precheck && allBlockingPassed && authorizationConfirmed)

  const modalTitle = mode === 'detail'
    ? '平台题库收录申请'
    : mode === 'resubmit'
      ? '重新提交平台收录申请'
      : '申请收录至平台题库'

  const statusMeta = platformAdmissionStatusPresentation(detail?.status)
  const canWithdraw = Boolean(detail && ['SUBMITTED', 'REVIEWING', 'NEEDS_WORK'].includes(detail.status))

  return (
    <>
      <DetailDialog
        isOpen={isOpen}
        onClose={() => { if (!submitting) onClose() }}
        title={modalTitle}
        size="md"
      >
        <div className={styles.body}>
          {loading && <div role="status">正在检查题目收录资格…</div>}
          {!loading && loadError && (
            <div className={styles.errorBox} role="alert">
              {loadError}
            </div>
          )}

          {!loading && !loadError && isApplyForm && precheck && (
            <>
              {mode === 'resubmit' && detail?.reviewNote && (
                <div className={styles.noticeBox} role="status">
                  <strong>审核退回意见：</strong>{detail.reviewNote}
                </div>
              )}

              <section className={styles.section} aria-label="题目信息">
                <h4 className={styles.sectionTitle}>题目信息</h4>
                <div className={styles.summaryGrid}>
                  <div className={styles.summaryItem}>
                    <span className={styles.summaryLabel}>题目名称</span>
                    <span className={styles.summaryValue}>{precheck.problem.title}</span>
                  </div>
                  <div className={styles.summaryItem}>
                    <span className={styles.summaryLabel}>题目来源</span>
                    <span className={styles.summaryValue}>{sourceDisplayLabel(precheck.problem.platform, precheck.problem.problemId)}</span>
                  </div>
                  <div className={styles.summaryItem}>
                    <span className={styles.summaryLabel}>所属题库</span>
                    <span className={styles.summaryValue}>
                      {precheck.sourceLibraryScope === 'personal' ? '个人题库' : (precheck.organizationName || '组织题库')}
                    </span>
                  </div>
                  <div className={styles.summaryItem}>
                    <span className={styles.summaryLabel}>创建者</span>
                    <span className={styles.summaryValue}>{precheck.defaultAuthor.ownerName || precheck.defaultAuthor.applicantName}</span>
                  </div>
                </div>
              </section>

              <section className={styles.section} aria-label="收录资格">
                <h4 className={styles.sectionTitle}>收录资格</h4>
                {allBlockingPassed ? (
                  <div className={styles.passedBox}>
                    <CheckCircle2 size={18} className={styles.iconPassed} aria-hidden="true" />
                    <div>
                      <div className={styles.passedTitle}>系统检查已通过</div>
                      <div className={styles.passedDesc}>题目配置、测试数据及评测程序符合申请条件。</div>
                    </div>
                  </div>
                ) : (
                  <ul className={styles.checkList}>
                    {visibleBlockingChecks.map(item => (
                      <li key={item.code} className={styles.checkItem} data-state={item.passed ? 'passed' : 'failed'}>
                        <div className={styles.checkLead}>
                          {item.passed
                            ? <CheckCircle2 size={16} className={styles.iconPassed} aria-hidden="true" />
                            : <AlertCircle size={16} className={styles.iconFailed} aria-hidden="true" />}
                          <div className={styles.checkText}>
                            <span className={styles.checkLabel}>{item.label}</span>
                            <span className={styles.checkMessage}>{item.message}</span>
                          </div>
                        </div>
                        {!item.passed && item.actionHref && (
                          <Link prefetch={false}
                            className={styles.actionLink}
                            href={item.actionHref.replace(/^\/problems\//, `${hrefPrefix}/problems/`)}
                            onClick={onClose}
                          >
                            前往处理
                          </Link>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {precheck.willAllocatePlatformId && (
                  <ul className={styles.checkList}>
                    <li className={styles.checkItem} data-state="warning">
                      <div className={styles.checkLead}>
                        <Info size={16} className={styles.iconWarning} aria-hidden="true" />
                        <div className={styles.checkText}>
                          <span className={styles.checkMessage}>平台题库已有相同题号，审核通过后将自动分配新的平台题号。</span>
                        </div>
                      </div>
                    </li>
                  </ul>
                )}
              </section>

              <section className={styles.section} aria-label="授权确认">
                <h4 className={styles.sectionTitle}>授权确认</h4>
                <label className={styles.checkboxRow}>
                  <Input
                    type="checkbox"
                    className={styles.checkboxInput}
                    checked={authorizationConfirmed}
                    onChange={event => setAuthorizationConfirmed(event.target.checked)}
                  />
                  <span>
                    我确认本人或所属组织有权提交本题，并已取得题面、测试数据、评测程序及相关附件用于平台收录的必要授权。同意平台独立复制和维护，原题保持不变。
                  </span>
                </label>
              </section>

              <div className={styles.footer}>
                <Button type="button" variant="ghost" disabled={submitting} onClick={onClose}>取消</Button>
                <Button
                  type="button"
                  variant="primary"
                  loading={submitting}
                  disabled={!effectiveCanSubmit}
                  onClick={() => void handleSubmit()}
                >
                  {mode === 'resubmit' ? '重新提交审核' : '提交收录申请'}
                </Button>
              </div>
            </>
          )}

          {!loading && !loadError && mode === 'detail' && detail && (
            <>
              <dl className={styles.detailMeta}>
                <div className={styles.detailMetaRow}>
                  <dt>申请状态</dt>
                  <dd><StatusBadge variant={statusMeta.variant}>{statusMeta.label}</StatusBadge></dd>
                </div>
                <div className={styles.detailMetaRow}>
                  <dt>所属题库</dt>
                  <dd>
                    {detail.sourceLibraryScope === 'personal'
                      ? '个人题库'
                      : (detail.organization?.name || '组织题库')}
                  </dd>
                </div>
                <div className={styles.detailMetaRow}>
                  <dt>申请人</dt>
                  <dd>{detail.applicant?.username ? <UserIdentityLink id={detail.applicantUserId} name={detail.applicant.username} openInNewTab /> : '-'}</dd>
                </div>
                <div className={styles.detailMetaRow}>
                  <dt>提交时间</dt>
                  <dd>{new Date(detail.createdAt).toLocaleString('zh-CN')}</dd>
                </div>
                {detail.approvedProblem && (
                  <div className={styles.detailMetaRow}>
                    <dt>已收录平台题目</dt>
                    <dd>
                      {sourceDisplayLabel(detail.approvedProblem.platform, detail.approvedProblem.problemId)}（{detail.approvedProblem.visibility === 'public' ? visibilityLabels.public : visibilityLabels.private}）
                    </dd>
                  </div>
                )}
              </dl>

              {detail.reviewNote && (
                <div className={detail.status === 'REJECTED' ? styles.errorBox : styles.noticeBox}>
                  <strong>审核意见：</strong>{detail.reviewNote}
                </div>
              )}

              {detail.requestReason && (
                <section className={styles.section}>
                  <h4 className={styles.sectionTitle}>补充说明</h4>
                  <p className={styles.reasonBox}>{detail.requestReason}</p>
                </section>
              )}

              {detail.history && detail.history.length > 0 && (
                <section className={styles.section}>
                  <h4 className={styles.sectionTitle}>处理记录</h4>
                  <ul className={styles.historyList}>
                    {detail.history.map(item => (
                      <li key={item.id} className={styles.historyItem}>
                        <div className={styles.historyMain}>
                          <strong>{item.action}{item.actorName ? ` · ${item.actorName}` : ''}</strong>
                          {item.note && <span>{item.note}</span>}
                        </div>
                        <span className={styles.historyTime}>{new Date(item.createdAt).toLocaleString('zh-CN')}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              <div className={styles.footer}>
                {canWithdraw && (
                  <Button type="button" variant="outline" disabled={submitting} onClick={() => setWithdrawConfirmOpen(true)}>
                    撤回申请
                  </Button>
                )}
                <Button type="button" variant="primary" onClick={onClose}>关闭</Button>
              </div>
            </>
          )}
        </div>
      </DetailDialog>

      <ConfirmDialog
        isOpen={withdrawConfirmOpen}
        onClose={() => setWithdrawConfirmOpen(false)}
        onConfirm={() => void handleWithdraw()}
        title="撤回平台收录申请"
        message="撤回后本次审核将终止，你可以随时重新提交申请。原题目内容不受影响。"
        confirmText="确认撤回"
        danger
        loading={submitting}
      />
    </>
  )
}
