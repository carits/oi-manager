'use client'
import type { TagAdminTaxonomy } from '@oi-manager/contracts'
import { useState } from 'react'
import Link from 'next/link'
import { Eye, Plus, RefreshCw } from 'lucide-react'
import type { TagAdminTag } from '@oi-manager/contracts'
import { useAuth } from '@/features/auth'
import { useFeatureResource } from '@/hooks/data/useFeatureResource'
import { PageFrame } from '@/components/ui/PageFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import { Button } from '@/components/ui/Button'
import { FormField } from '@/components/ui/FormField'
import { Input, Select } from '@/components/ui/FormControls'
import { Table } from '@/components/ui/Table'
import { Tabs } from '@/components/ui/Tabs'
import { Pagination } from '@/components/ui/Pagination'
import { Empty } from '@/components/ui/Empty'
import { SkeletonRegion } from '@/components/ui/AsyncRegion'
import { ActionMenu, ActionMenuItem } from '@/components/management/ManagementList'
import { problemTagsAdminApi as api } from '../api/problemTagsAdminApi'
import { definition, dimensionLabel, dimensions, reviewHref, statusLabel, statuses, taxonomyStatusLabel } from '../model/presentation'
import { TagEditor } from './TagEditor'
import { TaxonomyEditor } from './TaxonomyEditor'
import { PrerequisitesEditor } from './PrerequisitesEditor'
import { LifecycleDialog, type LifecycleAction } from './LifecycleDialog'
import { HistoryView, Summary } from './HistoryView'
import styles from './Admin.module.css'
import { TagDetails } from './TagDetails'
import { useUrlQuery } from '@/hooks/useUrlQuery'

