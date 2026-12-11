'use client'

import { publicErrorMessage } from '@/lib/humanErrors'
import { activityStatusLabel } from '@/lib/humanPresentation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, BookOpenCheck, FolderPlus, History, Save, Send, Trash2 } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import type { WorkspaceSummary } from '@oi-manager/contracts'
import { PageFrame } from '@/components/ui/PageFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import { Button } from '@/components/ui/Button'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import { FormField } from '@/components/ui/FormField'
import { MarkdownEditor } from '@/components/ui/MarkdownEditor'
import { MarkdownRenderer } from '@/components/ui/MarkdownRenderer'
import { StatusBadge } from '@/components/ui/Badge'
import { Tabs } from '@/components/ui/Tabs'
import { ConfirmDialog, FormDialog } from '@/components/ui/Dialogs'
import { useToast } from '@/components/ui/Toast'
import { useAuth } from '@/features/auth'
import { BlogReferenceEditor } from './BlogReferenceEditor'
import { BlogCommunityPanel } from './BlogCommunityPanel'
import { BlogClassificationView, BlogReferenceCards, type PublishedBlogReference } from './BlogPublishedMetadata'
import {
  BLOG_TYPE_LABELS,
  BLOG_VISIBILITY_LABELS,
  EMPTY_BLOG_CLASSIFICATION,
  emptyBlogReference,
  parseAuthorTagsText,
  validateBlogDraft,
  type BlogDraftReference,
  type BlogDraftClassification,
  type BlogClassificationSnapshot,
  type BlogPostType,
  type BlogVisibility,
} from '../model/blog-contract'
import styles from './BlogWorkspace.module.css'
import { useUnsavedChanges } from '@/components/navigation/UnsavedChangesProvider'
import { listWorkspaces } from '@/features/workspace'
import {
  deleteBlogPost,
  createBlogPost,
  createBlogSeries as createBlogSeriesRequest,
  getBlogPost,
  getBlogVersion,
  listBlogSeries,
  listBlogTags,
  listBlogVersions,
  publishBlogPost,
  updateBlogDraft,
} from '../api/blogManagementApi'

type BlogVersion = {
  id: string
  version: number
  title: string
  summary?: string | null
  contentMarkdown: string
  contentHash: string
  status: string
  publishedAt: string
  references: PublishedBlogReference[]
  classification: BlogClassificationSnapshot
}

type BlogPost = {
  id: string
  slug: string
  type: BlogPostType
  status: string
  visibility: BlogVisibility
  organizationId?: string | null
  author: { id: string; username: string }
  currentVersion?: BlogVersion | null
  draft?: { revision: number; title: string; summary?: string | null; contentMarkdown: string; references: BlogDraftReference[]; classification?: BlogDraftClassification; baseVersionId?: string | null } | null
}

type VersionSummary = Pick<BlogVersion, 'id' | 'version' | 'title' | 'summary' | 'contentHash' | 'status' | 'publishedAt'> & { classification?: BlogClassificationSnapshot }

type DraftState = { title: string; summary: string; contentMarkdown: string; references: BlogDraftReference[]; classification: BlogDraftClassification }

const EMPTY_DRAFT: DraftState = { title: '', summary: '', contentMarkdown: '', references: [], classification: EMPTY_BLOG_CLASSIFICATION }

function serializeEditorState(input: { type: BlogPostType; slug: string; organizationId: string; visibility: BlogVisibility; draft: DraftState }) {
  return JSON.stringify(input)
}

type BlogSeriesSummary = { id: string; title: string; visibility: BlogVisibility; organizationId?: string | null; revision: number; entryCount: number }
type BlogTagSummary = { id: string; kind: 'SYSTEM' | 'USER'; name: string }

function initialReference(search: URLSearchParams): BlogDraftReference[] {
  const problemId = search.get('problemId')
  const solutionVersionId = search.get('solutionVersionId')
  const standingSnapshotId = search.get('standingSnapshotId')
  const ratingChangeId = search.get('ratingChangeId')
  if (problemId) return [{ ...emptyBlogReference('PROBLEM'), problemId, relationType: 'PRIMARY_SUBJECT' }]
  if (solutionVersionId) return [{ ...emptyBlogReference('SOLUTION_VERSION'), solutionVersionId, relationType: 'SOURCE' }]
  if (standingSnapshotId) return [{ ...emptyBlogReference('CONTEST_STANDING'), standingSnapshotId, relationType: 'PRIMARY_SUBJECT' }]
  if (ratingChangeId) return [{ ...emptyBlogReference('RATING_CHANGE'), ratingChangeId, relationType: 'RESULT' }]
  return []
}

