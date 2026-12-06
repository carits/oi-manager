'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { downloadProblemTestdata } from '../api/problemFilesApi'
import { listProblemTestdata } from '../api/problemJudgeSettingsApi'
import styles from './ProblemForm.unified.module.css'

const previewBytes = 16 * 1024

export function ProblemSamplePreview({ problemId, onManage }: { problemId: string; onManage: () => void }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof listProblemTestdata>> | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [previews, setPreviews] = useState<Record<number, { input: string; output: string }>>({})
  const [pending, setPending] = useState<number | null>(null)

  const load = async () => {
    setLoading(true); setError('')
    try { setData(await listProblemTestdata(problemId)) }
    catch { setError('样例读取失败') }
    finally { setLoading(false) }
  }

  const preview = async (index: number) => {
    const sample = data?.samples[index]
    if (!sample || !data) return
    const files = [sample.input, sample.output].map(name => data.files.find(file => file.source === 'sample' && file.filename === name))
    setPending(index); setError('')
    try {
      const [input, output] = await Promise.all(files.map(async file => {
        if (!file || file.size > previewBytes) throw new Error('preview unavailable')
        const result = await downloadProblemTestdata(problemId, file.id)
        return result.blob.slice(0, previewBytes).text()
      }))
      setPreviews(current => ({ ...current, [index]: { input, output } }))
    } catch { setError('样例无法预览，可到测试数据中查看文件') }
    finally { setPending(null) }
  }

  return <details className={styles.samplePreview} onToggle={event => {
    if (event.currentTarget.open && !loading) {
      setPreviews({})
      void load()
    }
  }}>
    <summary>预览样例</summary>
    <Button variant="ghost" onClick={onManage}>管理样例</Button>
    {loading && <p role="status">正在读取样例</p>}
    {error && <p role="alert">{error}</p>}
    {data && !data.samples.length && <p>暂无样例</p>}
    {data?.samples.map((sample, index) => <section key={sample.input + sample.output}>
      <h4>样例 {index + 1}</h4>
      {previews[index] ? <div className={styles.samplePair}>
        <div><strong>输入</strong><pre>{previews[index].input}</pre></div>
        <div><strong>输出</strong><pre>{previews[index].output}</pre></div>
      </div> : <Button variant="outline" onClick={() => void preview(index)} disabled={pending !== null}>
        {pending === index ? '正在读取…' : '查看输入和输出'}
      </Button>}
    </section>)}
  </details>
}
