'use client'

import { useMemo, useState } from 'react'
import hljs from 'highlight.js/lib/core'
import c from 'highlight.js/lib/languages/c'
import cpp from 'highlight.js/lib/languages/cpp'
import csharp from 'highlight.js/lib/languages/csharp'
import delphi from 'highlight.js/lib/languages/delphi'
import go from 'highlight.js/lib/languages/go'
import haskell from 'highlight.js/lib/languages/haskell'
import java from 'highlight.js/lib/languages/java'
import javascript from 'highlight.js/lib/languages/javascript'
import kotlin from 'highlight.js/lib/languages/kotlin'
import lua from 'highlight.js/lib/languages/lua'
import perl from 'highlight.js/lib/languages/perl'
import php from 'highlight.js/lib/languages/php'
import python from 'highlight.js/lib/languages/python'
import ruby from 'highlight.js/lib/languages/ruby'
import rust from 'highlight.js/lib/languages/rust'
import scala from 'highlight.js/lib/languages/scala'
import swift from 'highlight.js/lib/languages/swift'
import typescript from 'highlight.js/lib/languages/typescript'
import 'highlight.js/styles/github.css'

hljs.registerLanguage('c', c)
hljs.registerLanguage('cpp', cpp)
hljs.registerLanguage('csharp', csharp)
hljs.registerLanguage('delphi', delphi)
hljs.registerLanguage('go', go)
hljs.registerLanguage('haskell', haskell)
hljs.registerLanguage('java', java)
hljs.registerLanguage('javascript', javascript)
hljs.registerLanguage('kotlin', kotlin)
hljs.registerLanguage('lua', lua)
hljs.registerLanguage('perl', perl)
hljs.registerLanguage('php', php)
hljs.registerLanguage('python', python)
hljs.registerLanguage('ruby', ruby)
hljs.registerLanguage('rust', rust)
hljs.registerLanguage('scala', scala)
hljs.registerLanguage('swift', swift)
hljs.registerLanguage('typescript', typescript)
import { Button } from '@/components/ui/Button'
import { UserIdentityLink } from '@/features/user-profile'
import { JudgeResultBadge } from '@/components/ui/JudgeResultBadge'
import { canonicalizeJudgeResult, getLanguageLabel, judgeFailureSummary, judgeResultLabel } from '@/lib/judge-constants'
import { ojPlatformDisplayName } from '@/lib/oj-platforms'
import { SubmissionJudgeResult } from './SubmissionJudgeResult'
import type { SubmissionDetailDto } from '../model/submission-detail.types'
import type { SubmissionDetailLoadError } from '../model/useSubmissionDetail'
import styles from './SubmissionDetailContent.module.css'

const HIGHLIGHT_LANGUAGE: Record<string, string> = {
  c: 'c', cpp: 'cpp', csharp: 'csharp', java: 'java', python: 'python', pascal: 'delphi',
  go: 'go', rust: 'rust', javascript: 'javascript', typescript: 'typescript', kotlin: 'kotlin',
  ruby: 'ruby', php: 'php', lua: 'lua', perl: 'perl', scala: 'scala', swift: 'swift', haskell: 'haskell',
  '0': 'cpp', '1': 'c', '2': 'cpp', '3': 'c', '4': 'delphi', '5': 'java', '6': 'csharp',
}

function copyText(value: string) {
  if (navigator.clipboard) return navigator.clipboard.writeText(value)
  const element = document.createElement('textarea')
  element.value = value
  element.style.position = 'fixed'
  element.style.opacity = '0'
  document.body.appendChild(element)
  element.select()
  document.execCommand('copy')
  element.remove()
  return Promise.resolve()
}

export function submissionDetailTitle(detail: SubmissionDetailDto) {
  const problem = detail.problemSourceHidden || detail.problemIdentityHidden
    ? '比赛题目'
    : [detail.problemAlias || detail.problemId, detail.problemTitle].filter(Boolean).join(' · ')
  return `提交 #${detail.id} · ${detail.username}${problem ? ` · ${problem}` : ''}`
}

export function SubmissionDetailErrorState({ error, onRetry, onBack }: {
  error: SubmissionDetailLoadError
  onRetry: () => void
  onBack?: () => void
}) {
  const permanent = error.status === 403 || error.status === 404
  return (
    <div className={styles.errorState} role="alert">
      <h3 className={styles.errorTitle}>{error.status === 404 ? '提交记录不存在' : error.status === 403 ? '无法查看该提交' : '评测详情加载失败'}</h3>
      <p className={styles.errorMessage}>{error.userMessage}</p>
      {error.requestId && <details className={styles.requestId}><summary>诊断信息</summary><code>请求编号：{error.requestId}</code></details>}
      <div className={styles.errorActions}>
        {onBack && <Button variant="secondary" onClick={onBack}>{permanent ? '关闭' : '返回'}</Button>}
        {!permanent && <Button onClick={onRetry}>重试</Button>}
      </div>
    </div>
  )
}

