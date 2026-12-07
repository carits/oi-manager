'use client'

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { RefreshCw } from 'lucide-react'
import type { EndpointData, ProblemContracts } from '@oi-manager/contracts'
import { Button } from '@/components/ui/Button'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { publicErrorMessage } from '@/lib/humanErrors'
import { getProblemReleaseWorkbench } from '../api/problemJudgeSettingsApi'
import styles from './ProblemReleaseWorkbench.module.css'

type Workbench = EndpointData<typeof ProblemContracts.getReleaseWorkbench>
type Check = Workbench['sections']['localReadiness']['checks'][number]

const statusLabels: Record<Check['status'], string> = {
  passed: '通过', failed: '失败', pending: '待处理', checking: '检查中', not_applicable: '不适用', evidence_expired: '证据过期',
}
const statusVariants: Record<Check['status'], 'success' | 'error' | 'warning' | 'info' | 'neutral'> = {
  passed: 'success', failed: 'error', pending: 'warning', checking: 'info', not_applicable: 'neutral', evidence_expired: 'error',
}
const sectionLabels = {
  local: '本地评测就绪', evaluator: '评测程序验证', data: '数据质量与 Hack 验证', admission: '平台准入审核', publication: '正式发布',
}

function CheckRow({ item, hrefPrefix }: { item: Check; hrefPrefix: string }) {
  const actionHref = item.action?.href?.replace(/^\/problems\//, `${hrefPrefix}/problems/`) || null
  return <article className={styles.checkRow} data-status={item.status}>
    <div className={styles.checkTitle}><strong>{item.name}</strong><StatusBadge variant={statusVariants[item.status]}>{statusLabels[item.status]}</StatusBadge></div>
    <p>{item.purpose}</p>
    <dl className={styles.meta}>
      <div><dt>绑定资产</dt><dd>{item.asset.version || item.asset.id || '未绑定'}</dd></div>
      <div><dt>执行结果</dt><dd>{item.execution.summary || item.execution.result || '尚未执行'}</dd></div>
      <div><dt>证据</dt><dd>{item.evidence.id ? `${item.evidence.id}${item.evidence.version ? ` · ${item.evidence.version}` : ''}` : '暂无证据'}</dd></div>
      <div><dt>检查时间</dt><dd>{item.checkedAt ? new Date(item.checkedAt).toLocaleString('zh-CN') : '暂无'}</dd></div>
    </dl>
    {item.failureReason && <p className={styles.failure}>{item.failureReason}</p>}
    {item.action && actionHref && <Link className={styles.action} href={actionHref}>{item.action.label}</Link>}
    <details className={styles.evidence}><summary>查看证据详情</summary><p>证据摘要 · {item.evidence.summary || '暂无摘要'}</p><p>资产 SHA-256 · {item.asset.sha256 || '暂无'}</p><p>任务 ID · {item.execution.jobId || '暂无'}</p></details>
  </article>
}

function Section({ title, status, checks, hrefPrefix, children }: { title: string; status: Check['status']; checks: Check[]; hrefPrefix: string; children?: ReactNode }) {
  return <section className={styles.section} aria-label={title}><div className={styles.sectionHeader}><h3>{title}</h3><StatusBadge variant={statusVariants[status]}>{statusLabels[status]}</StatusBadge></div>{children}<div className={styles.checks}>{checks.map(item => <CheckRow key={item.code} item={item} hrefPrefix={hrefPrefix} />)}</div></section>
}

export function ProblemReleaseWorkbench({ problemId, active = true }: { problemId: string; active?: boolean }) {
  const pathname = usePathname()
  const hrefPrefix = pathname.split('/problems/')[0] || ''
  const [data, setData] = useState<Workbench | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    setLoading(true); setError('')
    try { setData(await getProblemReleaseWorkbench(problemId)) } catch (cause) { setError(publicErrorMessage(cause, '发布检查读取失败')) } finally { setLoading(false) }
  }, [problemId])
  useEffect(() => { if (active) void load() }, [active, load])
  if (!active) return null
  if (loading && !data) return <section className={styles.card} aria-label="发布与准入审核"><p role="status">正在读取发布检查…</p></section>
  if (error && !data) return <section className={styles.card} aria-label="发布与准入审核"><p role="alert">{error}</p><Button variant="outline" onClick={() => void load()}>重试</Button></section>
  if (!data) return null
  const { overview, sections } = data
  return <div className={styles.workbench}>
    <section className={styles.overview} aria-label="发布总览"><div><h2>发布总览</h2><p>所有检查项通过后，服务端才会允许进入下一阶段。</p></div><div className={styles.overviewActions}><StatusBadge variant={statusVariants[overview.status]}>{statusLabels[overview.status]}</StatusBadge><Button variant="ghost" icon={<RefreshCw size={16} />} disabled={loading} onClick={() => void load()}>重新检查</Button></div><dl className={styles.overviewMeta}><div><dt>待处理项</dt><dd>{overview.blockingCount}</dd></div><div><dt>最近检查</dt><dd>{new Date(overview.checkedAt).toLocaleString('zh-CN')}</dd></div></dl>{error && <p role="alert" className={styles.failure}>{error}</p>}</section>
    <Section title={sectionLabels.local} status={sections.localReadiness.status} checks={sections.localReadiness.checks} hrefPrefix={hrefPrefix} />
    <section className={styles.section} aria-label={sectionLabels.evaluator}><div className={styles.sectionHeader}><h3>{sectionLabels.evaluator}</h3><StatusBadge variant={statusVariants[sections.evaluatorVerification.status]}>{statusLabels[sections.evaluatorVerification.status]}</StatusBadge></div><div className={styles.programs}>{sections.evaluatorVerification.programs.map(program => <article className={styles.program} key={`${program.kind}-${program.orderIndex ?? 'main'}`}><div className={styles.programHeader}><strong>{program.name}</strong><StatusBadge variant={program.applicable ? 'info' : 'neutral'}>{program.applicable ? '适用' : '不适用'}</StatusBadge></div><div className={styles.checkGrid}><CheckRow item={program.compile} hrefPrefix={hrefPrefix} /><CheckRow item={program.preflight} hrefPrefix={hrefPrefix} /><CheckRow item={program.formalDataValidation} hrefPrefix={hrefPrefix} /></div></article>)}</div></section>
    <Section title={sectionLabels.data} status={sections.dataQualityHack.status} checks={sections.dataQualityHack.checks} hrefPrefix={hrefPrefix}><p className={styles.note}>{sections.dataQualityHack.notes.join(' ')}</p></Section>
    <Section title={sectionLabels.admission} status={sections.admission.status} checks={sections.admission.checks} hrefPrefix={hrefPrefix}><p className={styles.note}>{sections.admission.applicable ? '资格检查、平台人工审核和正式发布分别记录。' : '当前题库范围不适用平台准入审核。'}</p>{sections.admission.admission && <Link className={styles.action} href={`/platform-admin/platform-admissions?admission=${encodeURIComponent(sections.admission.admission.id)}`}>打开平台收录中心</Link>}</Section>
    <Section title={sectionLabels.publication} status={sections.publication.status} checks={sections.publication.checks} hrefPrefix={hrefPrefix}><p className={styles.note}>{sections.publication.applicable ? (sections.publication.canPublish ? '当前资产快照已满足发布前检查。点击正式发布时服务端会再次核验。' : sections.publication.reasons.join('；')) : '个人题库使用启用流程。'}</p><div className={styles.assetList}>{sections.publication.assets.map((asset, index) => <span key={`${asset.kind}-${index}`}>{asset.kind} · {asset.version || '未绑定'}</span>)}</div></Section>
    <section className={styles.section} aria-label="质量报告与历史记录"><div className={styles.sectionHeader}><h3>质量报告与历史记录</h3><StatusBadge variant="neutral">{sections.history.length} 条记录</StatusBadge></div>{sections.history.length ? <ol className={styles.history}>{sections.history.map(item => <li key={`${item.type}-${item.id}`}><strong>{item.summary}</strong><span>{new Date(item.createdAt).toLocaleString('zh-CN')} · {item.status}</span></li>)}</ol> : <p className={styles.note}>暂无历史记录。</p>}</section>
  </div>
}
