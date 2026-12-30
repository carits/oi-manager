'use client'

import { useEffect, useId, useState } from 'react'
import Link from 'next/link'
import { formatProblemDifficulty, ProblemContracts, type EndpointData } from '@oi-manager/contracts'
import { parseProblemSearchInput } from '@oi-manager/shared'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { ChevronDown, Pencil, Plus, RotateCcw, Search, Shuffle, SlidersHorizontal } from 'lucide-react'
import { useAuth } from '@/features/auth'
import { UserAvatar } from '@/components/user/UserAvatar'
import { ConfirmDialog } from '@/components/ui/Dialogs'
import { archiveProblem } from '../api/problemEditorApi'
import { ProblemCreateDialog } from './ProblemCreateDialog'
import { useResource } from '@/hooks/useResource'
import { publicErrorMessage } from '@/lib/humanErrors'
import { OJ_PLATFORMS, ojPlatformDisplayName } from '@/lib/oj-platforms'
import { Button } from '@/components/ui/Button'
import { Checkbox, Input, Select } from '@/components/ui/FormControls'
import { FormField } from '@/components/ui/FormField'
import { PageFrame } from '@/components/ui/PageFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import { Pagination } from '@/components/ui/Pagination'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { Table, type Column } from '@/components/ui/Table'
import { Tabs } from '@/components/ui/Tabs'
import { ToolbarGroup } from '@/components/ui/Toolbar'
import { ProblemDifficultyFilters, difficultyFilterKeys } from './ProblemDifficultyFilters'
import { ProblemTagFilters, tagFilterKeys } from './ProblemTagFilters'
import { ProblemTransferCenter } from './ProblemTransferCenter'
import { listProblems } from '../api/platformProblemAdminApi'
import { difficultyColorStyle } from '../model/problemDifficultyColors'
import { libraryLabel, libraryTargetForWorkspace, visibleWorkspaceLibraries, type LibraryDirectory } from '../model/problemLibraries'
import { getPublishStatusPresentation, getVisibilityPresentation, visibilityFilterOptions } from '../model/problemVisibilityPresentation'
import { problemManagementHref } from '../model/problemManagementRouting'
import styles from './ProblemList.module.css'

type ProblemListResponse = EndpointData<typeof ProblemContracts.listAdmin>
type Problem = ProblemListResponse['data'][number] & { permissions?: { canEdit: boolean } }
type LibraryView = 'find' | 'manage'
interface LibraryCreator { id: string; name: string; count: number }
interface ProblemListProps { role: 'teacher' | 'student' | 'admin' }

const filterKeys = [
  'keyword', 'platform', 'ownership', 'ownerId', 'status', 'visibility', 'judgeReadiness', 'algorithmTags',
  'includeDescendants', 'tagProblemListId', 'tagTrainingRoundId', ...tagFilterKeys, ...difficultyFilterKeys,
]

function difficultyBadge(difficulty?: string | null) {
  const label = formatProblemDifficulty(difficulty)
  return <StatusBadge variant="neutral" style={difficultyColorStyle(label)}>{label}</StatusBadge>
}

