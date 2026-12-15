'use client'

import { publicErrorMessage } from '@/lib/humanErrors'
import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { useUrlQuery } from '@/hooks/useUrlQuery'
import { BookOpenText, Search } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Input, Select } from '@/components/ui/FormControls'
import { EmptyState } from '@/components/ui/EmptyState'
import { Pagination } from '@/components/ui/Pagination'
import { BLOG_TYPE_LABELS, BLOG_VISIBILITY_LABELS, type BlogPostType, type BlogVisibility } from '../model/blog-contract'
import styles from './BlogDiscovery.module.css'
import { useAuth } from '@/features/auth'
import { isGlobalAdministrator } from '@/lib/capabilities'
import { listBlogDiscovery } from '@/features/blog/api/blogDiscoveryApi'
import type { BlogDiscoveryList } from '@oi-manager/contracts'

export function BlogDiscovery({ workspaceBasePath = '/blog', embedded = false }: { workspaceBasePath?: string; embedded?: boolean }) {
  const { user, isAuthenticated } = useAuth()
  const { searchParams, updateQuery } = useUrlQuery()
  const query = searchParams.get('blogQ') || ''
  const submittedQuery = query
  const type = searchParams.get('blogType') || ''
  const page = Math.max(1, Number(searchParams.get('blogPage') || 1) || 1)
  const [payload, setPayload] = useState<BlogDiscoveryList | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true); setError('')
    try {
      setPayload(await listBlogDiscovery({
        page,
        pageSize: 20,
        ...(submittedQuery ? { q: submittedQuery } : {}),
        ...(type ? { type: type as BlogPostType } : {}),
      }))
    } catch (reason) {
      setPayload(null)
      setError(publicErrorMessage(reason, '知识广场加载失败'))
    } finally {
      setLoading(false)
    }
  }, [page, submittedQuery, type])

  useEffect(() => { void load() }, [load])

  const isGlobalAdmin = isGlobalAdministrator(user?.accountRole)
  const managementHref = user?.accountRole === 'super_admin' ? '/admin' : '/platform-admin'
  return <main className={`${styles.page} ${embedded ? styles.embedded : ''}`}>
    <header className={styles.header}><div>{!embedded && <Link prefetch={false} href="/" className={styles.brand}>Carits</Link>}<h1>知识广场</h1></div>{isAuthenticated && !isGlobalAdmin ? <Link prefetch={false} href="/personal/blogs" className={styles.authorLink}>我的文章</Link> : isAuthenticated && isGlobalAdmin ? <Link prefetch={false} href={managementHref} className={styles.authorLink}>管理工作台</Link> : <Link prefetch={false} href={`/login?next=${encodeURIComponent(workspaceBasePath)}`} className={styles.authorLink}>登录</Link>}</header>
    <form className={styles.toolbar} onSubmit={event => { event.preventDefault(); updateQuery({ blogPage: null }) }}>
      <Input aria-label="搜索知识文章" placeholder="搜索标题、摘要或作者" value={query} onChange={event => updateQuery({ blogQ: event.target.value, blogPage: null })} />
      <Select aria-label="文章类型" value={type} onChange={event => updateQuery({ blogType: event.target.value, blogPage: null })}><option value="">全部类型</option>{Object.entries(BLOG_TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select>
      <Button type="submit" icon={<Search size={16} />}>搜索</Button>
    </form>
    {error && <div className={styles.error} role="alert">{error}<Button size="sm" variant="outline" onClick={() => void load()}>重试</Button></div>}
    {!loading && !error && !payload?.items.length ? <EmptyState icon={<BookOpenText size={32} />} title="暂时没有可见文章" description={!isAuthenticated && !submittedQuery.trim() && !type ? '登录后还可以浏览平台用户可见的知识文章。' : undefined} /> : <section className={styles.grid} aria-busy={loading}>{payload?.items.map(post => <Link prefetch={false} href={`${workspaceBasePath}/${post.slug || post.id}`} key={post.id} className={styles.card}>
      <div className={styles.meta}><span>{BLOG_TYPE_LABELS[post.type]}</span><span>{BLOG_VISIBILITY_LABELS[post.visibility]}</span></div>
      <h2>{post.currentVersion?.title || '未命名文章'}</h2>
      {post.currentVersion?.summary && <p>{post.currentVersion.summary}</p>}
      <footer><span>{post.author.username}</span><time>{post.publishedAt ? new Date(post.publishedAt).toLocaleDateString('zh-CN') : ''}</time></footer>
    </Link>)}</section>}
    {payload && payload.totalPages > 1 && <Pagination currentPage={payload.page} totalPages={payload.totalPages} total={payload.total} pageSize={payload.pageSize} onPageChange={nextPage => updateQuery({ blogPage: nextPage <= 1 ? null : String(nextPage) })} />}
  </main>
}
