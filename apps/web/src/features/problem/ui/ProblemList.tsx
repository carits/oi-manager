'use client'

import { useEffect, useState } from 'react'
import { formatProblemDifficulty } from '@oi-manager/contracts'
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
import { MyProblemCollaborations } from './MyProblemCollaborations'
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
  canArchive: boolean
}

type LocalEvaluationState = 'ready' | 'unconfigured' | 'incomplete' | 'checking' | 'unavailable' | 'error' | 'unknown'

interface Problem {
  id: string
  title: string
  problemId: string
  platform: string
  difficulty?: string | null
  platforms?: string[]
  status: 'draft' | 'active' | 'published' | 'archived'
  ownerId: string
  ownerName: string
  createdAt: string
  publishedAt?: string | null
  permissions: ProblemPermissions
  solveStatus?: 'accepted' | 'failed'
  localEvaluation?: {
    state: LocalEvaluationState
    formalCaseCount?: number
    sampleCaseCount?: number
  }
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

const statusOptions = [
  { value: '', label: '全部状态' },
  { value: 'draft', label: '草稿' },
  { value: 'published', label: '已发布' },
  { value: 'archived', label: '已归档' },
]

const statusBadge = (status: Problem['status']) => {
  if (status === 'active') return <StatusBadge variant="success">已启用</StatusBadge>
  if (status === 'published') return <StatusBadge variant="success">已发布</StatusBadge>
  if (status === 'archived') return <StatusBadge variant="neutral">已归档</StatusBadge>
  return <StatusBadge variant="warning">草稿</StatusBadge>
}

const difficultyBadge = (difficulty?: string | null) => {
  return <StatusBadge variant="neutral">{formatProblemDifficulty(difficulty)}</StatusBadge>
}

const localEvaluationLabel: Record<LocalEvaluationState, string> = {
  ready: '可评测',
  unconfigured: '未配置',
  incomplete: '待完善',
  checking: '检查中',
  unavailable: '暂不可用',
  error: '数据异常',
  unknown: '待确认',
}

function localEvaluationBadge(problem: Problem, role: ProblemListProps['role']) {
  const state = problem.localEvaluation?.state || 'unknown'
  const variant = state === 'ready' ? 'success' : ['checking', 'unknown', 'unavailable'].includes(state) ? 'neutral' : state === 'unconfigured' ? 'warning' : 'error'
  const details = role !== 'student' && problem.localEvaluation && (
    problem.localEvaluation.formalCaseCount !== undefined || problem.localEvaluation.sampleCaseCount !== undefined
  )
    ? ` · 正式 ${problem.localEvaluation.formalCaseCount ?? 0} · 样例 ${problem.localEvaluation.sampleCaseCount ?? 0}`
    : ''
  return <StatusBadge variant={variant as 'success' | 'neutral' | 'warning' | 'error'}>{localEvaluationLabel[state]}{details}</StatusBadge>
}

export function ProblemList({ role }: ProblemListProps) {
  const router = useRouter()
  const pathname = usePathname()
  const organizationId = pathname.match(/^\/org\/([^/]+)/)?.[1]
  const searchParams = useSearchParams()
  const { sessionKey } = useAuth()
  const workspace = libraryTargetForWorkspace(pathname)
  const directory = useResource<LibraryDirectory>('/api/problem-libraries', { sessionKey, keepPreviousData: false })
  const libraries = visibleWorkspaceLibraries(directory.data?.items || [], workspace)
  const requested = searchParams.get('library')
  const selected = libraries.find(item => item.scope === requested) || libraries[0]
  const library: LibraryScope = selected?.scope || workspace.scope
  const transferView = searchParams.get('view') === 'transfers'
  const collaborationsView = workspace.scope === 'personal' && searchParams.get('view') === 'collaborations'
  const inLibrary = !transferView && !collaborationsView
  const isTeacherWorkspace = role === 'teacher'
  const page = Math.max(1, Number(searchParams.get('page')) || 1)
  const pageSize = Math.max(10, Number(searchParams.get('pageSize')) || 20)
  const keyword = searchParams.get('keyword') || ''
  const platform = searchParams.get('platform') || ''
  const judgeReadiness = searchParams.get('judgeReadiness') || ''
  const parsedKeyword = parseProblemSearchInput(keyword)
  const status = library !== 'platform' ? searchParams.get('status') || '' : ''
  const ownerId = library === 'organization' ? searchParams.get('ownerId') || '' : ''
  const [searchInput, setSearchInput] = useState(keyword)
  const pathPrefix = organizationId ? `/org/${organizationId}` : role === 'admin' ? '/platform-admin' : '/personal'

  useEffect(() => setSearchInput(keyword), [keyword])

  const query = new URLSearchParams({ library, page: String(page), pageSize: String(pageSize) })
  if (library === 'organization' && organizationId) query.set('organizationId', organizationId)
  if (keyword) query.set('keyword', keyword)
  if (platform) query.set('platform', platform)
  if (status) query.set('status', status)
  if (ownerId) query.set('ownerId', ownerId)
  if (role === 'admin' && judgeReadiness) query.set('judgeReadiness', judgeReadiness)
  for (const key of [...tagFilterKeys, ...difficultyFilterKeys]) {
    if (searchParams.get(key)) query.set(key, searchParams.get(key)!)
  }
  if (searchParams.get('includeDescendants') === 'false') query.set('includeDescendants', 'false')
  for (const key of ['tagProblemListId', 'tagTrainingRoundId']) {
    if (searchParams.get(key)) query.set(key, searchParams.get(key)!)
  }
  const resource = useResource<ProblemListResponse>(selected && inLibrary ? `/api/problems?${query}` : null, {
    keepPreviousData: false,
    sessionKey,
    isEmpty: data => data.data.length === 0,
    dedupingInterval: 15000,
  })
  const creators = useResource<LibraryCreator[]>(
    selected && inLibrary && isTeacherWorkspace && library === 'organization' ? '/api/problems/library/creators' : null,
    { sessionKey, keepPreviousData: false, isEmpty: data => data.length === 0, dedupingInterval: 30000 },
  )
  const problems = resource.data?.data || []
  const total = resource.data?.total || 0
  const totalPages = resource.data?.totalPages || 1

  const searchLooksLikeProblemId = Boolean(parsedKeyword && (
    parsedKeyword.qualified || /^(?=.*\d)[A-Za-z0-9._-]+$/.test(parsedKeyword.problemId)
  ))
  const emptyText = keyword ? '未找到匹配题目' : '暂无题目'
  const emptyDescription = !keyword
    ? library === 'organization' ? '暂无符合条件的组织题目。' : library === 'personal' ? '暂无符合条件的个人题目。' : '当前筛选条件下没有平台题目。'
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

  const switchLibrary = (nextLibrary: LibraryScope) => {
    navigate({
      library: nextLibrary, view: null,
      platform: null,
      status: null,
      ownerId: null,
      judgeReadiness: null,
      page: null,
    })
  }

  const resetFilters = () => {
    setSearchInput('')
    navigate({ keyword: null, platform: null, status: null, ownerId: null, judgeReadiness: null, page: null, includeDescendants: null, ...Object.fromEntries([...tagFilterKeys, ...difficultyFilterKeys].map(key => [key, null])) })
  }

  return (
    <PageFrame>
      <PageHeader
        title={transferView ? '复制与迁移记录' : collaborationsView ? '与我协作' : libraryLabel[library]}
        actions={<ToolbarGroup>
          {!inLibrary
            ? <Button variant="secondary" onClick={() => navigate({ view: null, page: null })}>返回题库</Button>
            : <>
              {workspace.scope === 'personal' && <Button variant="secondary" onClick={() => navigate({ view: 'collaborations', page: null })}>与我协作</Button>}
              {directory.data?.transfersEnabled && <Button variant="secondary" onClick={() => navigate({ view: 'transfers', page: null })}>复制与迁移记录</Button>}
              {selected?.canCreate && selected.scope === workspace.scope && <Button icon={<Plus size={17} />} onClick={() => router.push(`${pathPrefix}/problems/new`)}>新建题目</Button>}
            </>}
        </ToolbarGroup>}
      />
      {transferView ? <ProblemTransferCenter key={sessionKey || 'anonymous'} /> : collaborationsView ? <MyProblemCollaborations key={sessionKey} embedded /> : <>
      {libraries.length > 1 && <Tabs label="题库范围" value={library} onChange={switchLibrary}
        items={libraries.map(item => ({ value: item.scope, label: libraryLabel[item.scope] }))} />}
      <Toolbar>
        <ToolbarGroup>
          {(
            <Select className={[(styles.search), collisionStyles.u1].filter(Boolean).join(' ')} aria-label="来源平台" value={platform} onChange={event => navigate({ platform: event.target.value || null, page: null })}>
              {OJ_PLATFORMS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </Select>
          )}
          {library !== 'platform' && (
            <Select className={[(styles.search), collisionStyles.u2].filter(Boolean).join(' ')}  aria-label="题目状态" value={status} onChange={event => navigate({ status: event.target.value || null, page: null })}>
              {statusOptions.map(option => option.value === 'published' && library === 'personal' ? { value: 'active', label: '已启用' } : option).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </Select>
          )}
          {library === 'organization' && creators.data && creators.data.length > 0 && (
            <Select className={[(styles.search), collisionStyles.u3].filter(Boolean).join(' ')}  aria-label="创建教师" value={ownerId} onChange={event => navigate({ ownerId: event.target.value || null, page: null })}>
              <option value="">全部创建教师</option>
              {creators.data.map(creator => <option key={creator.id} value={creator.id}>{creator.name} ({creator.count})</option>)}
            </Select>
          )}
          {role === 'admin' && library === 'platform' && (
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
          {(keyword || platform || status || ownerId || judgeReadiness || [...tagFilterKeys, ...difficultyFilterKeys].some(key => searchParams.has(key))) && <Button variant="secondary" icon={<RotateCcw size={16} />} onClick={resetFilters}>重置</Button>}
          <Button icon={<Search size={16} />} onClick={() => navigate({ keyword: searchInput.trim() || null, page: null })}>搜索</Button>
        </ToolbarGroup>
      </Toolbar>
      <ProblemTagFilters query={searchParams.toString()} onChange={navigate} />
      <ProblemDifficultyFilters query={searchParams.toString()} onChange={navigate} />

      <Table
        data={problems}
        loading={directory.isLoading || resource.state.state === 'pending' && !resource.state.previousData}
        refreshing={resource.state.state === 'ready' && resource.state.refreshing}
        error={directory.error?.userMessage || (resource.state.state === 'error' && !resource.state.previousData ? resource.state.error.userMessage : undefined)}
        onRetry={directory.error ? directory.retry : resource.retry}
        emptyText={emptyText}
        emptyDescription={emptyDescription}
        rowKey={problem => problem.id}
        onRowClick={problem => router.push(`${pathPrefix}/problems/${problem.id}?returnTo=${encodeURIComponent(pathname + '?' + searchParams.toString())}`)}
        actions={library === 'platform' ? undefined : problem => problem.permissions.canEdit
          ? <Button size="sm" variant="secondary" icon={<Pencil size={15} />} onClick={() => router.push(problemManagementHref(pathPrefix, problem.id, { returnTo: pathname + '?' + searchParams.toString() }))}>编辑</Button>
          : null}
        columns={[
          {
            key: 'platform',
            label: library === 'organization' ? '来源' : '来源平台',
            width: '140px',
            render: (problem: Problem) => library === 'platform'
              ? ojPlatformDisplayName(problem.platform)
              : (problem.platforms || [problem.platform]).filter(Boolean).map(value => ojPlatformDisplayName(value)).join(', ') || '-',
          },
          { key: 'problemId', label: '题号', width: '130px', render: problem => <span className={styles.titleLink}>{problem.problemId}</span> },
          ...(library === 'platform' && role !== 'admin' ? [{
            key: 'solveStatus',
            label: '做题状态',
            width: '110px',
            render: (problem: Problem) => problem.solveStatus === 'accepted'
              ? <StatusBadge variant="success">已通过</StatusBadge>
              : problem.solveStatus === 'failed'
                ? <StatusBadge variant="error">未通过</StatusBadge>
                : null,
          }] : []),
          {
            key: 'localEvaluation',
            label: '本地评测',
            width: '190px',
            render: (problem: Problem) => localEvaluationBadge(problem, role),
          },
          { key: 'title', label: '标题' },
          ...(library !== 'platform' ? [
            { key: 'status', label: '状态', width: '100px', render: (problem: Problem) => statusBadge(problem.status) },
            ...(library === 'organization' ? [{ key: 'ownerName', label: '创建人', width: '140px' }] : []),
            ...(library === 'organization' ? [{ key: 'publishedAt', label: '发布时间', width: '150px', render: (problem: Problem) => problem.publishedAt ? new Date(problem.publishedAt).toLocaleDateString('zh-CN') : '-' }] : []),
          ] : []),
          { key: 'difficulty', label: '难度', width: '160px', render: problem => difficultyBadge(problem.difficulty) },
        ]}
      />
      {total > 0 && <Pagination currentPage={page} totalPages={totalPages} total={total} pageSize={pageSize} onPageChange={nextPage => navigate({ page: nextPage <= 1 ? null : String(nextPage) })} onPageSizeChange={nextSize => navigate({ pageSize: String(nextSize), page: null })} />}
      </>}
    </PageFrame>
  )
}
