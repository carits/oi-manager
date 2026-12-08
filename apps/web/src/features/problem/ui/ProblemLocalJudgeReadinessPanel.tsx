'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { RefreshCw } from 'lucide-react'
import { publicErrorMessage } from '@/lib/humanErrors'
import { useToast } from '@/components/ui/Toast'
import { Select, Textarea } from '@/components/ui/FormControls'
import { Button } from '@/components/ui/Button'
import { getPlatformProblemQualification, getProblemLocalJudgeReadiness, verifyPlatformProblemQualification } from '../api/problemJudgeSettingsApi'
import { problemManagementHref } from '../model/problemManagementRouting'
import styles from './ProblemJudgeAssetsPanel.module.css'

const labels: Record<string, string> = {
  CONFIG_REQUIRED: '评测配置', CONFIG_NOT_APPLIED: '评测配置', CONFIG_VALID: '评测配置', SCORING_VALID: '评分与分组安排',
  FORMAL_DATA_VALIDATOR: '正式数据通过输入校验',
  TESTDATA_COMPLETE: '当前正式测试文件', TESTDATA_INVENTORY_COVERAGE: '固定评测机库存覆盖当前正式文件', CHECKER_READY: '答案检查程序', INTERACTOR_READY: '交互程序',
  MANAGER_READY: '通信管理程序', TESTDATA_HOME_READY: '固定评测机上的正式数据',
  JUDGE_HOME_CONNECTED: '固定评测机在线且可接收任务', DATA_UNCHANGED: '检查期间数据未变化',
}

export function ProblemLocalJudgeReadinessPanel({ problemId, active, platformProblem }: { problemId: string; active: boolean; platformProblem?: boolean }) {
  const toast = useToast()
  const [probe, setProbe] = useState({ validInput: '', invalidInput: '', wrongSource: '', wrongLanguage: 'cpp17' as 'cpp14' | 'cpp17' | 'python3' })
  const pathname = usePathname()
  const workspace = pathname.split('/problems/')[0]
  const [state, setState] = useState<Awaited<ReturnType<typeof getProblemLocalJudgeReadiness>> | null>(null)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [reload, setReload] = useState(0)
  const [qualification, setQualification] = useState<Awaited<ReturnType<typeof getPlatformProblemQualification>> | null>(null)
  const platformWorkspace = platformProblem ?? (workspace === '/platform-admin' || workspace === '/admin')
  const [qualificationBusy, setQualificationBusy] = useState(false)
  useEffect(() => {
    if (!active) return
    let live = true
    setLoading(true); setFailed(false)
    getProblemLocalJudgeReadiness(problemId).then(next => { if (live) setState(next) })
      .catch(() => { if (live) setFailed(true) }).finally(() => { if (live) setLoading(false) })
    if (platformWorkspace) getPlatformProblemQualification(problemId).then(next => { if (live) setQualification(next) }).catch(() => { if (live) setQualification(null) })
    return () => { live = false }
  }, [problemId, active, reload, platformWorkspace])
  const verifyQualification = async () => {
    setQualificationBusy(true)
    try {
      const result = await verifyPlatformProblemQualification(problemId, qualification?.revision, probe.validInput && probe.invalidInput && probe.wrongSource ? probe : undefined)
      if (result.ok) setQualification(result.data)
      else toast.error(result.error.userMessage)
    }
    catch (error) { toast.error(publicErrorMessage(error, '资格检查失败')) }
    finally { setQualificationBusy(false) }
  }
  return <section className={styles.card} aria-label="本地评测就绪检查">
    <div className={styles.readinessHeader}><div><h3>本地评测就绪</h3><p className={styles.muted}>所有条件通过后，题目才能交给本地 Judge 执行。</p></div><Button variant="ghost" icon={<RefreshCw size={16} />} disabled={loading} onClick={() => setReload(value => value + 1)}>重新检查</Button></div>
    {loading && !state && <p>正在核对当前配置与文件…</p>}
    {loading && state && <p role="status">正在重新核对；下面保留上次检查结果，当前结论待确认。</p>}
    {failed && <p role="alert">检查读取失败，当前是否可评测尚未确认；下面保留上次检查结果。</p>}
    {!loading && !failed && !state && <p>尚未读取评测状态，请点击重新检查。</p>}
    {state && <>
      <div className={styles.readinessSummary} data-state={state.pending ? 'pending' : state.ready ? 'ready' : 'blocked'}>
        <strong>{state.pending ? '等待数据更新' : state.ready ? '已就绪' : '尚未就绪'}</strong>
        <span>{state.pending ? '数据正在安全切换，完成后请重新检查。' : state.ready ? '当前配置和正式数据可以用于本地评测。' : '还有检查项需要处理。'}</span>
      </div>
      <dl className={styles.readinessChecks}>{state.checks.filter(check => check.code !== 'DATA_UNCHANGED').map((check, index) => <div key={index}>
        <dt><span className={`${styles.readinessDot} ${check.passed ? styles.readinessDotPassed : styles.readinessDotPending}`} aria-hidden="true" />{labels[check.code] || '评测条件'}</dt>
        <dd><span className={check.passed ? styles.readinessPassed : styles.readinessPending}>{check.passed ? '通过' : '待处理'}</span>{!check.passed && <Link href={problemManagementHref(workspace, problemId, { section: check.section, focus: check.focus })}>前往处理</Link>}</dd>
      </div>)}</dl>
      {platformWorkspace && <details><summary>Hack 验证用例</summary>
        <p>反例应使已知错误程序在加入该输入后失败；非法输入应由 Validator 拒绝。验证不会采用这些数据。</p>
        <label>合法反例输入<Textarea value={probe.validInput} onChange={event => setProbe({ ...probe, validInput: event.target.value })} rows={4} /></label>
        <label>非法输入<Textarea value={probe.invalidInput} onChange={event => setProbe({ ...probe, invalidInput: event.target.value })} rows={4} /></label>
        <label>错误程序语言<Select value={probe.wrongLanguage} onChange={event => setProbe({ ...probe, wrongLanguage: event.target.value as typeof probe.wrongLanguage })}><option value="cpp17">C++17</option><option value="cpp14">C++14</option><option value="python3">Python 3</option></Select></label>
        <label>已知错误程序<Textarea value={probe.wrongSource} onChange={event => setProbe({ ...probe, wrongSource: event.target.value })} rows={8} /></label>
      </details>}
      {platformWorkspace && qualification?.checks && <ul>{qualification.checks.filter(check => !check.passed).map(check => <li key={check.code}>{check.message}</li>)}</ul>}
      {platformWorkspace && <div className={styles.actions}>
        <span>平台资格：{qualification?.status === 'qualified' ? '已通过' : qualification?.status === 'checking' ? '检查中' : qualification?.status === 'rejected' ? '未通过' : qualification?.status === 'stale' ? '资产已变化，需重新检查' : '尚未检查'}</span>
        <Button variant="outline" disabled={qualificationBusy || loading} onClick={() => void verifyQualification()}>{qualificationBusy ? '检查中…' : '生成平台资格检查'}</Button>
      </div>}
    </>}
  </section>
}
