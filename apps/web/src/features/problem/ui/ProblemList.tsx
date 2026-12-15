'use client'

import { useEffect, useState } from 'react'
import { formatProblemDifficulty } from '@oi-manager/contracts'
import { difficultyColorStyle } from '../model/problemDifficultyColors'
import { parseProblemSearchInput } from '@oi-manager/shared'
import { ProblemDifficultyFilters, difficultyFilterKeys } from './ProblemDifficultyFilters'
import { ProblemTagFilters, tagFilterKeys } from './ProblemTagFilters'
import collisionStyles from './ProblemList.collision.module.css'
import { Input, Select } from '@/components/ui/FormControls'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { Pencil, Plus, RotateCcw, Search } from 'lucide-react'
import { useAuth } from '@/features/auth'
import { useResource } from '@/hooks/useResource'
import { libraryLabel, libraryTargetForWorkspace, visibleWorkspaceLibraries, type LibraryDirectory, type LibraryScope } from '../model/problemLibraries'
import { getPublishStatusPresentation, getVisibilityPresentation } from '../model/problemVisibilityPresentation'
import { ProblemTransferCenter } from './ProblemTransferCenter'
import { problemManagementHref } from '../model/problemManagementRouting'
import { OJ_PLATFORMS, ojPlatformDisplayName } from '@/lib/oj-platforms'
import { Button } from '@/components/ui/Button'
import { PageFrame } from '@/components/ui/PageFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import { Pagination } from '@/components/ui/Pagination'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { Table } from '@/components/ui/Table'
import { Tabs } from '@/components/ui/Tabs'
import { Toolbar, ToolbarGroup } from '@/components/ui/Toolbar'
import styles from './ProblemList.module.css'

interface ProblemPermissions {
  canEdit: boolean
  canPublish: boolean
}

interface Problem {
  id: string
  title: string
  problemId: string
  platform: string
  difficulty?: string | null
  platforms?: string[]
  status: 'draft' | 'active' | 'published' | 'archived'
  visibility?: 'public' | 'private'
  libraryScope?: 'platform' | 'organization' | 'personal'
  ownerId: string
  ownerName: string
  createdAt: string
  publishedAt?: string | null
  permissions: ProblemPermissions
  solveStatus?: 'accepted' | 'failed'
}

interface ProblemListResponse {
  data: Problem[]
  total: number
  page: number
  pageSize: number
  totalPages: number
}

interface LibraryCreator { id: string; name: string; count: number }
interface ProblemListProps { role: 'teacher' | 'student' | 'admin' }
type ProblemBankTab = LibraryScope | 'personal_public'

const statusOptions = [
  { value: '', label: '全部状态' },
  { value: 'draft', label: '草稿' },
  { value: 'published', label: '已发布' },
]

const visibilityFilterOptions: Record<LibraryScope, Array<{ value: string; label: string }>> = {
  platform: [
    { value: '', label: '全部可见范围' },
    { value: 'public', label: '公开' },
    { value: 'private', label: '仅授权使用' },
  ],
  organization: [
    { value: '', label: '全部可见范围' },
    { value: 'public', label: '组织内公开' },
    { value: 'private', label: '关闭公开' },
  ],
  personal: [
    { value: '', label: '全部可见范围' },
    { value: 'public', label: '公开' },
    { value: 'private', label: '仅自己可见' },
  ],
}

const statusBadge = (status: Problem['status'], scope: LibraryScope) => {
  const info = getPublishStatusPresentation(status, scope)
  return <StatusBadge variant={info.variant}>{info.text}</StatusBadge>
}

const visibilityBadge = (problem: Problem, fallbackScope: LibraryScope) => {
  const info = getVisibilityPresentation(problem.visibility, problem.status, problem.libraryScope || fallbackScope)
  return <StatusBadge variant={info.variant}>{info.text}</StatusBadge>
}

const difficultyBadge = (difficulty?: string | null) => {
  const label = formatProblemDifficulty(difficulty)
  return <StatusBadge variant="neutral" style={difficultyColorStyle(label)}>{label}</StatusBadge>
}