export function ProblemTagsAdminPage() {
  const { sessionKey, user } = useAuth()
  const allowed = user?.accountRole === 'platform_admin' || user?.accountRole === 'super_admin'
  const { searchParams, updateQuery } = useUrlQuery()
  const requestedTab = searchParams.get('tagTab')
  const tab: 'dictionary' | 'review' | 'history' = requestedTab === 'review' || requestedTab === 'history' ? requestedTab : 'dictionary'
  const taxonomyValue = Number(searchParams.get('taxonomy'))
  const taxonomyId = Number.isSafeInteger(taxonomyValue) && taxonomyValue > 0 ? taxonomyValue : null
  const q = searchParams.get('tagQ') || ''
  const dimension = (searchParams.get('tagDimension') || '') as TagAdminTag['dimension'] | ''
  const status = (searchParams.get('tagStatus') || '') as TagAdminTag['status'] | ''
  const pageValue = Number(searchParams.get('tagPage'))
  const queuePageValue = Number(searchParams.get('tagQueuePage'))
  const historyPageValue = Number(searchParams.get('tagHistoryPage'))
  const page = Number.isSafeInteger(pageValue) && pageValue > 0 ? pageValue : 1
  const queuePage = Number.isSafeInteger(queuePageValue) && queuePageValue > 0 ? queuePageValue : 1
  const historyPage = Number.isSafeInteger(historyPageValue) && historyPageValue > 0 ? historyPageValue : 1
  const setTab = (value: 'dictionary' | 'review' | 'history') => updateQuery({ tagTab: value === 'dictionary' ? null : value })
  const setPage = (value: number) => updateQuery({ tagPage: value > 1 ? String(value) : null })
  const setQueuePage = (value: number) => updateQuery({ tagQueuePage: value > 1 ? String(value) : null })
  const setHistoryPage = (value: number) => updateQuery({ tagHistoryPage: value > 1 ? String(value) : null })
  const [historyTag, setHistoryTag] = useState<TagAdminTag | null>(null)
  const [editor, setEditor] = useState<{ tag?: TagAdminTag } | null>(null)
  const [taxonomyEditor, setTaxonomyEditor] = useState<{ taxonomy?: TagAdminTaxonomy } | null>(null)
  const [detail, setDetail] = useState<TagAdminTag | null>(null)
  const [graph, setGraph] = useState<TagAdminTag | null>(null)
  const [lifecycle, setLifecycle] = useState<LifecycleAction | null>(null)
  const taxonomies = useFeatureResource('tag-admin-taxonomies', sessionKey, api.taxonomies, { enabled: allowed })
  const current = taxonomies.data?.find(item => item.id === taxonomyId) || taxonomies.data?.find(item => item.status === 'ACTIVE') || taxonomies.data?.[0]
  const writable = Boolean(current && current.status !== 'ARCHIVED')
  const tagQuery = { taxonomyId: current?.id || 0, page, pageSize: 20, q, ...(dimension ? { dimension } : {}), ...(status ? { status } : {}) }
  const tags = useFeatureResource('tag-admin-tags:' + JSON.stringify(tagQuery), sessionKey, () => api.tags(tagQuery), { enabled: allowed && Boolean(current) && tab === 'dictionary', keepPreviousData: true })
  const queue = useFeatureResource(`tag-admin-queue:${queuePage}`, sessionKey, () => api.reviewQueue(queuePage), { enabled: allowed, keepPreviousData: true })
  const historyQuery = { taxonomyId: current?.id || 0, page: historyPage, pageSize: 20, ...(historyTag ? { tagId: historyTag.id } : {}) }
  const history = useFeatureResource('tag-admin-history:' + JSON.stringify(historyQuery), sessionKey, () => api.history(historyQuery), { enabled: allowed && Boolean(current) && tab === 'history', keepPreviousData: true })
  const refresh = () => { void taxonomies.retry(); if (tab === 'dictionary') void tags.retry(); if (tab === 'history') void history.retry(); void queue.retry() }
  const saved = () => { setEditor(null); setTaxonomyEditor(null); setLifecycle(null); setGraph(null); refresh() }
  const selectTaxonomy = (value: string) => { updateQuery({ taxonomy: value || null, tagPage: null, tagHistoryPage: null }); setHistoryTag(null) }
  const pageControl = (currentPage: number, total: number, onChange: (value: number) => void) => <Pagination currentPage={currentPage} totalPages={Math.max(1, Math.ceil(total / 20))} total={total} pageSize={20} onPageChange={onChange} />
  if (user && !allowed) return <PageFrame><PageHeader title="题目标签" /><p role="alert">当前账号不能管理标签体系</p></PageFrame>
  return <PageFrame width="workbench" className={styles.page}>
    <PageHeader title="题目标签" actions={<>
      <Button variant="outline" onClick={() => setTab('review')}>待审核{queue.data ? `（${queue.data.total}）` : ''}</Button>
      <Button variant="ghost" iconOnly aria-label="刷新标签管理" icon={<RefreshCw size={18} />} onClick={refresh} />
    </>} />
    <Tabs value={tab} onChange={setTab} items={[{ value: 'dictionary', label: '标签字典' }, { value: 'review', label: '审核队列', count: queue.data?.total }, { value: 'history', label: '变更历史' }]} />
    {tab !== 'review' && <section className={styles.band} aria-label="标签体系">
      <div className={styles.header}>
        <FormField label="标签体系"><Select value={current?.id || ''} onChange={event => selectTaxonomy(event.target.value)} disabled={!taxonomies.data?.length}>
          {!taxonomies.data?.length && <option value="">暂无标签体系</option>}
          {taxonomies.data?.map(item => <option key={item.id} value={item.id}>{definition(item.definitionSnapshot).title || item.version} · {item.version} · {taxonomyStatusLabel(item.status)}</option>)}
        </Select></FormField>
        <div className={styles.actions}>
          <Button variant="outline" icon={<Plus size={16} />} onClick={() => setTaxonomyEditor({})} disabled={!allowed}>新建体系</Button>
          {current && writable && <Button variant="outline" onClick={() => setTaxonomyEditor({ taxonomy: current })}>编辑体系</Button>}
          {current?.status === 'DRAFT' && <Button onClick={() => setLifecycle({ action: 'publish', taxonomy: current })}>发布体系</Button>}
          {current && writable && <Button variant="outline" onClick={() => setLifecycle({ action: 'archive', taxonomy: current })}>归档体系</Button>}
        </div>
      </div>
      {taxonomies.isLoading && <SkeletonRegion rows={2} />}
      {taxonomies.error && <p role="alert" className={styles.error}>{taxonomies.error.userMessage}<Button variant="text" onClick={() => void taxonomies.retry()}>重试</Button></p>}
      {current && <details><summary>六维定义</summary><Summary items={definition(current.definitionSnapshot).dimensions.map(item => ({ label: item.name, text: item.definition }))} /></details>}
    </section>}
    {tab === 'dictionary' && <>
      <div className={styles.filters}>
        <FormField label="搜索标签"><Input value={q} maxLength={100} onChange={event => updateQuery({ tagQ: event.target.value || null, tagPage: null })} /></FormField>
        <FormField label="维度"><Select value={dimension} onChange={event => updateQuery({ tagDimension: event.target.value || null, tagPage: null })}><option value="">全部维度</option>{dimensions.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</Select></FormField>
        <FormField label="标签状态"><Select value={status} onChange={event => updateQuery({ tagStatus: event.target.value || null, tagPage: null })}><option value="">全部状态</option>{statuses.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</Select></FormField>
        <Button icon={<Plus size={16} />} onClick={() => setEditor({})} disabled={!writable}>新建标签</Button>
      </div>
      {!current && !taxonomies.isLoading && !taxonomies.error ? <Empty compact title="尚未创建标签体系" /> : <Table data={tags.data?.items || []} loading={tags.isLoading} error={tags.error?.userMessage} onRetry={() => void tags.retry()} refreshing={tags.refreshing} emptyText="没有符合条件的标签" emptyCompact columns={[
        { key: 'name', label: '名称', className: styles.tableCell, render: item => <strong>{item.name}</strong> },
        { key: 'dimension', label: '维度', render: item => dimensionLabel(item.dimension) },
        { key: 'definition', label: '定义', className: styles.tableCell, render: item => <span>{item.definition.length > 100 ? item.definition.slice(0, 100) + '…' : item.definition}</span> },
        { key: 'status', label: '状态', render: item => <span className={styles.status}>{statusLabel(item.status)}</span> },
      ]} actions={item => <>
        <Button variant="ghost" iconOnly aria-label={`查看${item.name}`} icon={<Eye size={16} />} onClick={() => setDetail(item)} />
        <ActionMenu>
          {writable && item.status !== 'MERGED' && <ActionMenuItem onClick={() => setEditor({ tag: item })}>编辑定义</ActionMenuItem>}
          {writable && item.dimension === 'K' && item.status !== 'MERGED' && <ActionMenuItem onClick={() => setGraph(item)}>前置知识</ActionMenuItem>}
          {writable && ['DRAFT', 'DEPRECATED'].includes(item.status) && <ActionMenuItem onClick={() => setLifecycle({ action: 'activate', tag: item })}>启用标签</ActionMenuItem>}
          {writable && ['DRAFT', 'ACTIVE'].includes(item.status) && <ActionMenuItem danger onClick={() => setLifecycle({ action: 'deprecate', tag: item })}>废弃标签</ActionMenuItem>}
          {writable && item.status !== 'MERGED' && <ActionMenuItem onClick={() => setLifecycle({ action: 'merge', tag: item })}>合并标签</ActionMenuItem>}
          <ActionMenuItem onClick={() => { setHistoryTag(item); setHistoryPage(1); setTab('history') }}>变更历史</ActionMenuItem>
        </ActionMenu>
      </>} />}
      {tags.data && pageControl(page, tags.data.total, setPage)}
    </>}
    {tab === 'review' && <>
      <Table data={queue.data?.items || []} loading={queue.isLoading} error={queue.error?.userMessage} onRetry={() => void queue.retry()} refreshing={queue.refreshing} emptyText="当前没有待审核标签" emptyCompact columns={[
        { key: 'problem', label: '题目', className: styles.tableCell, render: item => item.Problem?.title || '题目' },
        { key: 'tag', label: '候选标签', className: styles.tableCell, render: item => item.Tag?.name || '待确认标签' },
        { key: 'dimension', label: '维度', render: item => dimensionLabel(item.Tag?.dimension || '') },
        { key: 'createdAt', label: '提交时间', render: item => new Date(item.createdAt).toLocaleString('zh-CN') },
      ]} actions={item => <Link prefetch={false} href={reviewHref(item.problemId, user?.accountRole)}>进入标签审核</Link>} />
      {queue.data && pageControl(queuePage, queue.data.total, setQueuePage)}
    </>}
    {tab === 'history' && current && <>
      {historyTag && <div className={styles.header}><strong>{historyTag.name}的变更</strong><Button variant="text" onClick={() => { setHistoryTag(null); setHistoryPage(1) }}>全部标签</Button></div>}
      {history.isLoading && <SkeletonRegion rows={5} />}
      {history.error && <p role="alert" className={styles.error}>{history.error.userMessage}<Button variant="text" onClick={() => void history.retry()}>重试</Button></p>}
      {history.data && <><HistoryView data={history.data} />{pageControl(historyPage, history.data.total, setHistoryPage)}</>}
    </>}
    {editor && current && <TagEditor tag={editor.tag} taxonomyId={current.id} onClose={() => setEditor(null)} onSaved={saved} />}
    {taxonomyEditor && <TaxonomyEditor taxonomy={taxonomyEditor.taxonomy} onClose={() => setTaxonomyEditor(null)} onSaved={saved} />}
    {lifecycle && <LifecycleDialog command={lifecycle} onClose={() => setLifecycle(null)} onSaved={saved} />}
    {graph && <PrerequisitesEditor tag={graph} onClose={() => setGraph(null)} onSaved={saved} />}
    {detail && <TagDetails tag={detail} onClose={() => setDetail(null)} />}
  </PageFrame>
}
