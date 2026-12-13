'use client'

import { useCallback, useEffect, useState } from 'react'
import type { EndpointData, ProblemContracts } from '@oi-manager/contracts'
import { Button } from '@/components/ui/Button'
import { Input, Textarea } from '@/components/ui/FormControls'
import { useToast } from '@/components/ui/Toast'
import { publicErrorMessage } from '@/lib/humanErrors'
import { listPlatformAdmissions, submitPlatformAdmission, withdrawPlatformAdmission } from '../api/platformProblemAdminApi'

type Admission = EndpointData<typeof ProblemContracts.listPlatformAdmissions>['items'][number]
const labels: Record<string, string> = { SUBMITTED: '待审核', REVIEWING: '审核中', NEEDS_WORK: '待补充', QUALIFYING: '独立候选检查中', APPROVED: '已收录', REJECTED: '已拒绝', WITHDRAWN: '已撤回' }

export function ProblemAdmissionHistoryPanel({ problemId }: { problemId: number }) {
  const toast = useToast()
  const [items, setItems] = useState<Admission[]>([])
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [confirmed, setConfirmed] = useState<Record<string, boolean>>({})
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    setLoading(true); setError(null)
    try { setItems((await listPlatformAdmissions({ page: 1, pageSize: 20, mine: true, sourceProblemId: problemId })).items) }
    catch (cause) { setError(publicErrorMessage(cause, '申请记录加载失败')) }
    finally { setLoading(false) }
  }, [problemId])
  useEffect(() => { void load() }, [load])
  const run = async (item: Admission, action: 'submit' | 'withdraw') => {
    if (action === 'submit' && !confirmed[item.id]) {
      toast.error('请先确认授权声明')
      return
    }
    setLoading(true)
    try {
      const result = action === 'submit'
        ? await submitPlatformAdmission(item.id, item.revision, {
          authorizationConfirmed: true,
          requestReason: notes[item.id] ?? item.requestReason ?? undefined,
        })
        : await withdrawPlatformAdmission(item.id, item.revision)
      if (!result.ok) { toast.error(result.error.userMessage); return }
      toast.success(action === 'submit' ? '已补充并重新提交' : '申请已撤回')
      await load()
    } catch (cause) { toast.error(publicErrorMessage(cause, '申请操作失败')) }
    finally { setLoading(false) }
  }
  return <section aria-label="收录申请记录">
    <h3>申请记录</h3>
    {loading && <p role="status">正在读取申请记录…</p>}
    {error && <p role="alert">{error}<Button variant="ghost" size="sm" type="button" onClick={() => void load()}>重试</Button></p>}
    {!loading && !error && !items.length && <p>暂无收录申请</p>}
    {items.map(item => <article key={item.id}>
      <h4>{labels[item.status] || '状态待确认'} · v{item.revision}</h4>
      {item.reviewNote && <p>{item.reviewNote}</p>}
      {item.status === 'NEEDS_WORK' && <label>补充说明（可选）<Textarea maxLength={2000} rows={4} value={notes[item.id] ?? item.requestReason ?? ''} onChange={event => setNotes(value => ({ ...value, [item.id]: event.target.value }))} /></label>}
      {item.status === 'NEEDS_WORK' && <label><Input type="checkbox" checked={Boolean(confirmed[item.id])} onChange={event => setConfirmed(value => ({ ...value, [item.id]: event.target.checked }))} />我确认已取得本题平台收录所需授权</label>}
      {item.status === 'NEEDS_WORK' && <Button type="button" size="sm" loading={loading} disabled={!confirmed[item.id]} onClick={() => void run(item, 'submit')}>重新提交</Button>}
      {['SUBMITTED', 'REVIEWING', 'NEEDS_WORK', 'QUALIFYING'].includes(item.status) && <Button type="button" variant="secondary" size="sm" disabled={loading} onClick={() => void run(item, 'withdraw')}>撤回申请</Button>}
    </article>)}
  </section>
}
