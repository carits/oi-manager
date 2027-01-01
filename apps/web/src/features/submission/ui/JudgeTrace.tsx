'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useAuth } from '@/features/auth'
import { useResource } from '@/hooks/useResource'
import { JudgeResultBadge } from '@/components/ui/JudgeResultBadge'
import styles from './JudgeTrace.module.css'

export const clusterUrl = '/api/admin/data/judge-cluster'
export const formatMoment = (value?: string | null) => value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '—'

export interface Trace {
  id: number
  attemptNumber: number
  runNumber?: number
  judgeId: string | null
  claimConnectionId: string | null
  claimProcessBootId: string | null
  verdicts?: { caseId: number; result: string }[]
  claimHostId: string | null
  claimHostLabel: string | null
  claimPublicIp: string | null
  claimPrivateIp: string | null
  claimAddressSource: string | null
  phase: string
  active: boolean
  failed: boolean
  cancelled: boolean
  claimedAt: string | null
  finalizedAt: string | null
  resultReceivedAt: string | null
  progressReceivedAt: string | null
  elapsedMs: number | null
  result: string | null
  score: number | null
}
interface History {
  external: boolean
  runs: { number: number; current: boolean; result: string | null; score: number | null
    slot: string | null; manifest: string | null; attempts: Trace[] }[]
}

export function AttemptVerdict({ attempt }: { attempt: Trace }) {
  if (attempt.failed) return <>设施故障</>
  if (attempt.cancelled) return <>已取消</>
  return attempt.result ? <JudgeResultBadge result={attempt.result} /> : <>{attempt.phase}</>
}

export function Machine({ trace, prefix, external = false, searched = false }: {
  trace?: Trace | null; prefix: string; external?: boolean; searched?: boolean
}) {
  if (!trace) return <span>{external ? '外部评测' : '历史分配未记录'}</span>
  if (!trace.judgeId) return <span>{trace.phase}</span>
  return <div className={styles.machine}>
    <Link onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}
      href={prefix + '/judges?node=' + encodeURIComponent(trace.judgeId)}>{trace.judgeId}</Link>
    <span>{trace.claimHostId ? [trace.claimHostLabel, trace.claimHostId].join(' · ') : '主机未确认'}</span>
    <span>{[trace.claimPublicIp, trace.claimPrivateIp].filter(Boolean).join(' / ') || '历史 IP 未记录'}</span>
    {searched && <strong>命中第 {trace.runNumber} 轮 · 第 {trace.attemptNumber} 次 · <AttemptVerdict attempt={trace} /></strong>}
    <small>{trace.phase}</small>
  </div>
}

export function JudgeHistory({ id }: { id: number }) {
  const { user, sessionKey } = useAuth()
  const path = usePathname()
  const prefix = path.startsWith('/platform-admin/') ? '/platform-admin' : '/admin'
  const allowed = ['super_admin', 'platform_admin'].includes(user?.accountRole ?? '')
    && path.startsWith(prefix + '/submissions')
  const { data, error, retry } = useResource<History | null>(allowed ? clusterUrl + '/submission/' + id : null,
    { sessionKey, keepPreviousData: false })
  if (!allowed) return null
  return <section className={styles.history}>
    <h3>分配历史</h3>
    {error ? <button type="button" onClick={retry}>加载失败，重试</button>
      : data === undefined ? '正在读取分配历史…' : !data ? '暂无可查看的分配历史'
      : data.external ? '外部评测' : !data.runs.length ? '未记录历史分配' :
        data.runs.map(run => <section className={styles.round} key={run.number}>
          <div className={styles.bar}><strong>第 {run.number} 轮 · {run.current ? '当前轮' : '历史轮次'}</strong>
            {run.result && <JudgeResultBadge result={run.result} />}{run.score != null && <span>{run.score} 分</span>}</div>
          <small>{run.slot === 'STABLE' ? '正式数据' : run.slot === 'EVOLVING' ? '演进数据' : '数据槽未记录'} · 清单摘要 {run.manifest || '未记录'}</small>
          {run.attempts.map(a => <article key={a.id} className={styles.attempt}>
            <div><strong>{a.attemptNumber === 1 ? '首次分配' : '重试 · 第 ' + a.attemptNumber + ' 次尝试'}</strong>
              <Machine trace={a} prefix={prefix} />
              {a.claimConnectionId && <details><summary>连接信息</summary>
                连接 {a.claimConnectionId}<br />进程 {a.claimProcessBootId || '未记录'}
              </details>}
              {a.claimAddressSource && <small>地址来源：领取时的主机登记</small>}</div>
            <div>领取　{formatMoment(a.claimedAt)}<br />进度　{formatMoment(a.progressReceivedAt)}<br />
              回传　{formatMoment(a.resultReceivedAt)}<br />结束　{formatMoment(a.finalizedAt)}</div>
            <div><AttemptVerdict attempt={a} />{a.score != null && <div>{a.score} 分</div>}</div>
            {Boolean(a.verdicts?.length) && <details className={styles.cases}>
              <summary>查看 {a.verdicts?.length} 个测试点</summary>
              <div className={styles.bar}>{a.verdicts?.map((v, i) => <span key={i}>用例 {v.caseId} <JudgeResultBadge result={v.result} /></span>)}</div>
            </details>}
          </article>)}
        </section>)}
  </section>
}
