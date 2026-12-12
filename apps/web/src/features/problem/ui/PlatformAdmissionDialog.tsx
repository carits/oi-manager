'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { AlertCircle, CheckCircle2, Info } from 'lucide-react'
import { type EndpointData, ProblemContracts } from '@oi-manager/contracts'
import { Button } from '@/components/ui/Button'
import { ConfirmDialog, DetailDialog } from '@/components/ui/Dialogs'
import { Input, Textarea } from '@/components/ui/FormControls'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { useToast } from '@/components/ui/Toast'
import { publicErrorMessage } from '@/lib/humanErrors'
import {
  createPlatformAdmission,
  getPlatformAdmission,
  precheckPlatformAdmission,
  submitPlatformAdmission,
  withdrawPlatformAdmission,
} from '../api/platformProblemAdminApi'
import styles from './PlatformAdmissionDialog.module.css'

type PrecheckData = EndpointData<typeof ProblemContracts.precheckPlatformAdmission>
type AdmissionDetail = EndpointData<typeof ProblemContracts.getPlatformAdmission>

const ADMISSION_STATUS_META: Record<string, { label: string; variant: 'neutral' | 'info' | 'warning' | 'success' | 'error' }> = {
  NOT_APPLIED: { label: '尚未申请', variant: 'neutral' },
  SUBMITTED: { label: '审核中', variant: 'info' },
  REVIEWING: { label: '审核中', variant: 'info' },
  QUALIFYING: { label: '收录处理中', variant: 'info' },
  NEEDS_WORK: { label: '等待补充', variant: 'warning' },
  APPROVED: { label: '已收录', variant: 'success' },
  REJECTED: { label: '未通过', variant: 'error' },
  WITHDRAWN: { label: '已撤回', variant: 'neutral' },
}

