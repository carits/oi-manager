'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import type { EvaluationCreditOverview } from '@oi-manager/contracts'
import { Button } from '@/components/ui/Button'
import { getEvaluationCreditOverview } from '@/features/evaluation-credits'

export function ProblemEvaluationQuota({ refreshKey, personalInsufficient }: { refreshKey: string; personalInsufficient: boolean }) {
  const [value, setValue] = useState<EvaluationCreditOverview | null>(null)
  const [error, setError] = useState(false), [reload, setReload] = useState(0)
  useEffect(() => {
    let live = true
    void getEvaluationCreditOverview().then(next => { if (live) { setValue(next); setError(false) } }).catch(() => { if (live) setError(true) })
    return () => { live = false }
  }, [refreshKey, reload])
  const available = value ? Math.max(0, Math.min(value.free.available + value.purchased.available, value.dailyLimit - value.today.consumed - value.today.reserved)) : null
  return <section aria-label="贡献评估额度">
    <strong>贡献评估额度</strong>
    {error ? <p role="alert">额度暂时无法读取<Button variant="outline" size="sm" onClick={() => setReload(count => count + 1)}>重新读取</Button></p> : value ? <p>可用 {available?.toLocaleString('zh-CN')} · 使用中 {value.today.reserved.toLocaleString('zh-CN')} · 免费额度于 {new Date(value.resetsAt).toLocaleString('zh-CN')} 恢复</p> : <p>正在读取额度…</p>}
    {personalInsufficient && <p>个人可用额度不足，可在<Link href="/account/wallet">我的钱包</Link>查看已有额度与兑换选项；平台总额度和每日使用上限仍不可突破。</p>}
  </section>
}