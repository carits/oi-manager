'use client'

import { getLanguageLabel } from '@/lib/judge-constants'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useAuth } from '@/features/auth'
import { Drawer } from '@/components/ui/Drawer'
import { PageFrame } from '@/components/ui/PageFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/FormControls'
import { useResource } from '@/hooks/useResource'
import { AttemptVerdict, clusterUrl, formatMoment, type Trace } from './JudgeTrace'
import styles from './JudgeTrace.module.css'

interface Task extends Trace {
  JudgeRun: { runNumber: number; Submission: { id: number; language: string; problemId: string; User: { username: string } } }
}
interface EventRow {
  occurredAt: string; judgeId: string; kind: string; hostLabel: string | null; hostId: string | null
  peerIp: string | null; connectionId: string | null; processBootId: string | null; lastSeenAt: string | null
  publicIp: string | null; privateIp: string | null; version: string | null
}
interface NodeInfo {
  judgeId: string; online: boolean; status: string; lastSeenAt: string | null
  hostLabel: string | null; hostId: string | null; privateIp: string | null; publicIp: string | null
  expected: { hostId: string; hostLabel: string } | null; peerIp: string | null; version: string | null
  connectionId: string | null; processBootId: string | null; mount: string | null; writable: boolean | null
  assigned: number; verified: number; abnormal: number; pending: number
  occupied: number | null; concurrency: number | null; auxiliary: number | null; submissions: Task[]; latest: Task | null
}
interface Overview { timestamp: string; nodes: NodeInfo[]; incidents: EventRow[]; queued: number }
interface Details {
  events: EventRow[]; attempts: Task[]; more: boolean
  problems: { problemId: number; dataState: string; dataErrorCode: string | null; dataVerifiedAt: string | null
    Problem: { problemId: string; title: string } }[]
}

const eventLabel: Record<string, string> = {
  REGISTERED: '首次连接', RECONNECTED: '重新连接', DISCONNECTED: '断开连接',
  MISMATCH: '登记身份不符，已拒绝', DUPLICATE: '重复注册，已拒绝', INVALID: '注册失败',
  QUERY_TIMEOUT: '程序验证查询超时', START_TIMEOUT: '启动领取事务超时', ABNORMAL_CLOSE: '连接异常断开',
  DENIED: '凭据核验失败，已拒绝', REAUTH: '重复认证，已拒绝',
}
function dataIssue(reason: string | null) {
  if (!reason) return '需要当前连接重新确认清单'
  if (reason.includes('UNHASHED')) return '文件缺少哈希'
  if (reason.includes('HASH_MISMATCH')) return '文件或清单摘要不一致'
  if (reason.includes('SIZE_MISMATCH')) return '文件大小不一致'
  if (reason.includes('OBJECT_MISSING') || reason.includes('DB_ONLY')) return '缺少对应的数据文件'
  if (reason.includes('JUDGE_CONNECTION_CLOSED')) return '连接断开，清单已过期'
  return '清单有差异，展开查看诊断信息'
}

const tabs = { attempts: '执行记录', events: '连接事件', data: '数据核验' }
type Tab = keyof typeof tabs
const issue = (n: NodeInfo) => !n.online || n.status !== '空闲' && n.status !== '执行中' && n.status !== '已满'
  || n.abnormal > 0 || n.pending > 0 || !n.hostId || n.writable === false || n.expected?.hostId !== n.hostId
const address = (n: NodeInfo) => [n.publicIp, n.privateIp].filter(Boolean).join(' / ') || '主机 IP 未知'
const capacity = (n: NodeInfo) => n.occupied == null ? '—' : n.occupied + ' / ' + n.concurrency
const linkTo = (prefix: string, a: Task) => prefix + '/submissions/' + a.JudgeRun.Submission.id

