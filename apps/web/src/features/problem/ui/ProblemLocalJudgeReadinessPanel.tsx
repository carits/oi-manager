'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { getProblemLocalJudgeReadiness } from '../api/problemJudgeSettingsApi'
import { problemManagementHref } from '../model/problemManagementRouting'
import styles from './ProblemJudgeAssetsPanel.module.css'

const labels: Record<string, string> = {
  CONFIG_REQUIRED: '评测配置尚未应用', CONFIG_VALID: '评测配置', SCORING_VALID: '评分与分组安排',
  TESTDATA_COMPLETE: '当前正式测试文件', TESTDATA_INVENTORY_COVERAGE: '固定评测机库存覆盖当前正式文件', CHECKER_READY: '答案检查程序', INTERACTOR_READY: '交互程序',
  MANAGER_READY: '通信管理程序', TESTDATA_HOME_READY: '固定评测机上的正式数据',
  JUDGE_HOME_CONNECTED: '固定评测机在线且可接收任务', DATA_UNCHANGED: '检查期间数据未变化',
}

export function ProblemLocalJudgeReadinessPanel({ problemId, active }: { problemId: string; active: boolean }) {
  const pathname = usePathname()
  const workspace = pathname.split('/problems/')[0]
  const [state, setState] = useState<Awaited<ReturnType<typeof getProblemLocalJudgeReadiness>> | null>(null)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [reload, setReload] = useState(0)
  useEffect(() => {
    if (!active) return
    let live = true
    setLoading(true); setFailed(false)
    getProblemLocalJudgeReadiness(problemId).then(next => { if (live) setState(next) })
      .catch(() => { if (live) setFailed(true) }).finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [problemId, active, reload])
  return <section className={styles.card} aria-label="本地评测就绪检查">
    <div className={styles.actions}><h3>本地评测就绪</h3><Button variant="ghost" icon={<RefreshCw size={16} />} disabled={loading} onClick={() => setReload(value => value + 1)}>重新检查</Button></div>
    {loading && !state && <p>正在核对当前配置与文件…</p>}
    {loading && state && <p role="status">正在重新核对；下面保留上次检查结果，当前结论待确认。</p>}
    {failed && <p role="alert">检查读取失败，当前是否可评测尚未确认；下面保留上次检查结果。</p>}
    {!loading && !failed && !state && <p>尚未读取评测状态，请点击重新检查。</p>}
    {state && <>
      <p>{state.pending ? '数据正在等待安全更新，尚未生效' : state.ready ? '当前配置和文件已具备本地评测条件' : '本地评测条件尚未齐全；所有检查通过后才会进入 STABLE 可评测状态'}</p>
      <dl>{state.checks.map((check, index) => <div key={index}><dt>{labels[check.code] || '评测条件'}</dt><dd>{check.passed ? '通过' : '待处理'}{!check.passed && <Link href={problemManagementHref(workspace, problemId, { section: check.section, focus: check.focus })}>前往处理</Link>}</dd></div>)}</dl>
    </>}
  </section>
}