export function ProblemList({ role }: ProblemListProps) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = new URLSearchParams(useSearchParams().toString())
  const { sessionKey, user } = useAuth()
  const [archiving, setArchiving] = useState<Problem | null>(null)
  const [archivingBusy, setArchivingBusy] = useState(false)
  const [archiveError, setArchiveError] = useState('')
  const [creating, setCreating] = useState(false)
  const legacyLibrary = searchParams.get('library')
  const context = libraryTargetForWorkspace(pathname)
  const workspace = context.scope === 'organization' && !['organization', 'school'].includes(legacyLibrary || '')
    ? { scope: 'personal' as const } : context
  const organizationLibrary = context.scope === 'organization' && user?.organizationId === context.organizationId
    ? user.organizationName?.trim() || '所属组织' : null
  const pathPrefix = pathname.replace(/\/problems\/?$/, '')
  const directory = useResource<LibraryDirectory>('/api/problem-libraries', { sessionKey, dedupingInterval: 0 })
  const libraries = visibleWorkspaceLibraries(directory.data?.items || [], workspace)
  const ownLibrary = libraries.find(item => item.scope === workspace.scope)
  const canFind = libraries.some(item => item.scope === 'platform')
  const canManage = Boolean(ownLibrary)
  const manageLabel = workspace.scope === 'organization' ? '组织题目' : workspace.scope === 'platform' ? '平台题目' : '我的题目'

  const explicitView = searchParams.get('view')
  const transferView = explicitView === 'transfers' && directory.data?.transfersEnabled === true
  const listView = transferView ? searchParams.get('fromView') : explicitView
  const requestedView = listView === 'manage' || (listView !== 'find' && ['personal', 'organization', 'school'].includes(legacyLibrary || ''))
    ? 'manage' : 'find'
  const view = directory.data && requestedView === 'manage' && !canManage ? 'find'
    : directory.data && requestedView === 'find' && !canFind && canManage ? 'manage' : requestedView
  const managing = view === 'manage'
  const myProblems = managing && workspace.scope === 'personal'
  // 旧链接里的高级筛选不能继续限制「我的题目」，保留另一个标签页的筛选记录。
  if (myProblems) {
    for (const key of filterKeys) {
      if (key !== 'keyword' && key !== 'status') searchParams.delete(key)
    }
  }
  const page = Math.max(1, Number.parseInt(searchParams.get('page') || '', 10) || 1)
  const pageSize = Math.min(100, Math.max(10, Number.parseInt(searchParams.get('pageSize') || '', 10) || 20))
  const keyword = searchParams.get('keyword') || ''
  const platform = searchParams.get('platform') || ''
  const ownership = searchParams.get('ownership') || (legacyLibrary === 'personal_public' ? 'personal' : legacyLibrary === 'platform' ? 'platform' : '')
  const ownerId = !managing || workspace.scope === 'organization' ? searchParams.get('ownerId') || '' : ''
  const judgeReadiness = managing && workspace.scope === 'platform' ? searchParams.get('judgeReadiness') || '' : ''
  const status = managing ? searchParams.get('status') || '' : ''
  const visibility = managing ? searchParams.get('visibility') || '' : ''
  const showTags = !managing && searchParams.get('algorithmTags') === 'true'
  const [searchInput, setSearchInput] = useState(keyword)
  const [randomBusy, setRandomBusy] = useState(false)
  const [randomMessage, setRandomMessage] = useState('')
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(false)
  const [showProgress, setShowProgress] = useState(false)
  const advancedFiltersId = useId()
  useEffect(() => setSearchInput(keyword), [keyword])

  const query = new URLSearchParams({ library: managing ? workspace.scope : 'discover', page: String(page), pageSize: String(pageSize) })
  if (managing && workspace.scope === 'organization') query.set('managed', 'true')
  for (const [key, value] of Object.entries({ keyword, platform, ownerId, judgeReadiness, status, visibility })) {
    if (value) query.set(key, value)
  }
  if (!managing && ['platform', 'personal', 'mine', 'organization'].includes(ownership)) query.set('ownership', ownership)
  if (showTags) query.set('algorithmTags', 'true')
  for (const key of [...tagFilterKeys, ...difficultyFilterKeys, 'includeDescendants', 'tagProblemListId', 'tagTrainingRoundId']) {
    const value = searchParams.get(key)
    if (value) query.set(key, value)
  }

  const canFetchProblems = !transferView && (managing ? canManage : canFind)
  const resource = useResource<ProblemListResponse>(canFetchProblems ? '/api/problems?' + query : null, {
    keepPreviousData: false, sessionKey, isEmpty: result => !result.data.length, dedupingInterval: 15000,
  })
  const creators = useResource<LibraryCreator[]>(
    canFetchProblems && managing && workspace.scope === 'organization' && role === 'teacher' ? '/api/problems/library/creators' : null,
    { sessionKey, dedupingInterval: 60000 },
  )

  const returnTo = pathname + (searchParams.size ? '?' + searchParams : '')
  const problemHref = (id: number) => pathPrefix + '/problems/' + id + '?returnTo=' + encodeURIComponent(returnTo)
  const openProblem = (problem: Problem) => router.push(problemHref(problem.id))

  const replaceQuery = (next: URLSearchParams) => {
    const href = pathname + (next.size ? '?' + next : '')
    if (typeof window !== 'undefined') window.history.replaceState(null, '', href)
    else router.replace(href, { scroll: false })
  }
  const navigate = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams.toString())
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    setRandomMessage('')
    replaceQuery(next)
  }

  const switchView = (target: LibraryView) => {
    if (target === view) return
    const next = new URLSearchParams(searchParams.toString())
    for (const key of [...filterKeys, 'page', 'pageSize']) {
      const value = key === 'ownership' && !managing ? ownership : next.get(key)
      const saved = next.get(target + '.' + key)
      if (value) next.set(view + '.' + key, value)
      else next.delete(view + '.' + key)
      next.delete(target + '.' + key)
      if (saved) next.set(key, saved)
      else next.delete(key)
    }
    next.delete('library')
    next.set('view', target)
    setSearchInput(next.get('keyword') || '')
    setRandomMessage('')
    replaceQuery(next)
  }

  const search = () => navigate({ keyword: searchInput.trim() || null, page: null })
  const hasFilters = Boolean(ownership || filterKeys.some(key => key !== 'algorithmTags' && searchParams.has(key)))
  const resetFilters = () => {
    setSearchInput('')
    const changes = Object.fromEntries(filterKeys.filter(key => key !== 'algorithmTags').map(key => [key, null]))
    navigate({ ...changes, library: null, view, page: null })
  }
  const pickRandom = async () => {
    setRandomBusy(true)
    setRandomMessage('')
    const randomQuery = new URLSearchParams(query)
    randomQuery.set('page', '1')
    randomQuery.set('pageSize', '1')
    randomQuery.set('random', 'true')
    randomQuery.delete('algorithmTags')
    try {
      const result = await listProblems(ProblemContracts.listAdmin.query.parse(Object.fromEntries(randomQuery)))
      if (window.location.pathname + window.location.search !== returnTo) return
      if (result.data[0]) openProblem(result.data[0])
      else setRandomMessage('当前筛选条件下没有可选题目。')
    } catch (error) {
      if (window.location.pathname + window.location.search === returnTo) {
        setRandomMessage(publicErrorMessage(error, '随机选题失败，请重试。'))
      }
    } finally {
      setRandomBusy(false)
    }
  }

  const libraryHint = (problem: Problem) => {
    if (managing || !problem.libraryScope) return undefined
    if (problem.libraryScope === 'organization') return organizationLibrary ?? undefined
    if (problem.libraryScope === 'platform') return libraryLabel.platform
    if (user && problem.ownerId === user.userId) return libraryLabel.personal
    return problem.ownerName ? problem.ownerName + '的个人题库' : '个人题库'
  }
  const titleColumn: Column<Problem> = {
    key: 'title', label: '标题', className: styles.titleColumn,
    render: problem => <div className={styles.titleCell}>
      <Link href={problemHref(problem.id)} title={libraryHint(problem)} className={managing ? styles.titleLink : styles.practiceTitle}>{problem.title}</Link>
      {showTags && Boolean(problem.algorithmTags?.length) && <div className={styles.tagList}>
        {problem.algorithmTags?.map(tag => <StatusBadge key={tag} variant="neutral">{tag}</StatusBadge>)}
      </div>}
    </div>,
  }
  const sourceColumn: Column<Problem> = {
    key: 'platform', label: '来源', width: '8rem', render: problem => ojPlatformDisplayName(problem.platform),
  }
  const difficultyColumn: Column<Problem> = {
    key: 'difficulty', label: '难度', width: '7.5rem', render: problem => difficultyBadge(problem.difficulty),
  }
  const identifierColumn: Column<Problem> = { key: 'problemId', label: '题号', width: '6rem', className: styles.identifierColumn }
  const ownerColumn: Column<Problem> = {
    key: 'ownerName', label: managing ? '创建者' : '所有者', width: '9rem', className: styles.ownerColumn,
    render: problem => {
      if (!managing && problem.libraryScope === 'organization') {
        const name = organizationLibrary || '所属组织'
        return <button type="button" className={styles.ownerName} title={name + '的题目'}
          onClick={() => navigate({ library: null, ownership: 'organization', ownerId: null, page: null })}>
          <UserAvatar name={name} size="xs" decorative /><span>{name}</span>
        </button>
      }
      const official = problem.libraryScope === 'platform'
      const name = official ? 'Carits' : problem.ownerId && problem.ownerId === user?.userId ? '我' : problem.ownerName?.trim()
      if (!name) return '—'
      const identity = <><UserAvatar name={name} avatar={official ? '/logo.png' : problem.ownerAvatar} size="xs" decorative />
        <span>{name}</span></>
      if (managing || (!official && !problem.ownerId)) return <span className={styles.ownerName}>{identity}</span>
      return <button type="button" className={styles.ownerName} title={name + '的公开题目'}
        onClick={() => navigate({ library: null, ownership: official ? 'platform' : 'personal',
          ownerId: official ? null : String(problem.ownerId), page: null })}>{identity}</button>
    },
  }
  const visibilityColumn: Column<Problem> = {
    key: 'visibility', label: '可见范围', width: '130px',
    render: problem => {
      if (!problem.visibility) return '—'
      const info = getVisibilityPresentation(problem.visibility, problem.status, problem.libraryScope || workspace.scope)
      return <StatusBadge variant={info.variant}>{info.text}</StatusBadge>
    },
  }
  const columns: Column<Problem>[] = managing ? [
    identifierColumn,
    titleColumn,
    difficultyColumn,
    sourceColumn,
    {
      key: 'status', label: workspace.scope === 'personal' ? '使用状态' : '发布状态', width: '7rem',
      render: problem => {
        const info = getPublishStatusPresentation(problem.status, workspace.scope)
        const label = workspace.scope === 'personal' && problem.status === 'active' ? '已启用' : info.text
        return <StatusBadge variant={info.variant}>{label}</StatusBadge>
      },
    },
    visibilityColumn,
    ...(workspace.scope === 'organization' ? [ownerColumn] : []),
  ] : [
    { ...sourceColumn, label: '来源平台', width: '12%' },
    {
      ...identifierColumn,
      className: styles.practiceNumber,
      width: '10%',
      render: problem => <Link className={styles.numberLink} href={problemHref(problem.id)}>{problem.problemId}</Link>,
    },
    {
      key: 'solveStatus', label: '做题状态', width: '110px', className: styles.practiceStatus,
      render: problem => {
        if (problem.solveStatus === 'accepted') return <StatusBadge variant="success">已通过</StatusBadge>
        if (showProgress && problem.solveStatus === 'failed') return <StatusBadge variant="neutral">已尝试</StatusBadge>
        return null
      },
    },
    titleColumn,
    ownerColumn,
    visibilityColumn,
    { ...difficultyColumn, width: '13%' },
  ]

  const parsedKeyword = parseProblemSearchInput(keyword)
  const hasAdvancedFilters = Boolean(visibility || (managing && ownerId) || judgeReadiness || tagFilterKeys.some(key => searchParams.has(key)))
  const emptyDescription = parsedKeyword && parsedKeyword.platform && platform && parsedKeyword.platform !== platform
    ? '搜索中的来源与当前来源筛选不一致。'
    : keyword ? '请检查题号、标题或当前筛选条件。' : undefined
  const total = resource.data?.total ?? 0
  const tabItems = [
    ...(canFind ? [{ value: 'find' as const, label: '找题' }] : []),
    ...(canManage ? [{ value: 'manage' as const, label: manageLabel }] : []),
  ]

  async function archive() {
    if (!archiving || archivingBusy) return
    setArchivingBusy(true)
    try {
      const result = await archiveProblem(String(archiving.id))
      if (!result.ok) { setArchiveError(result.error.userMessage); return }
      setArchiving(null)
      await resource.retry()
    } catch {
      setArchiveError('归档失败，请刷新题库后重试')
    } finally { setArchivingBusy(false) }
  }
  const statusField = managing && <FormField label="状态"><Select value={status} onChange={event => navigate({ status: event.target.value || null, page: null })}>
    <option value="">全部状态</option>
    <option value="draft">草稿</option>
    <option value={myProblems ? 'active' : 'published'}>{myProblems ? '已启用' : '已发布'}</option>
    {workspace.scope !== 'organization' && <option value="archived">已归档</option>}
  </Select></FormField>
  return <PageFrame className={styles.libraryPage}>
    {archiving && <ConfirmDialog isOpen title="归档题目" confirmText="归档" danger loading={archivingBusy}
      onConfirm={archive} onClose={() => setArchiving(null)} message={<>
        归档《{archiving.title}》后不能再练习或新增教学引用，已有活动和成绩保留。
        {archiveError && <p role="alert">{archiveError}</p>}
      </>} />}
    {creating && ownLibrary?.canCreate && <ProblemCreateDialog key={sessionKey} prefix={pathPrefix}
      returnTo={returnTo} onClose={() => setCreating(false)} />}
    <PageHeader title={transferView ? '复制与迁移记录' : '题库'} actions={<ToolbarGroup>
      {transferView ? <Button variant="secondary" onClick={() => navigate({ view, fromView: null })}>返回题库</Button> : <>
        {canFetchProblems && !managing && <Button variant="secondary" icon={<Shuffle size={16} />}
          disabled={randomBusy || !total} onClick={() => void pickRandom()}>
          {randomBusy ? '正在选题' : '随机一题'}
        </Button>}
        {ownLibrary?.canCreate && <Button icon={<Plus size={17} />}
          onClick={() => setCreating(true)}>新建题目</Button>}
      </>}
    </ToolbarGroup>} />
    {transferView ? <ProblemTransferCenter key={sessionKey || 'anonymous'} /> : <>
      {tabItems.length > 1 && <div className={styles.viewTabs}><Tabs label="题库视图" value={view} onChange={switchView} items={tabItems} /></div>}
      {randomMessage && <p role="status" className={styles.muted}>{randomMessage}</p>}
      {canFetchProblems && <section className={styles.filterPanel} aria-label="题目筛选">
        <form className={myProblems ? undefined : styles.filterGrid} onSubmit={event => { event.preventDefault(); search() }}>
          <div className={myProblems ? styles.personalSearch : styles.searchBar}>
            <FormField label="题号或标题"><Input type={myProblems ? 'search' : 'text'} value={searchInput} onChange={event => setSearchInput(event.target.value)}
              placeholder={myProblems ? '搜索题号或标题' : '输入关键词，如 P1000'} /></FormField>
            {myProblems && statusField}
            <Button type="submit" icon={<Search size={16} />}>搜索</Button>
          </div>
          {!myProblems && <FormField label="来源平台"><Select value={platform} onChange={event => navigate({ platform: event.target.value || null, page: null })}>
            {OJ_PLATFORMS.map(option => <option key={option.value} value={option.value}>{option.value ? option.label : '全部来源'}</option>)}
          </Select></FormField>}
          {!managing && <FormField label="所有者"><Select value={ownerId ? 'author' : ownership}
            onChange={event => navigate({ library: null, ownerId: null, ownership: event.target.value || null, page: null })}>
            <option value="">全部所有者</option>
            {ownerId && <option value="author">指定用户的公开题目</option>}
            <option value="platform">Carits</option>
            {organizationLibrary && <option value="organization">{organizationLibrary}</option>}
            <option value="personal">个人</option>
            {workspace.scope === 'personal' && canManage && <option value="mine">我</option>}
          </Select></FormField>}
          {!myProblems && statusField}
          {!myProblems && <ProblemDifficultyFilters compact query={searchParams.toString()} onChange={navigate} />}
        </form>
        {!myProblems && <>
        <div className={styles.filterOptions}>
          <div className={styles.filterActions}>
            <Button variant="secondary" size="sm" icon={<SlidersHorizontal size={15} aria-hidden="true" />}
              aria-expanded={moreFiltersOpen} aria-controls={advancedFiltersId} onClick={() => setMoreFiltersOpen(open => !open)}>
              {hasAdvancedFilters ? '更多筛选（已应用）' : '更多筛选'}<ChevronDown size={14} aria-hidden="true" className={styles.filterChevron} />
            </Button>
            {hasFilters && <Button variant="text" size="sm" icon={<RotateCcw size={14} />} onClick={resetFilters}>重置筛选</Button>}
          </div>
          {!managing && <div className={styles.displayOptions}>
            <Checkbox label="显示练习进度" checked={showProgress} onChange={event => setShowProgress(event.target.checked)} />
            <Checkbox label="显示算法标签" checked={showTags}
              onChange={event => navigate({ algorithmTags: event.target.checked ? 'true' : null })} />
          </div>}
        </div>
        <div id={advancedFiltersId} className={styles.advancedFilters} hidden={!moreFiltersOpen}>
          {moreFiltersOpen && <>
            {managing && <div className={styles.moreFields}>
              <FormField label="可见范围"><Select value={visibility} onChange={event => navigate({ visibility: event.target.value || null, page: null })}>
                {visibilityFilterOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
              </Select></FormField>
              {Boolean(creators.data?.length) && <FormField label="创建者"><Select value={ownerId} onChange={event => navigate({ ownerId: event.target.value || null, page: null })}>
                <option value="">全部所有者</option>
                {creators.data?.map(creator => <option key={creator.id} value={creator.id}>{creator.name}</option>)}
              </Select></FormField>}
              {workspace.scope === 'platform' && <FormField label="本地评测状态"><Select value={judgeReadiness}
                onChange={event => navigate({ judgeReadiness: event.target.value || null, page: null })}>
                <option value="">全部评测状态</option>
                <option value="ready">可评测</option>
                <option value="pending">待处理</option>
                <option value="not_ready">未就绪</option>
              </Select></FormField>}
            </div>}
            <ProblemTagFilters query={searchParams.toString()} onChange={navigate} />
          </>}
        </div>
        </>}
      </section>}
      <div className={styles.results}>
        <Table<Problem>
          stackOnMobile
          caption={managing ? manageLabel : '可练习的题目'}
          data={resource.data?.data || []}
          loading={directory.state.state === 'pending' || resource.state.state === 'pending'}
          refreshing={resource.state.state === 'ready' && resource.state.refreshing}
          error={directory.error?.userMessage || (resource.state.state === 'error' ? resource.state.error.userMessage : undefined)}
          onRetry={directory.error ? directory.retry : resource.retry}
          emptyText={keyword ? '未找到匹配题目' : '暂无题目'}
          emptyDescription={emptyDescription}
          onRowClick={openProblem}
          actions={managing ? problem => problem.permissions?.canEdit
            ? <div className={styles.manageLinks}><Link href={problemManagementHref(pathPrefix, String(problem.id), { returnTo })} className={styles.editLink}>
                <Pencil size={15} aria-hidden="true" />{problem.status === 'draft' ? '继续编辑' : '编辑'}
              </Link>
              <Link href={problemManagementHref(pathPrefix, String(problem.id), { returnTo, section: 'publish' })} className={styles.editLink}>检查与发布</Link>
              {workspace.scope === 'personal' && problem.status !== 'archived' && <button type="button" className={styles.archive}
                onClick={() => { setArchiveError(''); setArchiving(problem) }}>归档</button>}
            </div> : null : undefined}
          columns={columns}
        />
        {total > 0 && <Pagination currentPage={page} totalPages={resource.data?.totalPages || 1} total={total}
          pageSize={pageSize} onPageChange={next => navigate({ page: next <= 1 ? null : String(next) })}
          onPageSizeChange={next => navigate({ pageSize: String(next), page: null })} />}
      </div>
      {directory.data?.transfersEnabled && <div className={styles.secondaryActions}>
        <Button variant="ghost" onClick={() => navigate({ view: 'transfers', fromView: view })}>复制与迁移记录</Button>
      </div>}
    </>}
  </PageFrame>
}