function TaskRows({ tasks, prefix }: { tasks: Task[]; prefix: string }) {
  return tasks.length ? tasks.map(a => {
    const s = a.JudgeRun.Submission
    return <article key={a.id} className={styles.entry}>
      <div className={styles.bar}><Link href={linkTo(prefix, a)}>#{s.id}</Link>
        <span>{s.User.username} · {s.problemId} · {getLanguageLabel(s.language)}</span><AttemptVerdict attempt={a} /></div>
      <p>第 {a.JudgeRun.runNumber} 轮 · 第 {a.attemptNumber} 次　{a.phase}　{a.elapsedMs == null ? '耗时未知' : (a.elapsedMs / 1000).toFixed(1) + ' 秒'}</p>
      <small>领取 {formatMoment(a.claimedAt)}　结束 {formatMoment(a.finalizedAt)}</small>
      <p>{a.claimHostLabel || '身份未确认'} · {[a.claimPublicIp, a.claimPrivateIp].filter(Boolean).join(' / ') || '领取时 IP 未记录'}</p>
    </article>
  }) : <p>暂无提交</p>
}

function NodeDetails({ node, close, prefix }: { node: NodeInfo; close: () => void; prefix: string }) {
  const { sessionKey } = useAuth()
  const initial = useSearchParams().get('tab')
  const [tab, setTab] = useState<Tab>(initial === 'events' || initial === 'data' ? initial : 'attempts')
  const [page, setPage] = useState(1)
  const [draft, setDraft] = useState('')
  const [submission, setSubmission] = useState('')
  const params = new URLSearchParams({ tab, page: String(page) })
  if (tab === 'attempts' && submission) params.set('submissionId', submission)
  const { data, error, retry } = useResource<Details>(clusterUrl + '/node/' + encodeURIComponent(node.judgeId) + '?' + params,
    { sessionKey, keepPreviousData: false, refreshInterval: page === 1 && tab === 'attempts' ? 15000 : 0 })
  return <Drawer isOpen title={node.judgeId} onClose={close} description={node.status + ' · 占用 ' + capacity(node)}>
    <div className={styles.monitor}>
      <dl className={styles.facts}>
        <dt>预期主机</dt><dd>{node.expected ? node.expected.hostLabel + ' · ' + node.expected.hostId : '未登记'}</dd>
        <dt>最近核验主机</dt><dd>{node.hostId ? node.hostLabel + ' · ' + node.hostId : '身份未确认'}</dd>
        <dt>登记公网 IP</dt><dd>{node.publicIp || '未知'}</dd>
        <dt>登记内网 IP</dt><dd>{node.privateIp || '未知'}</dd>
        <dt>连接对端</dt><dd>{node.peerIp || '未知'}</dd>
        <dt>最近心跳</dt><dd>{formatMoment(node.lastSeenAt)}</dd>
        <dt>运行版本</dt><dd>{node.version || '未知'}</dd>
        <dt>数据目录</dt><dd>{node.mount || '未报告'} · {node.writable == null ? '写入状态未知' : node.writable ? '可写' : '不可写'}</dd>
      </dl>
      <div className={styles.bar}>{(Object.keys(tabs) as Tab[]).map(key =>
        <Button key={key} size="sm" variant={tab === key ? 'primary' : 'secondary'} aria-pressed={tab === key}
          onClick={() => { setTab(key); setPage(1) }}>{tabs[key]}</Button>)}</div>
      {tab === 'attempts' && <>
        <h3>当前提交 · {node.submissions.length}　其他任务 · {node.auxiliary ?? '未知'}</h3>
        <TaskRows tasks={node.submissions} prefix={prefix} />
        <div className={styles.bar}><h3>领取记录</h3><Link href={prefix + '/submissions?traceNode=' + encodeURIComponent(node.judgeId)}>查看评测记录 →</Link></div>
        <form className={styles.bar} onSubmit={e => { e.preventDefault(); setPage(1); setSubmission(draft.trim()) }}>
          <Input aria-label="提交号" placeholder="按提交号查找" value={draft} pattern="[0-9]*" onChange={e => setDraft(e.target.value)} />
          <Button type="submit" size="sm">筛选</Button>
          <Button type="button" size="sm" variant="secondary" onClick={() => { setPage(1); setDraft(''); setSubmission('') }}>重置</Button>
        </form>
      </>}
      {error ? <Button onClick={retry}>读取失败，重试</Button> : !data ? <p>正在加载…</p> : <>
        {tab === 'attempts' && <TaskRows tasks={data.attempts} prefix={prefix} />}
        {tab === 'events' && (data.events.length ? data.events.map((event, i) =>
          <details className={styles.entry} key={i + event.occurredAt}>
            <summary>{formatMoment(event.occurredAt)}　{eventLabel[event.kind] || '连接变更'}</summary>
            <p>核验主机：{event.hostLabel || '未确认'} · {event.hostId || '—'}</p>
            <p>公网：{event.publicIp || '未知'}　内网：{event.privateIp || '未知'}　对端：{event.peerIp || '未知'}</p>
            <p>连接：{event.connectionId || '—'}<br />启动：{event.processBootId || '—'}<br />
              版本：{event.version || '—'}　心跳：{formatMoment(event.lastSeenAt)}</p>
          </details>) : <p>暂无连接事件</p>)}
        {tab === 'data' && <>
          <p>通过 {node.verified} · 异常 {node.abnormal} · 待核验或过期 {node.pending}</p>
          {data.problems.length ? data.problems.map(p => <div className={styles.entry} key={p.problemId}>
            <strong>#{p.problemId}　{p.Problem.title}</strong>
            <p>{p.dataState === 'ERROR' ? '核验异常' : '等待重新核验'}　最近验证 {formatMoment(p.dataVerifiedAt)}</p>
            <p>{dataIssue(p.dataErrorCode)}</p>
            {p.dataErrorCode && <details><summary>诊断信息</summary>{p.dataErrorCode}</details>}
          </div>) : <p>当前没有需要处理的清单</p>}
        </>}
        <div className={styles.bar}>
          <Button size="sm" variant="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>上一页</Button>
          第 {page} 页
          <Button size="sm" variant="secondary" disabled={!data.more} onClick={() => setPage(page + 1)}>下一页</Button>
          <Button size="sm" variant="text" onClick={retry}>刷新明细</Button>
        </div>
      </>}
    </div>
  </Drawer>
}