export function ProblemList({ role }: ProblemListProps) {
  const router = useRouter()
  const pathname = usePathname()
  const organizationId = pathname.match(/^\/org\/([^/]+)/)?.[1]
  const searchParams = useSearchParams()
  const { sessionKey } = useAuth()
  const workspace = libraryTargetForWorkspace(pathname)
  const directory = useResource<LibraryDirectory>('/api/problem-libraries', {
    sessionKey,
    keepPreviousData: true,
    dedupingInterval: 60000,
  })
  const directoryLoaded = Boolean(directory.data)
  const libraries = visibleWorkspaceLibraries(directory.data?.items || [], workspace)
  const canBrowsePersonalPublic = directoryLoaded
    ? libraries.some(item => item.scope === 'platform')
    : true
  const tabItems: Array<{ value: ProblemBankTab; label: string }> = [
    ...libraries.map(item => ({ value: item.scope as ProblemBankTab, label: libraryLabel[item.scope] })),
    ...(directoryLoaded && canBrowsePersonalPublic ? [{ value: 'personal_public' as const, label: '个人公开' }] : []),
  ]
  const requested = searchParams.get('library')
  const isPersonalPublicTab = requested === 'personal_public' && canBrowsePersonalPublic
  const fallbackScope: LibraryScope = requested === 'platform' || requested === workspace.scope
    ? requested
    : workspace.scope
  const selected = isPersonalPublicTab ? undefined : (libraries.find(item => item.scope === requested) || libraries[0])
  const activeTab: ProblemBankTab = isPersonalPublicTab ? 'personal_public' : (selected?.scope || fallbackScope)
  const library: LibraryScope = isPersonalPublicTab ? 'personal' : (selected?.scope || fallbackScope)
  const transferView = searchParams.get('view') === 'transfers'
  const inLibrary = !transferView
  const isTeacherWorkspace = role === 'teacher'
  const page = Math.max(1, Number(searchParams.get('page')) || 1)
  const pageSize = Math.max(10, Number(searchParams.get('pageSize')) || 20)
  const keyword = searchParams.get('keyword') || ''
  const platform = searchParams.get('platform') || ''
  const judgeReadiness = searchParams.get('judgeReadiness') || ''
  const parsedKeyword = parseProblemSearchInput(keyword)
  const status = (!isPersonalPublicTab && (library !== 'platform' || role === 'admin')) ? searchParams.get('status') || '' : ''
  const showVisibilityFilter = !isPersonalPublicTab && (library !== 'platform' || role === 'admin')
  const visibility = showVisibilityFilter ? searchParams.get('visibility') || '' : ''
  const ownerId = library === 'organization' ? searchParams.get('ownerId') || '' : ''
  const [searchInput, setSearchInput] = useState(keyword)
  const pathPrefix = organizationId ? `/org/${organizationId}` : role === 'admin' ? '/platform-admin' : '/personal'

  useEffect(() => setSearchInput(keyword), [keyword])

  const query = new URLSearchParams({ library: activeTab, page: String(page), pageSize: String(pageSize) })
  if (library === 'organization' && organizationId) query.set('organizationId', organizationId)
  if (keyword) query.set('keyword', keyword)
  if (platform) query.set('platform', platform)
  if (status) query.set('status', status)
  if (visibility) query.set('visibility', visibility)
  if (ownerId) query.set('ownerId', ownerId)
  if (role === 'admin' && activeTab === 'platform' && judgeReadiness) query.set('judgeReadiness', judgeReadiness)
  for (const key of [...tagFilterKeys, ...difficultyFilterKeys]) {
    if (searchParams.get(key)) query.set(key, searchParams.get(key)!)
  }
  if (searchParams.get('includeDescendants') === 'false') query.set('includeDescendants', 'false')
  for (const key of ['tagProblemListId', 'tagTrainingRoundId']) {
    if (searchParams.get(key)) query.set(key, searchParams.get(key)!)
  }
  const canFetchProblems = inLibrary && (directoryLoaded ? Boolean(selected || isPersonalPublicTab) : !directory.error)
  const resource = useResource<ProblemListResponse>(canFetchProblems ? `/api/problems?${query}` : null, {
    keepPreviousData: true,
    sessionKey,
    isEmpty: data => data.data.length === 0,
    dedupingInterval: 15000,
  })
  const creators = useResource<LibraryCreator[]>(
    canFetchProblems && isTeacherWorkspace && activeTab === 'organization' ? '/api/problems/library/creators' : null,
    { sessionKey, keepPreviousData: true, isEmpty: data => data.length === 0, dedupingInterval: 60000 },
  )
  const problems = resource.data?.data || []
  const total = resource.data?.total || 0
  const totalPages = resource.data?.totalPages || 1

  const searchLooksLikeProblemId = Boolean(parsedKeyword && (
    parsedKeyword.qualified || /^(?=.*\d)[A-Za-z0-9._-]+$/.test(parsedKeyword.problemId)
  ))
  const emptyText = keyword ? '未找到匹配题目' : '暂无题目'
  const emptyDescription = !keyword
    ? isPersonalPublicTab
      ? '暂无已公开的个人题目。'
      : library === 'organization' ? '暂无符合条件的组织题目。' : library === 'personal' ? '暂无符合条件的个人题目。' : '当前筛选条件下没有平台题目。'
    : parsedKeyword?.platform && platform && parsedKeyword.platform !== platform
      ? `搜索中的来源为“${ojPlatformDisplayName(parsedKeyword.platform)}”，与当前来源筛选不一致。`
      : searchLooksLikeProblemId
        ? `未找到题号“${parsedKeyword?.problemId || keyword}”，请检查题号或来源平台。`
        : `未找到包含“${keyword}”的题号或标题，请检查关键词或筛选条件。`

  const navigate = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams.toString())
    Object.entries(changes).forEach(([key, value]) => value ? next.set(key, value) : next.delete(key))
    router.replace(`${pathname}${next.size ? `?${next}` : ''}`, { scroll: false })
  }

  const switchLibrary = (nextLibrary: ProblemBankTab) => {
    navigate({
      library: nextLibrary, view: null,
      platform: null,
      status: null,
      visibility: null,
      ownerId: null,
      judgeReadiness: null,
      page: null,
    })
  }

  const resetFilters = () => {
    setSearchInput('')
    navigate({ keyword: null, platform: null, status: null, visibility: null, ownerId: null, judgeReadiness: null, page: null, includeDescendants: null, ...Object.fromEntries([...tagFilterKeys, ...difficultyFilterKeys].map(key => [key, null])) })
  }

  return (
    <PageFrame>
      <PageHeader
        title={transferView ? '复制与迁移记录' : isPersonalPublicTab ? '个人公开题库' : libraryLabel[library]}
        actions={<ToolbarGroup>
          {!inLibrary
            ? <Button variant="secondary" onClick={() => navigate({ view: null, page: null })}>返回题库</Button>
            : <>
              {directory.data?.transfersEnabled && <Button variant="secondary" onClick={() => navigate({ view: 'transfers', page: null })}>复制与迁移记录</Button>}
              {selected?.canCreate && selected.scope === workspace.scope && <Button icon={<Plus size={17} />} onClick={() => router.push(`${pathPrefix}/problems/new`)}>新建题目</Button>}
            </>}
        </ToolbarGroup>}
      />
      {transferView ? <ProblemTransferCenter key={sessionKey || 'anonymous'} /> : <>
      {tabItems.length > 1 && <Tabs label="题库范围" value={activeTab} onChange={switchLibrary}
        items={tabItems} />}
      <Toolbar>
        <ToolbarGroup>
          {(
            <Select className={[(styles.search), collisionStyles.u1].filter(Boolean).join(' ')} aria-label="来源平台" value={platform} onChange={event => navigate({ platform: event.target.value || null, page: null })}>
              {OJ_PLATFORMS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </Select>
          )}
          {!isPersonalPublicTab && (library !== 'platform' || role === 'admin') && (
            <Select className={[(styles.search), collisionStyles.u2].filter(Boolean).join(' ')} aria-label="发布状态" value={status} onChange={event => navigate({ status: event.target.value || null, page: null })}>
              {statusOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </Select>
          )}
          {showVisibilityFilter && (
            <Select className={styles.search} aria-label="可见范围" value={visibility} onChange={event => navigate({ visibility: event.target.value || null, page: null })}>
              {visibilityFilterOptions[library].map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </Select>
          )}
          {activeTab === 'organization' && creators.data && creators.data.length > 0 && (
            <Select className={[(styles.search), collisionStyles.u3].filter(Boolean).join(' ')}  aria-label="创建教师" value={ownerId} onChange={event => navigate({ ownerId: event.target.value || null, page: null })}>
              <option value="">全部创建教师</option>
              {creators.data.map(creator => <option key={creator.id} value={creator.id}>{creator.name} ({creator.count})</option>)}
            </Select>
          )}
          {role === 'admin' && activeTab === 'platform' && (
            <Select className={styles.search} aria-label="本地评测状态" value={judgeReadiness} onChange={event => navigate({ judgeReadiness: event.target.value || null, page: null })}>
              <option value="">全部评测状态</option>
              <option value="ready">可评测</option>
              <option value="pending">待处理</option>
              <option value="not_ready">未就绪</option>
            </Select>
          )}
          <Input
            className={styles.search}
            value={searchInput}
            onChange={event => setSearchInput(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter') navigate({ keyword: searchInput.trim() || null, page: null }) }}
            placeholder="题号或标题，如 1037、P1001"
            aria-label="搜索题目，支持题号或标题，例如 1037、P1001、Codeforces: 123A"
            title="支持题号或标题，例如 1037、P1001、Codeforces: 123A"
          />
        </ToolbarGroup>
        <ToolbarGroup>
          {(keyword || platform || status || visibility || ownerId || judgeReadiness || [...tagFilterKeys, ...difficultyFilterKeys].some(key => searchParams.has(key))) && <Button variant="secondary" icon={<RotateCcw size={16} />} onClick={resetFilters}>重置</Button>}
          <Button icon={<Search size={16} />} onClick={() => navigate({ keyword: searchInput.trim() || null, page: null })}>搜索</Button>
        </ToolbarGroup>
      </Toolbar>
      <ProblemTagFilters query={searchParams.toString()} onChange={navigate} />
      <ProblemDifficultyFilters query={searchParams.toString()} onChange={navigate} />

      <Table
        data={problems}
        loading={resource.state.state === 'pending' && !resource.state.previousData}
        refreshing={resource.state.state === 'ready' ? resource.state.refreshing : (resource.state.state === 'pending' && Boolean(resource.state.previousData))}
        error={directory.error?.userMessage || (resource.state.state === 'error' && !resource.state.previousData ? resource.state.error.userMessage : undefined)}
        onRetry={directory.error ? directory.retry : resource.retry}
        emptyText={emptyText}
        emptyDescription={emptyDescription}
        rowKey={problem => problem.id}
        onRowClick={problem => router.push(`${pathPrefix}/problems/${problem.id}?returnTo=${encodeURIComponent(pathname + '?' + searchParams.toString())}`)}
        actions={activeTab === 'platform' || isPersonalPublicTab ? undefined : problem => problem.permissions.canEdit
          ? <Button size="sm" variant="secondary" icon={<Pencil size={15} />} onClick={() => router.push(problemManagementHref(pathPrefix, problem.id, { returnTo: pathname + '?' + searchParams.toString() }))}>编辑</Button>
          : null}
        columns={[
          {
            key: 'platform',
            label: activeTab === 'organization' ? '来源' : '来源平台',
            width: '140px',
            render: (problem: Problem) => activeTab === 'platform'
              ? ojPlatformDisplayName(problem.platform)
              : (problem.platforms || [problem.platform]).filter(Boolean).map(value => ojPlatformDisplayName(value)).join(', ') || '-',
          },
          { key: 'problemId', label: '题号', width: '130px', render: problem => <span className={styles.titleLink}>{problem.problemId}</span> },
          ...((activeTab === 'platform' || isPersonalPublicTab) && role !== 'admin' ? [{
            key: 'solveStatus',
            label: '做题状态',
            width: '110px',
            render: (problem: Problem) => problem.solveStatus === 'accepted'
              ? <StatusBadge variant="success">已通过</StatusBadge>
              : problem.solveStatus === 'failed'
                ? <StatusBadge variant="error">未通过</StatusBadge>
                : null,
          }] : []),
          { key: 'title', label: '标题' },
          ...(!isPersonalPublicTab && (library !== 'platform' || role === 'admin') ? [
            { key: 'status', label: '发布状态', width: '110px', render: (problem: Problem) => statusBadge(problem.status, library) },
          ] : []),
          ...(!isPersonalPublicTab && (library !== 'platform' || role === 'admin' || role === 'teacher') ? [
            { key: 'visibility', label: '可见范围', width: '130px', render: (problem: Problem) => visibilityBadge(problem, library) },
          ] : []),
          ...(activeTab === 'organization' || isPersonalPublicTab ? [
            { key: 'ownerName', label: '创建人', width: '140px' },
          ] : []),
          ...(activeTab === 'organization' ? [
            { key: 'publishedAt', label: '发布时间', width: '150px', render: (problem: Problem) => problem.publishedAt ? new Date(problem.publishedAt).toLocaleDateString('zh-CN') : '-' },
          ] : []),
          { key: 'difficulty', label: '难度', width: '160px', render: problem => difficultyBadge(problem.difficulty) },
        ]}
      />
      {total > 0 && <Pagination currentPage={page} totalPages={totalPages} total={total} pageSize={pageSize} onPageChange={nextPage => navigate({ page: nextPage <= 1 ? null : String(nextPage) })} onPageSizeChange={nextSize => navigate({ pageSize: String(nextSize), page: null })} />}
      </>}
    </PageFrame>
  )
}
