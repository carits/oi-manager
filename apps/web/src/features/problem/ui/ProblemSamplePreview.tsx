'use client'

import { useState } from 'react'
import { ChevronRight, Copy, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { useToast } from '@/components/ui/Toast'
import { copyText } from '@/lib/clipboard'
import { downloadProblemTestdata } from '../api/problemFilesApi'
import { listProblemTestdata } from '../api/problemJudgeSettingsApi'
import styles from './ProblemForm.unified.module.css'

const previewBytes = 16 * 1024

export function ProblemSamplePreview({ problemId, onManage }: { problemId: string; onManage: () => void }) {
  const toast = useToast()
  const [data, setData] = useState<Awaited<ReturnType<typeof listProblemTestdata>> | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [previews, setPreviews] = useState<Record<number, { input: string; output: string }>>({})
  const [sampleErrors, setSampleErrors] = useState<Record<number, string>>({})
  const [pending, setPending] = useState<number | null>(null)

  const load = async () => {
    setLoading(true)
    setError('')
    try {
      setData(await listProblemTestdata(problemId))
    } catch {
      setError('样例列表读取失败，请重试')
    } finally {
      setLoading(false)
    }
  }

  const preview = async (index: number) => {
    const sample = data?.samples[index]
    if (!sample || !data) return
    const files = [sample.input, sample.output].map(name =>
      data.files.find(file => file.source === 'sample' && file.filename === name),
    )
    setPending(index)
    setSampleErrors(current => {
      if (!(index in current)) return current
      const next = { ...current }
      delete next[index]
      return next
    })
    try {
      const [input, output] = await Promise.all(files.map(async file => {
        if (!file || file.size > previewBytes) throw new Error('preview unavailable')
        const result = await downloadProblemTestdata(problemId, file.id)
        return result.blob.slice(0, previewBytes).text()
      }))
      setPreviews(current => ({ ...current, [index]: { input, output } }))
    } catch {
      setSampleErrors(current => ({
        ...current,
        [index]: '样例文件过大或读取失败，请重试或前往测试数据查看',
      }))
    } finally {
      setPending(null)
    }
  }

  const handleCopy = async (text: string, label: string) => {
    try {
      await copyText(text)
      toast.success(`已复制${label}`)
    } catch {
      toast.error('复制失败，请手动选中复制')
    }
  }

  return (
    <div className={styles.workspaceCard} id="problem-manage-samples" tabIndex={-1}>
      <div className={styles.workspaceHeader}>
        <div className={styles.workspaceTitleGroup}>
          <h3 className={styles.workspaceTitle}>样例预览</h3>
          {data && <StatusBadge variant="neutral">{data.samples.length} 组样例</StatusBadge>}
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onManage}>
          管理样例
        </Button>
      </div>

      <details
        className={styles.samplePreview}
        onToggle={event => {
          if (event.currentTarget.open && !loading) {
            setPreviews({})
            setSampleErrors({})
            void load()
          }
        }}
      >
        <summary className={styles.sampleSummary}>
          <span className={styles.sampleSummaryLeft}>
            <ChevronRight size={16} aria-hidden="true" className={styles.sampleChevron} />
            <span className={styles.fieldLabel}>展开查看题目样例</span>
          </span>
        </summary>

        <div className={styles.sampleBody}>
          {loading && <p role="status" className={styles.fieldHint}>正在读取样例…</p>}

          {error && (
            <div className={styles.inlineAlertRow} role="alert">
              <span>{error}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                icon={<RefreshCw size={14} aria-hidden="true" />}
                onClick={() => void load()}
              >
                重试
              </Button>
            </div>
          )}

          {data && !data.samples.length && (
            <div className={styles.attachmentEmpty}>暂无样例，可点击右上角「管理样例」添加。</div>
          )}

          {data?.samples.map((sample, index) => (
            <section key={`${sample.input}-${sample.output}-${index}`} className={styles.sampleCard}>
              <div className={styles.sampleCardHeader}>
                <h4 className={styles.sampleCardTitle}>样例 {index + 1}</h4>
                {!previews[index] && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void preview(index)}
                    disabled={pending !== null}
                  >
                    {pending === index ? '正在读取…' : sampleErrors[index] ? '重试读取' : '查看输入和输出'}
                  </Button>
                )}
              </div>

              {sampleErrors[index] && (
                <p role="alert" className={styles.fieldError}>{sampleErrors[index]}</p>
              )}

              {previews[index] && (
                <div className={styles.samplePair}>
                  <div className={styles.sampleBox}>
                    <div className={styles.sampleBoxHeader}>
                      <strong>输入</strong>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        icon={<Copy size={12} aria-hidden="true" />}
                        onClick={() => void handleCopy(previews[index].input, `样例 ${index + 1} 输入`)}
                      >
                        复制
                      </Button>
                    </div>
                    <pre className={styles.samplePre}>{previews[index].input}</pre>
                  </div>

                  <div className={styles.sampleBox}>
                    <div className={styles.sampleBoxHeader}>
                      <strong>输出</strong>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        icon={<Copy size={12} aria-hidden="true" />}
                        onClick={() => void handleCopy(previews[index].output, `样例 ${index + 1} 输出`)}
                      >
                        复制
                      </Button>
                    </div>
                    <pre className={styles.samplePre}>{previews[index].output}</pre>
                  </div>
                </div>
              )}
            </section>
          ))}
        </div>
      </details>
    </div>
  )
}