export function BlogWorkspace({ postId }: { postId?: string }) {
  const searchParams = useSearchParams()
  const toast = useToast()
  const { user } = useAuth()
  const initialDraft = useRef<DraftState>({ ...EMPTY_DRAFT, classification: { ...EMPTY_BLOG_CLASSIFICATION }, references: initialReference(new URLSearchParams(searchParams.toString())) })
  const [post, setPost] = useState<BlogPost | null>(null)
  const [draft, setDraft] = useState<DraftState>(initialDraft.current)
  const [authorTagsText, setAuthorTagsText] = useState(() => initialDraft.current.classification.authorTags.join(', '))
  const [baseline, setBaseline] = useState(() => serializeEditorState({ type: 'ARTICLE', slug: '', organizationId: '', visibility: 'PRIVATE', draft: initialDraft.current }))
  const [type, setType] = useState<BlogPostType>('ARTICLE')
  const [slug, setSlug] = useState('')
  const [organizationId, setOrganizationId] = useState('')
  const [visibility, setVisibility] = useState<BlogVisibility>('PRIVATE')
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([])
  const [series, setSeries] = useState<BlogSeriesSummary[]>([])
  const [tagSuggestions, setTagSuggestions] = useState<BlogTagSummary[]>([])
  const [versions, setVersions] = useState<VersionSummary[]>([])
  const [historyVersion, setHistoryVersion] = useState<BlogVersion | null>(null)
  const [tab, setTab] = useState<'draft' | 'published' | 'versions'>(postId ? 'published' : 'draft')
  const [loading, setLoading] = useState(Boolean(postId))
  const [saving, setSaving] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [seriesDialogOpen, setSeriesDialogOpen] = useState(false)
  const [seriesTitle, setSeriesTitle] = useState('')
  const [seriesDescription, setSeriesDescription] = useState('')
  const [seriesVisibility, setSeriesVisibility] = useState<BlogVisibility>('PRIVATE')
  const [error, setError] = useState('')
  const serializedEditorState = useMemo(() => serializeEditorState({ type, slug, organizationId, visibility, draft }), [draft, organizationId, slug, type, visibility])
  const rawTagsDirty = authorTagsText !== draft.classification.authorTags.join(', ')
  const dirty = baseline !== serializedEditorState || rawTagsDirty
  const { requestNavigation } = useUnsavedChanges(`blog-editor:${postId || 'new'}`, dirty, `${serializedEditorState}\\0${authorTagsText}`)

  const applyPost = useCallback((value: BlogPost) => {
    setPost(value); setType(value.type); setSlug(value.slug); setOrganizationId(value.organizationId || ''); setVisibility(value.visibility)
    if (value.draft) {
      const next = { title: value.draft.title, summary: value.draft.summary || '', contentMarkdown: value.draft.contentMarkdown, references: value.draft.references || [], classification: value.draft.classification || { ...EMPTY_BLOG_CLASSIFICATION } }
      setDraft(next); setBaseline(serializeEditorState({ type: value.type, slug: value.slug, organizationId: value.organizationId || '', visibility: value.visibility, draft: next }))
      setAuthorTagsText(next.classification.authorTags.join(', '))
    }
  }, [])

  const load = useCallback(async () => {
    if (!postId) return
    setLoading(true); setError('')
    try {
      const [postResult, versionResult] = await Promise.all([
        getBlogPost(postId),
        listBlogVersions(postId),
      ])
      applyPost(postResult)
      setVersions(versionResult)
    } catch (loadError) {
      setError(publicErrorMessage(loadError, '文章加载失败'))
    } finally {
      setLoading(false)
    }
  }, [applyPost, postId])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    void Promise.all([
      listWorkspaces().catch(() => ({ workspaces: [] })),
      listBlogSeries().catch(() => ({ items: [] })),
      listBlogTags().catch(() => ({ items: [], maxPerPost: 5 })),
    ]).then(([workspaceResult, seriesResult, tagResult]) => {
      setWorkspaces(workspaceResult.workspaces.filter(item => item.type === 'organization'))
      setSeries(seriesResult.items)
      setTagSuggestions(tagResult.items)
    })
  }, [])
  const persistDraft = async (): Promise<{ id: string; revision: number } | null> => {
    const validation = validateBlogDraft(draft)
    if (validation) { toast.error(validation); setTab('draft'); return null }
    setSaving(true)
    try {
      if (!post) {
        const result = await createBlogPost({
          ...(slug.trim() ? { slug: slug.trim() } : {}), type, organizationId: organizationId || null,
          title: draft.title, summary: draft.summary || null, contentMarkdown: draft.contentMarkdown, references: draft.references, classification: draft.classification,
        })
        if (!result.ok || !result.data.draft) { toast.error(result.ok ? '草稿创建失败' : result.error.userMessage); return null }
        applyPost(result.data)
        window.history.replaceState(null, '', '/personal/blogs/' + result.data.id)
        return { id: result.data.id, revision: result.data.draft.revision }
      }
      if (!dirty && post.draft) return { id: post.id, revision: post.draft.revision }
      if (!post.draft) { toast.error('草稿状态已变化，请重新加载'); return null }
      const result = await updateBlogDraft(post.id, {
        expectedRevision: post.draft.revision, title: draft.title, summary: draft.summary || null, contentMarkdown: draft.contentMarkdown, references: draft.references, classification: draft.classification,
      })
      if (!result.ok) { toast.error(result.error.userMessage); return null }
      const next = { title: result.data.title, summary: result.data.summary || '', contentMarkdown: result.data.contentMarkdown, references: result.data.references || [], classification: result.data.classification || { ...EMPTY_BLOG_CLASSIFICATION } }
      setDraft(next); setAuthorTagsText(next.classification.authorTags.join(', ')); setBaseline(serializeEditorState({ type, slug, organizationId, visibility, draft: next })); setPost(current => current ? { ...current, draft: { ...current.draft!, ...result.data } } : current)
      return { id: post.id, revision: result.data.revision }
    } finally { setSaving(false) }
  }

  const save = async () => { const result = await persistDraft(); if (result) toast.success('草稿已保存') }
  const publish = async () => {
    setPublishing(true)
    try {
      const saved = await persistDraft()
      if (!saved) return
      const result = await publishBlogPost(saved.id, { expectedDraftRevision: saved.revision, visibility })
      if (!result.ok) return toast.error(result.error.userMessage)
      applyPost(result.data); setVersions([]); setTab('published'); toast.success('已发布 V' + (result.data.currentVersion?.version || ''))
      setVersions(await listBlogVersions(saved.id))
    } finally { setPublishing(false) }
  }

  const openVersion = async (versionId: string) => {
    if (!post) return
    try {
      setHistoryVersion(await getBlogVersion(post.id, versionId))
    } catch (versionError) {
      toast.error(publicErrorMessage(versionError, '版本加载失败'))
    }
  }

  const remove = async () => {
    if (!post) return
    setSaving(true)
    const result = await deleteBlogPost(post.id)
    setSaving(false); setDeleteOpen(false)
    if (result.ok) { toast.success('文章已删除'); requestNavigation('/personal/blogs') } else toast.error(result.error.userMessage)
  }

  const createSeries = async () => {
    if (!seriesTitle.trim()) return toast.error('请填写系列名称')
    setSaving(true)
    const result = await createBlogSeriesRequest({
      title: seriesTitle,
      description: seriesDescription || null,
      visibility: seriesVisibility,
      organizationId: organizationId || null,
    })
    setSaving(false)
    if (!result.ok) return toast.error(result.error.userMessage)
    setSeries(current => [result.data, ...current])
    setDraft(current => ({ ...current, classification: { ...current.classification, seriesId: result.data.id } }))
    setSeriesDialogOpen(false); setSeriesTitle(''); setSeriesDescription('')
    toast.success('系列已创建并选中')
  }

  const selectedTags = new Set(draft.classification.tagIds)
  const toggleTag = (tagId: string) => setDraft(current => ({
    ...current,
    classification: {
      ...current.classification,
      tagIds: current.classification.tagIds.includes(tagId)
        ? current.classification.tagIds.filter(id => id !== tagId)
        : [...current.classification.tagIds, tagId],
    },
  }))

  if (loading) return <PageFrame width="reading"><p className={styles.loading}>正在加载知识文章…</p></PageFrame>
  if (error) return <PageFrame width="reading"><div className={styles.error} role="alert"><span>{error}</span><Button variant="outline" onClick={() => void load()}>重试</Button></div></PageFrame>
  const isAuthor = !post || String(post.author.id) === String(user?.userId)
  const editable = isAuthor && (!post || Boolean(post.draft))

  return <PageFrame width="reading"><div className={styles.stack}>
    <PageHeader title={post?.currentVersion?.title || draft.title || '新建知识文章'} description={post ? `/${post.slug} · ${BLOG_TYPE_LABELS[post.type]}` : '草稿仅自己可见，发布后对外生效。'} breadcrumbs={[{ label: '知识文章', href: '/personal/blogs' }, { label: post ? '文章' : '新建' }]} actions={<><Button variant="outline" icon={<ArrowLeft size={16} />} onClick={() => requestNavigation('/personal/blogs')}>返回列表</Button>{post && isAuthor && <Button variant="danger" icon={<Trash2 size={16} />} onClick={() => setDeleteOpen(true)}>删除文章</Button>}</>} />
    {post && <Tabs value={tab} onChange={setTab} items={[{ value: 'published', label: '当前版本', disabled: !post.currentVersion }, { value: 'draft', label: '编辑草稿', disabled: !editable }, { value: 'versions', label: '版本历史', count: versions.length }]} />}

    {tab === 'draft' && editable && <>
      {!post && <section className={styles.metadataGrid}>
        <FormField label="文章类型"><Select value={type} onChange={event => setType(event.target.value as BlogPostType)}>{Object.entries(BLOG_TYPE_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</Select></FormField>
        <FormField label="文章地址" hint="可留空，由系统生成；创建后不可更改。"><Input value={slug} onChange={event => setSlug(event.target.value)} placeholder="lowercase-slug" /></FormField>
        <FormField label="所属组织" hint="只有选择组织后，才能发布为组织可见。"><Select value={organizationId} onChange={event => setOrganizationId(event.target.value)}><option value="">个人文章</option>{workspaces.map(item => <option key={item.organizationId} value={item.organizationId}>{item.organizationName}</option>)}</Select></FormField>
      </section>}
      <section className={styles.editorCard}>
        <div className={styles.formGrid}><FormField label="标题" required><Input value={draft.title} onChange={event => setDraft(current => ({ ...current, title: event.target.value }))} maxLength={160} /></FormField><FormField label="摘要"><Textarea value={draft.summary} onChange={event => setDraft(current => ({ ...current, summary: event.target.value }))} rows={3} maxLength={1000} /></FormField></div>
        <div><strong className={styles.fieldTitle}>正文</strong><MarkdownEditor value={draft.contentMarkdown} onChange={contentMarkdown => setDraft(current => ({ ...current, contentMarkdown }))} minHeight="460px" showPreview securityProfile="knowledge" /></div>
      </section>
      <section className={styles.editorCard}><BlogReferenceEditor value={draft.references} onChange={references => setDraft(current => ({ ...current, references }))} /></section>
      <section className={styles.editorCard}>
        <div className={styles.referenceHeading}><div><strong>系列与标签</strong><p>每篇文章最多使用 5 个标签。</p></div><Button variant="outline" icon={<FolderPlus size={16} />} onClick={() => { setSeriesVisibility(organizationId ? 'ORGANIZATION' : visibility); setSeriesDialogOpen(true) }}>新建系列</Button></div>
        <div className={styles.classificationGrid}>
          <FormField label="所属系列"><Select value={draft.classification.seriesId || ''} onChange={event => setDraft(current => ({ ...current, classification: { ...current.classification, seriesId: event.target.value || null } }))}><option value="">不加入系列</option>{series.filter(item => (item.organizationId || '') === organizationId && item.visibility === visibility).map(item => <option key={item.id} value={item.id}>{item.title}（{item.entryCount} 篇）</option>)}</Select></FormField>
          <FormField label="作者标签" hint="多个标签用逗号分隔，最多 5 个。">
            <Input
              value={authorTagsText}
              onChange={event => {
                const value = event.target.value
                setAuthorTagsText(value)
                setDraft(current => ({
                  ...current,
                  classification: { ...current.classification, authorTags: parseAuthorTagsText(value) },
                }))
              }}
              onBlur={() => setAuthorTagsText(draft.classification.authorTags.join(', '))}
              placeholder="学习笔记, NOI 复习"
            />
          </FormField>
        </div>
        {tagSuggestions.length > 0 && <div className={styles.tagPicker}><span>已有标签：</span>{tagSuggestions.map(tag => <Button key={tag.id} size="sm" variant={selectedTags.has(tag.id) ? 'secondary' : 'ghost'} onClick={() => toggleTag(tag.id)}>{tag.name}{tag.kind === 'SYSTEM' ? ' · 系统' : ''}</Button>)}</div>}
      </section>
      <div className={styles.publishBar}><div><FormField label="发布范围"><Select value={visibility} onChange={event => setVisibility(event.target.value as BlogVisibility)}>{Object.entries(BLOG_VISIBILITY_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</Select></FormField>{draft.references.length > 0 && <small>发布范围不能高于引用内容的可见范围。</small>}</div><div><Button variant="outline" icon={<Save size={16} />} loading={saving} onClick={() => void save()}>保存草稿</Button><Button icon={<Send size={16} />} loading={publishing} onClick={() => void publish()}>{post?.currentVersion ? '发布新版本' : '发布文章'}</Button></div></div>
    </>}

    {tab === 'published' && post?.currentVersion && <section className={styles.reader}>
      <header><div><StatusBadge variant="success">V{post.currentVersion.version} · 当前</StatusBadge><StatusBadge variant="neutral">{BLOG_VISIBILITY_LABELS[post.visibility]}</StatusBadge></div><time>{new Date(post.currentVersion.publishedAt).toLocaleString('zh-CN')}</time></header>
      {post.currentVersion.summary && <p className={styles.lead}>{post.currentVersion.summary}</p>}
      <BlogClassificationView classification={post.currentVersion.classification} />
      <MarkdownRenderer content={post.currentVersion.contentMarkdown} securityProfile="knowledge" />
      <div className={styles.referenceSection}><h2>相关引用</h2><BlogReferenceCards references={post.currentVersion.references} showAccessLimit={isAuthor} /></div>
      <BlogCommunityPanel postId={post.id} />
    </section>}

    {tab === 'versions' && post && <section className={styles.historyLayout}>
      <div className={styles.versionList}>{versions.map(version => <Button key={version.id} variant={historyVersion?.id === version.id ? 'secondary' : 'ghost'} onClick={() => void openVersion(version.id)}><History size={15} />第 {version.version} 版 · {version.title} · {activityStatusLabel(version.status)}</Button>)}</div>
      <article className={styles.reader}>{historyVersion ? <><header><StatusBadge variant={historyVersion.status === 'CURRENT' ? 'success' : 'neutral'}>第 {historyVersion.version} 版 · {activityStatusLabel(historyVersion.status)}</StatusBadge><time>{new Date(historyVersion.publishedAt).toLocaleString('zh-CN')}</time></header><BlogClassificationView classification={historyVersion.classification} /><MarkdownRenderer content={historyVersion.contentMarkdown} securityProfile="knowledge" /><div className={styles.referenceSection}><h2>该版本的相关引用</h2><BlogReferenceCards references={historyVersion.references} showAccessLimit={isAuthor} /></div></> : <div className={styles.historyEmpty}><BookOpenCheck size={28} /><p>选择一个版本查看当时发布的正文和引用。</p></div>}</article>
    </section>}
    <ConfirmDialog isOpen={deleteOpen} onClose={() => setDeleteOpen(false)} onConfirm={() => void remove()} title="删除这篇文章？" message="删除后文章将从文章列表和公开页面移除，已发布版本和操作记录仍保留。" confirmText="删除文章" danger loading={saving} />
    <FormDialog isOpen={seriesDialogOpen} onClose={() => setSeriesDialogOpen(false)} onSubmit={() => void createSeries()} title="新建博客系列" description="默认沿用当前文章的归属和可见范围。" submitText="创建并选中" loading={saving} dirty={Boolean(seriesTitle || seriesDescription)} submitDisabled={!seriesTitle.trim()}><div className={styles.formGrid}><FormField label="系列名称" required><Input value={seriesTitle} onChange={event => setSeriesTitle(event.target.value)} maxLength={120} /></FormField><FormField label="可见范围"><Select value={seriesVisibility} onChange={event => setSeriesVisibility(event.target.value as BlogVisibility)}>{(organizationId ? ['PRIVATE', 'ORGANIZATION'] : ['PRIVATE', 'UNLISTED', 'PLATFORM', 'PUBLIC']).map(item => <option key={item} value={item}>{BLOG_VISIBILITY_LABELS[item as BlogVisibility]}</option>)}</Select></FormField><FormField label="系列说明"><Textarea value={seriesDescription} onChange={event => setSeriesDescription(event.target.value)} rows={4} maxLength={1000} /></FormField></div></FormDialog>
  </div></PageFrame>
}