export function JudgeMonitor() {
  const { sessionKey, user } = useAuth()
  const prefix = usePathname().startsWith('/platform-admin/') ? '/platform-admin' : '/admin'
  const params = useSearchParams()
  const router = useRouter()
  const [queue, setQueue] = useState(false)
  const [issuesOnly, setIssuesOnly] = useState(false)
  const [offline, setOffline] = useState(false)
  useEffect(() => {
    const changed = () => setOffline(!navigator.onLine)
    changed()
    window.addEventListener('online', changed)
    window.addEventListener('offline', changed)
    return () => { window.removeEventListener('online', changed); window.removeEventListener('offline', changed) }
  }, [])
  const allowed = ['super_admin', 'platform_admin'].includes(user?.accountRole ?? '')
  const { data, error, retry, isValidating } = useResource<Overview>(allowed && !queue ? clusterUrl + '/live' : null,
    { sessionKey, refreshInterval: 5000, dedupingInterval: 2000, keepPreviousData: false })
  const selected = params.get('node')
  const date = data ? formatMoment(data.timestamp) : ''
  const nodes = data?.nodes || []
  const totals = nodes.reduce((s, n) => ({ online: s.online + Number(n.online), active: s.active + n.submissions.length,
    bad: s.bad + n.abnormal, assigned: s.assigned + n.assigned, pending: s.pending + n.pending, verified: s.verified + n.verified }),
    { online: 0, active: 0, bad: 0, assigned: 0, pending: 0, verified: 0 })
  const focus = nodes.find(n => n.judgeId === selected)
  const show = (id?: string, tab: Tab = 'attempts') => {
    const state = new URLSearchParams()
    if (id) state.set('node', id)
    if (id && tab !== 'attempts') state.set('tab', tab)
    router.replace(prefix + '/judges' + (state.size ? '?' + state : ''), { scroll: false })
  }
  const visible = nodes.filter(n => !issuesOnly || issue(n) || data?.incidents.some(event => event.judgeId === n.judgeId))
  if (!allowed) return null
  return <PageFrame>
    <PageHeader title="评测机" actions={<Link href={prefix + '/submissions'}>评测记录 →</Link>} />
    <div className={styles.monitor}>
      <div className={styles.bar}>
        <Button size="sm" variant={queue ? 'secondary' : 'primary'} onClick={() => setQueue(false)}>评测机总览</Button>
        <Button size="sm" variant={queue ? 'primary' : 'secondary'} onClick={() => setQueue(true)}>任务队列</Button>
      </div>
      {allowed && queue && <VerificationQueue sessionKey={sessionKey} />}
      {(offline || error) && <div role="alert" className={styles.warning}>刷新中断 · {date ? '最后更新 ' + date : '暂时无法读取节点状态'} <Button size="sm" variant="secondary" onClick={retry}>重试</Button></div>}
      {!queue && !data && !error && <p>正在读取评测机状态…</p>}
      {!queue && data && <>
        {data.incidents.map((event, i) => <div className={styles.warning} key={event.occurredAt + i}>
          <button type="button" onClick={() => show(event.judgeId, 'events')}>{event.judgeId}</button> · {eventLabel[event.kind] || '注册被拒绝'}　
          预期 {nodes.find(n => n.judgeId === event.judgeId)?.expected?.hostId || '未登记'}　对端 {event.peerIp ?? '未知'}　{formatMoment(event.occurredAt)}
        </div>)}
        <div className={styles.metrics}>{[
          ['在线评测机', totals.online + ' / ' + nodes.length], ['进行中的提交', totals.active],
          ['等待分配', data.queued], ['数据清单异常', totals.bad + ' / ' + totals.assigned],
        ].map(([label, number]) => <div key={label}><span>{label}</span><strong>{number}</strong></div>)}</div>
        <div className={styles.bar}>
          <Button size="sm" variant={!issuesOnly ? 'primary' : 'secondary'} onClick={() => setIssuesOnly(false)}>全部 {nodes.length}</Button>
          <Button size="sm" variant={issuesOnly ? 'primary' : 'secondary'} onClick={() => setIssuesOnly(true)}>仅看异常</Button>
          <span>清单通过 {totals.verified} · 待核验或过期 {totals.pending}</span>
          <span className={styles.refresh}>更新于 {date}</span>
          <Button variant="secondary" size="sm" onClick={retry} loading={isValidating}>刷新</Button>
        </div>
        <div className={styles.grid}>
          <div className={styles.head}><span>节点 ID</span><span>实际主机 / 登记 IP</span><span>心跳</span><span>接单状态</span><span>占用 / 并发</span><span>数据核验</span><span>最近回传</span></div>
          {visible.map(n => <div className={styles.row} key={n.judgeId}>
            <div><button type="button" onClick={() => show(n.judgeId)}>{n.judgeId}</button><small>预期 {n.expected?.hostId || '未登记'}</small></div>
            <div><strong>{n.hostId ? n.hostLabel + ' · ' + n.hostId : '身份未确认'}</strong><small>{address(n)}</small></div>
            <div data-label="心跳"><span className={n.online ? styles.on : styles.off}>{n.online ? '在线' : '离线'}</span><small>{formatMoment(n.lastSeenAt)}</small></div>
            <div data-label="接单状态">{n.status}</div>
            <div data-label="占用 / 并发">{capacity(n)}</div>
            <div data-label="数据核验"><button type="button" onClick={() => show(n.judgeId, 'data')}>{n.abnormal} 异常</button><small>{n.pending} 待核验</small></div>
            <div data-label="最近回传">{n.latest ? <Link href={linkTo(prefix, n.latest)}>#{n.latest.JudgeRun.Submission.id} <AttemptVerdict attempt={n.latest} /></Link> : '暂无'}</div>
          </div>)}
          {!visible.length && <p>{issuesOnly ? '当前没有异常节点' : '暂无评测机登记'}</p>}
        </div>
        {focus && <NodeDetails key={focus.judgeId + ':' + params.get('tab')} node={focus} close={() => show()} prefix={prefix} />}
        {selected && !focus && <Button variant="secondary" onClick={() => show()}>节点未登记，返回总览</Button>}
      </>}
    </div>
  </PageFrame>
}

interface Backlog {
  timestamp: string; total: number; oldest: string | null; unassigned: number
  groups: { judgeId: string | null; count: number; problems: number; first: number; examples: number[]; oldest: string; reason: string }[]
  candidates: { judgeId: string; online: boolean; requiresHome: boolean; homeCandidates: number; eligible: number | null; flexible: number | null }[]
  errors: { judgeId: string; count: number; kind: string; time: string }[]
  recent: { judgeId: string; occurredAt: string; kind: string }[]
}

const queueReason: Record<string, string> = {
  limit: '已耗尽领取次数', batch: '早于当前导入批次', mode: '任务类型不支持', unassigned: '无数据归属',
  data: '归属数据未就绪', offline: '归属节点不可用', assigned: '归属与数据初筛通过',
}

function VerificationQueue({ sessionKey }: { sessionKey: string | null }) {
  const { data, error, retry, isValidating } = useResource<Backlog>(clusterUrl + '/verification',
    { sessionKey, refreshInterval: 0, keepPreviousData: false, dedupingInterval: 2000 })
  if (!data) return error ? <Button onClick={retry}>读取失败，重试</Button> : <p>正在统计任务…</p>
  const events = (kind: string) => data.errors.reduce((sum, group) =>
    sum + (kind === group.kind ? group.count : 0), 0)
  const waiting = data.oldest ? Math.max(0, Math.floor((Date.parse(data.timestamp) - Date.parse(data.oldest)) / 60000)) : null
  return <section className={styles.monitor}>
    <div className={styles.bar}><h3>程序验证队列</h3>
      <span className={styles.refresh}>{error ? '刷新失败，最后更新 ' : '统计于 '}{formatMoment(data.timestamp)}</span>
      <Button size="sm" variant="secondary" loading={isValidating} onClick={retry}>刷新统计</Button>
    </div>
    <div className={styles.metrics}>{[
      ['排队中 · 有剩余次数', data.total], ['无题目归属', data.unassigned],
      ['近一小时领取超时', events('START_TIMEOUT') + events('QUERY_TIMEOUT')],
      ['近一小时异常断连', events('ABNORMAL_CLOSE')],
    ].map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
    <div className={styles.grid}>
      <div className={styles.bar}><h3>各节点候选</h3><span>最长等待 {waiting == null ? '—' : waiting + ' 分钟'}</span></div>
      {data.candidates.map(node => <div key={node.judgeId} className={styles.entry}>
        <strong>{node.judgeId}</strong> · {node.online ? '在线' : '不可接单'}
        <p>本机候选 {node.eligible ?? '未知'} 项，其中无归属 {node.flexible ?? '未知'} 项 · 原归属初筛 {node.homeCandidates} 项</p>
        <small>{node.requiresHome ? '仅限已归属题目' : '可跨节点执行独立编译和快照预检'}</small>
      </div>)}
      <p>跨节点候选可能重叠。最终领取还需核对权限、快照、依赖语言、配置与空余资源。</p>
    </div>
    <section><h3>队列分布</h3>
      <p>无归属仅表示尚未指定题目数据归属。每台机器可领取的快照任务可能重叠，不能将候选数直接相加。</p>
      {data.groups.map(g => <div key={g.judgeId + ':' + g.reason} className={styles.entry}>
        <strong>{g.judgeId || '未分配节点'} · {queueReason[g.reason] || '待检查'}</strong>　{g.count} 项 · {g.problems} 道题
        <p>最早入队 {formatMoment(g.oldest)} · 示例题目 #{g.first} · 任务号 {g.examples.map(id => '#' + id).join('、')}</p>
      </div>)}
      {!data.groups.length && <p>当前没有排队的程序验证</p>}
    </section>
    <section><h3>最近一小时的超时与异常断连</h3>
      {data.errors.map(e => <p key={e.judgeId + e.kind}>{e.judgeId} · {eventLabel[e.kind] ?? '连接异常'} · {e.count} 次，最近 {formatMoment(e.time)}</p>)}
      {data.recent.length ? data.recent.map((e, i) => <div className={styles.entry} key={i}>
        {formatMoment(e.occurredAt)}　{e.judgeId}　{eventLabel[e.kind] || '连接异常'}
      </div>) : <p>最近一小时未记录超时或异常断连</p>}
    </section>
  </section>
}