export function SubmissionDetailContent({ detail }: { detail: SubmissionDetailDto }) {
  const [copied, setCopied] = useState(false)
  const highlighted = useMemo(() => {
    if (!detail.code) return ''
    try { return hljs.highlight(detail.code, { language: HIGHLIGHT_LANGUAGE[detail.language] || 'cpp' }).value }
    catch { return detail.code }
  }, [detail.code, detail.language])
  const shownResult = detail.hidden || detail.displayResult === 'pending' ? 'pending' : detail.result || ''
  const resultLabel = detail.hidden || detail.displayResult === 'pending'
    ? '已提交'
    : judgeResultLabel(detail.result)
  const sourceLabel = detail.sourcePlatform
    ? ojPlatformDisplayName(detail.sourcePlatform)
    : null
  const failureSummary = judgeFailureSummary(detail.result)

  return (
    <div className={styles.content}>
      <section className={styles.summary} aria-label="提交摘要">
        <div className={styles.metric}><span className={styles.metricLabel}>评测结果</span><span><JudgeResultBadge result={shownResult} label={resultLabel} variant={detail.hidden ? 'neutral' : undefined} dot={shownResult === 'queuing' || shownResult === 'judging'} /></span></div>
        {detail.judgeMode === 'oi' && !detail.hidden && <div className={styles.metric}><span className={styles.metricLabel}>分数</span><span className={styles.metricValue}>{detail.score ?? '-'}</span></div>}
        {!detail.hidden && <div className={styles.metric}><span className={styles.metricLabel}>耗时</span><span className={styles.metricValue}>{detail.timeUsed != null ? `${detail.timeUsed} ms` : '-'}</span></div>}
        {!detail.hidden && <div className={styles.metric}><span className={styles.metricLabel}>内存</span><span className={styles.metricValue}>{detail.memoryUsed != null ? `${(detail.memoryUsed / 1024).toFixed(2)} MB` : '-'}</span></div>}
        <div className={styles.metric}><span className={styles.metricLabel}>语言</span><span className={styles.metricValue}>{getLanguageLabel(detail.language)}</span></div>
        <div className={styles.metric}><span className={styles.metricLabel}>代码长度</span><span className={styles.metricValue}>{detail.codeLength} B</span></div>
        <div className={styles.metric}><span className={styles.metricLabel}>输入</span><span className={styles.metricValue}>{detail.io?.input.type === 'file' ? detail.io.input.filename : '标准输入'}</span></div>
        <div className={styles.metric}><span className={styles.metricLabel}>输出</span><span className={styles.metricValue}>{detail.io?.output.type === 'file' ? detail.io.output.filename : '标准输出'}</span></div>
      </section>

      <section className={styles.meta} aria-label="提交信息">
        <span>提交人：<UserIdentityLink id={detail.userId} name={detail.submitterName || detail.username} username={detail.username} /></span>
        <span>提交时间：{new Date(detail.submittedAt).toLocaleString('zh-CN')}</span>
        {!detail.problemSourceHidden && sourceLabel && detail.sourceProblemId && <span>来源：{sourceLabel} · {detail.sourceProblemId}</span>}
      </section>

      {!detail.hidden && detail.errorMessage && (
        canonicalizeJudgeResult(detail.result) === 'ce' ? (
          <section className={styles.compilePanel} aria-label="编译错误信息">
            <div className={styles.compileTitle}>编译错误信息</div>
            <pre className={styles.compileError}>{detail.errorMessage.trim()}</pre>
          </section>
        ) : failureSummary ? (
          <div className={styles.warning}>{failureSummary}</div>
        ) : null
      )}
      <SubmissionJudgeResult key={detail.id} judgeMode={detail.judgeMode} result={detail.result} score={detail.score} cases={detail.cases} subtasks={detail.subtasks} hidden={detail.hidden} />

      <section className={styles.codePanel} aria-label="源代码">
        <div className={styles.codeToolbar}>
          <h3 className={styles.codeTitle}>源代码</h3>
          {detail.code && <Button size="sm" variant="secondary" onClick={() => void copyText(detail.code!).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000) })}>{copied ? '已复制' : '复制代码'}</Button>}
        </div>
        {detail.code
          ? <pre className={styles.code}><code dangerouslySetInnerHTML={{ __html: highlighted }} /></pre>
          : <div className={styles.emptyCode}>{detail.canViewCode === false ? '当前账号无权查看源代码' : '该评测记录未保存源代码'}</div>}
      </section>
    </div>
  )
}
