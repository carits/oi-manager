'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/Button'
import { useAuth } from '@/features/auth'
import { listMyCollaborations } from '../api/problemContributorApi'
export function MyProblemCollaborations({ embedded = false }: { embedded?: boolean } = {}) {
  const { sessionKey } = useAuth()
  const [items, setItems] = useState<Awaited<ReturnType<typeof listMyCollaborations>>>()
  const [error, setError] = useState(false), [reload, setReload] = useState(0)
  useEffect(() => {
    let current = true
    setItems(undefined); setError(false)
    void listMyCollaborations().then(value => { if (current) setItems(value) }).catch(() => { if (current) setError(true) })
    return () => { current = false }
  }, [sessionKey, reload])
  return <section aria-label="我参与的题目">{!embedded && <h2>我参与的题目</h2>}
    <p>只显示当前有效授权；未发布题仅限指定协作者进入。程序审核启用及配置完成后，才能贡献数据。</p>
    {error ? <p role="alert">协作题目读取失败，<Button variant="ghost" onClick={() => setReload(value => value + 1)}>重试</Button></p>
      : !items ? <p role="status">正在读取协作题目</p>
        : items.length ? <ul>{items.map(item => <li key={item.id}><Link href={`/personal/problems/${item.problem.id}?tab=collaboration`}>{item.problem.title}</Link> · {({ draft: '草稿', published: '已发布', active: '已启用', archived: '已归档' } as Record<string, string>)[item.problem.status]} · {item.preset === 'asset_contributor' ? '程序与数据协作' : '数据协作'}</li>)}</ul>
          : <p>暂无有效的题目协作授权</p>}
  </section>
}