export function platformAdmissionStatusPresentation(status?: string | null) {
  return ADMISSION_STATUS_META[status || 'NOT_APPLIED'] || ADMISSION_STATUS_META.NOT_APPLIED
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
  const [authorName, setAuthorName] = useState('')
  const [contributors, setContributors] = useState('')
  const [organizationCredit, setOrganizationCredit] = useState('')
  const [requestReason, setRequestReason] = useState('')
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
      const prevDecl = existingDetail?.authorDeclaration
      setAuthorName(prevDecl?.authorName || precheckData.defaultAuthor.ownerName || precheckData.defaultAuthor.applicantName)
      setContributors(prevDecl?.contributors || '')
      setOrganizationCredit(prevDecl?.organizationCredit || precheckData.organizationName || '')
      setRequestReason(existingDetail?.requestReason || '')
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
    if (!requestReason.trim()) {
      toast.error('请填写收录说明')
      return
    }
    if (!authorizationConfirmed) {
      toast.error('请先勾选确认版权与收录授权声明')
      return
    }
    setSubmitting(true)
    try {
      const payload = {
        requestReason: requestReason.trim(),
        authorName: authorName.trim() || undefined,
        contributors: contributors.trim() || undefined,
        organizationCredit: organizationCredit.trim() || undefined,
        authorizationConfirmed: true,
      }
      const result = mode === 'resubmit' && detail
        ? await submitPlatformAdmission(detail.id, detail.revision, payload)
        : await createPlatformAdmission({ sourceProblemId: Number(problemId), ...payload })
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
  const effectiveCanSubmit = Boolean(
    precheck
    && (mode === 'resubmit'
      ? precheck.blockingChecks.filter(item => item.code !== 'ACTIVE_ADMISSION_EXISTS').every(item => item.passed)
      : precheck.canApply)
    && requestReason.trim()
    && authorizationConfirmed,
  )

  const modalTitle = mode === 'detail'
    ? '平台题库收录申请详情'
    : mode === 'resubmit'
      ? '修改并重新提交收录申请'
      : '申请收录至平台题库'

  const statusMeta = platformAdmissionStatusPresentation(detail?.status)
  const canWithdraw = Boolean(detail && ['SUBMITTED', 'REVIEWING', 'NEEDS_WORK'].includes(detail.status))

  return (
    <>
      <DetailDialog
        isOpen={isOpen}
        onClose={() => { if (!submitting) onClose() }}
        title={modalTitle}
        size="lg"
      >
        <div className={styles.body}>
          {loading && <div role="status">正在加载收录信息…</div>}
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

              <section className={styles.section} aria-label="题目基本信息">
                <h4 className={styles.sectionTitle}>题目信息</h4>
                <div className={styles.summaryGrid}>
                  <div className={styles.summaryItem}>
                    <span className={styles.summaryLabel}>题目名称</span>
                    <span className={styles.summaryValue}>{precheck.problem.title}</span>
                  </div>
                  <div className={styles.summaryItem}>
                    <span className={styles.summaryLabel}>来源题库</span>
                    <span className={styles.summaryValue}>
                      {precheck.sourceLibraryScope === 'personal' ? '个人题库' : (precheck.organizationName ? `组织题库 · ${precheck.organizationName}` : '组织题库')}
                    </span>
                  </div>
                  <div className={styles.summaryItem}>
                    <span className={styles.summaryLabel}>测试数据与赛制</span>
                    <span className={styles.summaryValue}>
                      {precheck.problem.judgeMode.toUpperCase()} · {precheck.problem.formalCaseCount} 组正式数据
                    </span>
                  </div>
                </div>
              </section>

              <section className={styles.section} aria-label="收录资格预检">
                <h4 className={styles.sectionTitle}>收录资格预检</h4>
                <ul className={styles.checkList}>
                  {precheck.blockingChecks
                    .filter(item => !(mode === 'resubmit' && item.code === 'ACTIVE_ADMISSION_EXISTS'))
                    .map(item => (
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
                          <Link
                            className={styles.actionLink}
                            href={item.actionHref.replace(/^\/problems\//, `${hrefPrefix}/problems/`)}
                            onClick={onClose}
                          >
                            前往处理
                          </Link>
                        )}
                      </li>
                    ))}
                  {precheck.warningChecks.filter(item => !item.passed || item.code === 'LOCAL_ID_AUTO_ALLOCATE').map(item => (
                    <li key={item.code} className={styles.checkItem} data-state="warning">
                      <div className={styles.checkLead}>
                        <Info size={16} className={styles.iconWarning} aria-hidden="true" />
                        <div className={styles.checkText}>
                          <span className={styles.checkLabel}>{item.label}（提醒项）</span>
                          <span className={styles.checkMessage}>{item.message}</span>
                        </div>
                      </div>
                      {!item.passed && item.actionHref && (
                        <Link
                          className={styles.actionLink}
                          href={item.actionHref.replace(/^\/problems\//, `${hrefPrefix}/problems/`)}
                          onClick={onClose}
                        >
                          去补充
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              </section>

              <section className={styles.section} aria-label="作者与贡献信息">
                <h4 className={styles.sectionTitle}>作者与贡献信息</h4>
                <div className={styles.formGrid}>
                  <label className={styles.field}>
                    原作者署名
                    <Input
                      value={authorName}
                      onChange={event => setAuthorName(event.target.value)}
                      maxLength={120}
                      placeholder="填写原作者名称或账号"
                    />
                  </label>
                  <label className={styles.field}>
                    贡献者（可选）
                    <Input
                      value={contributors}
                      onChange={event => setContributors(event.target.value)}
                      maxLength={500}
                      placeholder="如有数据或标程贡献者可一并注明"
                    />
                  </label>
                  {precheck.sourceLibraryScope === 'organization' && (
                    <label className={`${styles.field} ${styles.fieldFull}`}>
                      组织署名
                      <Input
                        value={organizationCredit}
                        onChange={event => setOrganizationCredit(event.target.value)}
                        maxLength={200}
                        placeholder="填写所属学校或组织名称"
                      />
                    </label>
                  )}
                </div>
              </section>

              <section className={styles.section} aria-label="收录说明">
                <label className={styles.field}>
                  收录说明 *
                  <Textarea
                    rows={4}
                    maxLength={2000}
                    value={requestReason}
                    onChange={event => setRequestReason(event.target.value)}
                    placeholder="简述题目来源、考查知识点与收录价值"
                  />
                </label>
              </section>

              <section className={styles.section} aria-label="版权与收录授权声明">
                <label className={styles.checkboxRow}>
                  <Input
                    type="checkbox"
                    className={styles.checkboxInput}
                    checked={authorizationConfirmed}
                    onChange={event => setAuthorizationConfirmed(event.target.checked)}
                  />
                  <span>
                    {precheck.sourceLibraryScope === 'organization'
                      ? '我确认已获得组织内部授权，有权提交本题题面、测试数据、评测程序及相关附件，同意平台按收录规则独立复制维护，并保留作者与组织署名。审核通过后原题目保持不变，平台题目默认设为仅授权使用。'
                      : '我确认拥有本题题面、测试数据、评测程序及相关附件的合法授权，同意平台按收录规则独立复制维护，并保留原作者署名。审核通过后原题目保持不变，平台题目默认设为仅授权使用。'}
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
                  <dt>来源题库</dt>
                  <dd>
                    {detail.sourceLibraryScope === 'personal'
                      ? '个人题库'
                      : detail.organization?.name ? `组织题库 · ${detail.organization.name}` : '组织题库'}
                  </dd>
                </div>
                <div className={styles.detailMetaRow}>
                  <dt>作者署名</dt>
                  <dd>{detail.authorDeclaration?.authorName || detail.applicant?.username || '-'}</dd>
                </div>
                <div className={styles.detailMetaRow}>
                  <dt>提交时间</dt>
                  <dd>{new Date(detail.createdAt).toLocaleString('zh-CN')}</dd>
                </div>
                {detail.authorDeclaration?.contributors && (
                  <div className={styles.detailMetaRow}>
                    <dt>贡献者</dt>
                    <dd>{detail.authorDeclaration.contributors}</dd>
                  </div>
                )}
                {detail.approvedProblem && (
                  <div className={styles.detailMetaRow}>
                    <dt>已收录平台题目</dt>
                    <dd>
                      {detail.approvedProblem.platform} {detail.approvedProblem.problemId}（{detail.approvedProblem.visibility === 'public' ? '公开题库' : '仅授权使用'}）
                    </dd>
                  </div>
                )}
              </dl>

              {detail.reviewNote && (
                <div className={detail.status === 'REJECTED' ? styles.errorBox : styles.noticeBox}>
                  <strong>审核意见：</strong>{detail.reviewNote}
                </div>
              )}

              <section className={styles.section}>
                <h4 className={styles.sectionTitle}>收录说明</h4>
                <p className={styles.reasonBox}>{detail.requestReason || '未填写'}</p>
              </section>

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
