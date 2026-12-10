'use client'

import { ojPlatformDisplayName } from '@/lib/oj-platforms'
import { problemManagementHref } from '../model/problemManagementRouting'

import { useCallback, useState, useEffect, useRef } from 'react'
import collisionStyles from './PlatformProblemManagementPage.collision.module.css'
import { TableRoot, TableHead, TableBody, TableRow, TableHeaderCell, TableCell } from '@/components/ui/TablePrimitives'
import unifiedStyles from './PlatformProblemManagementPage.unified.module.css'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import { useResource } from '@/hooks/useResource'
import type { LibraryDirectory } from '../model/problemLibraries'
import { ProblemTransferCenter } from './ProblemTransferCenter'
import { Button } from '@/components/ui/Button'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { getPublishStatusPresentation, getVisibilityPresentation } from '../model/problemVisibilityPresentation'
import { useRouter, useSearchParams } from 'next/navigation'
import { useUrlQuery } from '@/hooks/useUrlQuery'
import { useAuth } from '@/features/auth'
import { useToast } from '@/components/ui/Toast'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { Pagination } from '@/components/ui/Pagination'
import type { OjFetchJob, ProblemAdminListItem } from '@oi-manager/contracts'
import {
  createOjFetchBatch,
  deleteOjFetchJob,
  getOjPlatformConfig,
  getOjFetcherSettings,
  listOjFetchJobs,
  listPlatformManagedProblems,
  retryOjFetchJob,
  updateOjPlatformConfig,
} from '../api/platformProblemAdminApi'
import { hasAccountCapability } from '@/lib/capabilities'
import {
  OJ_PLATFORMS,
  OJ_PLATFORMS_NO_ALL,
  FETCHABLE_PLATFORMS,
  PLATFORM_COOKIE_FIELDS,
} from '@/lib/oj-platforms'

// 拉取任务类型
type FetchJob = OjFetchJob
type Problem = ProblemAdminListItem

// 拉取任务状态选项
const JOB_STATUS_OPTIONS = [
  { value: '', label: '全部状态' },
  { value: 'pending', label: '等待中' },
  { value: 'fetching', label: '拉取中' },
  { value: 'success', label: '成功' },
  { value: 'failed', label: '失败' },
]

export function PlatformProblemManagementPage() {
  const searchParams = useSearchParams()
  const { updateQuery } = useUrlQuery()
  const { sessionKey } = useAuth()
  if (searchParams.get('view') === 'transfers') return <div className={unifiedStyles.u11}>
    <h1 className={unifiedStyles.u12}>复制与迁移记录</h1>
    <Button variant="secondary" onClick={() => updateQuery({ view: null })}>返回题库管理</Button>
    <ProblemTransferCenter key={sessionKey} />
  </div>
  return <PlatformProblemCatalog />
}

function PlatformProblemCatalog() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { updateQuery } = useUrlQuery()
  const tabParam = searchParams.get('tab')
  const toast = useToast()
  const { user, sessionKey } = useAuth()
  const directory = useResource<LibraryDirectory>('/api/problem-libraries',{sessionKey,keepPreviousData:false})
  const canManageCredentials = hasAccountCapability(user?.accountRole, 'manage-platform-secrets')
  const [confirmState, setConfirmState] = useState<{ id: string; message: string; action: () => Promise<void> } | null>(null)

  // 平台题库统一管理，导入记录作为次级入口。
  const activeTab: 'fetch' | 'public' = tabParam === 'fetch' ? 'fetch' : 'public'

  // 拉取队列状态
  const [jobs, setJobs] = useState<FetchJob[]>([])
  const [jobsLoading, setJobsLoading] = useState(false)
  const jobsPageParam = Number(searchParams.get('jobsPage') || 1)
  const jobsPage = Number.isSafeInteger(jobsPageParam) && jobsPageParam > 0 ? jobsPageParam : 1
  const [jobsTotalPages, setJobsTotalPages] = useState(1)
  const [jobsTotal, setJobsTotal] = useState(0)
  const [jobsPageSize] = useState(20)
  const jobsPlatformFilter = searchParams.get('jobsPlatform') || ''
  const jobsStatusFilter = searchParams.get('jobsStatus') || ''

  // Cookie 配置（通用，按平台动态）
  const [platformCookies, setPlatformCookies] = useState<Record<string, string>>({})
  const [savingCookies, setSavingCookies] = useState(false)
  const [configuredCookieNames, setConfiguredCookieNames] = useState<string[]>([])

  // 批量拉取
  const [problemIdsInput, setProblemIdsInput] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [fetchPlatform, setFetchPlatform] = useState('luogu')
  const [maxBatchProblemIds, setMaxBatchProblemIds] = useState(200)

  // 公共题库
  const [publicProblems, setPublicProblems] = useState<Problem[]>([])
  const [publicLoading, setPublicLoading] = useState(false)
  const publicPageParam = Number(searchParams.get('publicPage') || 1)
  const publicPage = Number.isSafeInteger(publicPageParam) && publicPageParam > 0 ? publicPageParam : 1
  const [publicTotalPages, setPublicTotalPages] = useState(1)
  const [publicTotal, setPublicTotal] = useState(0)
  const publicPageSizeParam = Number(searchParams.get('publicPageSize') || 10)
  const publicPageSize = [10, 20, 50, 100].includes(publicPageSizeParam) ? publicPageSizeParam : 10



  // 筛选
  const selectedPlatform = searchParams.get('publicPlatform') || ''
  const searchKeyword = searchParams.get('publicQ') || ''
  const statusFilter = (searchParams.get('publicStatus') || '') as '' | 'draft' | 'published' | 'archived'
  const visibilityFilter = (searchParams.get('publicVisibility') || '') as '' | 'public' | 'private'
  const readinessFilter = (searchParams.get('publicReadiness') || '') as '' | 'ready' | 'not_ready' | 'pending'
  const [problemListError, setProblemListError] = useState('')
  const listSequence = useRef(0)

  // 切换tab时更新URL
  const handleTabChange = (tab: 'fetch' | 'public') => {
    updateQuery({ tab })
  }

  // ==================== 数据加载 ====================

  // 加载任务列表（支持分页和筛选）
  // silent=true 时不切换 loading 状态（用于自动刷新，避免滚动条跳动）
  const fetchJobs = useCallback(async (silent = false) => {
    try {
      if (!silent) setJobsLoading(true)
      const result = await listOjFetchJobs({
        page: jobsPage,
        pageSize: jobsPageSize,
        ...(jobsPlatformFilter ? { platform: jobsPlatformFilter } : {}),
        ...(jobsStatusFilter ? { status: jobsStatusFilter as FetchJob['status'] } : {}),
      })
      setJobs(result.data)
      setJobsTotalPages(result.totalPages || 1)
      setJobsTotal(result.total)
    } catch (error) {
      console.error('Failed to fetch jobs:', error)
    } finally {
      if (!silent) setJobsLoading(false)
    }
  }, [jobsPage, jobsPageSize, jobsPlatformFilter, jobsStatusFilter])

  // 加载当前平台的 Cookie 配置
  const fetchConfig = useCallback(async () => {
    if (!canManageCredentials) return
    try {
      const result = await getOjPlatformConfig(fetchPlatform)
      setConfiguredCookieNames(result.cookieNames)
      setPlatformCookies({})
    } catch (error) {
      console.error('Failed to fetch config:', error)
    }
  }, [canManageCredentials, fetchPlatform])

  // 加载公共题库
  const fetchPublicProblems = useCallback(async () => {
    const request = ++listSequence.current
    try {
      setPublicLoading(true)
      const result = await listPlatformManagedProblems({
        library: 'platform',
        page: publicPage,
        pageSize: publicPageSize,
        ...(selectedPlatform ? { platform: selectedPlatform } : {}),
        ...(searchKeyword ? { keyword: searchKeyword } : {}),
        ...(statusFilter ? { status: statusFilter } : {}),
        ...(visibilityFilter ? { visibility: visibilityFilter } : {}),
        ...(readinessFilter ? { judgeReadiness: readinessFilter } : {}),
      })
      if (request !== listSequence.current) return
      setProblemListError('')
      setPublicProblems(result.data)
      setPublicTotalPages(result.totalPages)
      setPublicTotal(result.total)
    } catch (error) {
      if (request !== listSequence.current) return
      console.error('Failed to fetch public problems:', error)
      setProblemListError('题库列表读取失败，请重新读取；已有记录保留。')
    } finally {
      if (request === listSequence.current) setPublicLoading(false)
    }
  }, [publicPage, publicPageSize, selectedPlatform, searchKeyword, statusFilter, visibilityFilter, readinessFilter])



  // ==================== 操作 ====================

  // 保存 Cookie 配置
  const handleSaveCookies = async () => {
    try {
      setSavingCookies(true)
      const cookies: Record<string, string> = {}
      // 只保存非空值
      for (const [key, value] of Object.entries(platformCookies)) {
        if (value) cookies[key] = value
      }
      const result = await updateOjPlatformConfig(fetchPlatform, cookies)
      if (!result.ok) throw result.error
      setConfiguredCookieNames(result.data.cookieNames)
      setPlatformCookies({})
      toast.success('配置已保存')
    } catch (error) {
      console.error('Failed to save config:', error)
      toast.error('保存失败')
    } finally {
      setSavingCookies(false)
    }
  }

  // 批量拉取
  const handleSubmit = async () => {
    const ids = problemIdsInput.split(/[\n,\s]+/).map(s => s.trim()).filter(Boolean)
    if (ids.length === 0) { toast.warning('请输入题号'); return }
    if (ids.length > maxBatchProblemIds) {
      toast.warning('单次最多拉取 ' + maxBatchProblemIds + ' 道题，请分批提交')
      return
    }
    try {
      setSubmitting(true)
      const result = await createOjFetchBatch(fetchPlatform, ids)
      if (!result.ok) throw result.error
      toast.success(`已创建 ${result.data.new} 个新任务，${result.data.existing} 个已存在`)
      setProblemIdsInput('')
      fetchJobs()
    } catch (error) {
      console.error('Failed to submit:', error)
      toast.error('提交失败')
    } finally {
      setSubmitting(false)
    }
  }

  // 重试任务
  const handleRetry = async (jobId: string) => {
    try {
      const result = await retryOjFetchJob(jobId)
      if (!result.ok) throw result.error
      fetchJobs()
    } catch (error) { console.error('Failed to retry:', error) }
  }

  // 删除任务
  const handleDelete = async (jobId: string) => {
    setConfirmState({
      id: jobId,
      message: '确定删除此任务？',
      action: async () => {
        try {
          const result = await deleteOjFetchJob(jobId)
          if (!result.ok) throw result.error
          fetchJobs()
        } catch (error) { console.error('Failed to delete:', error) }
      }
    })
  }

  // 重新拉取题目
  const handleRefetchProblem = async (problem: Problem) => {
    if (!problem.ojBindings) return
    try {
      const bindings = JSON.parse(problem.ojBindings)
      if (bindings.length > 0) {
        const { platform, problemId } = bindings[0]
        const result = await createOjFetchBatch(platform, [problemId])
        if (!result.ok) throw result.error
        handleTabChange('fetch')
      }
    } catch (error) { console.error('Failed to refetch:', error) }
  }

  // ==================== Effects ====================

  useEffect(() => {
    if (activeTab !== 'fetch') return
    void getOjFetcherSettings().then(settings => {
      setMaxBatchProblemIds(settings.maxBatchProblemIds)
    }).catch(() => undefined)
  }, [activeTab])

  // 从 localStorage 恢复平台选择（SSR 安全）
  useEffect(() => {
    const saved = localStorage.getItem('oj-fetch-platform')
    if (saved) setFetchPlatform(saved)
  }, [])
  useEffect(() => {
    if (activeTab === 'fetch' && canManageCredentials) fetchConfig()
    localStorage.setItem('oj-fetch-platform', fetchPlatform)
  }, [activeTab, canManageCredentials, fetchConfig, fetchPlatform])
  useEffect(() => {
    if (activeTab === 'public') void fetchPublicProblems()
    const sequence = listSequence
    return () => { sequence.current++ }
  }, [activeTab, fetchPublicProblems])

  useEffect(() => { if (activeTab === 'fetch') void fetchJobs() }, [activeTab, fetchJobs])

  // 自动刷新任务列表
  useEffect(() => {
    if (activeTab !== 'fetch') return
    const hasPending = jobs.some(j => j.status === 'pending' || j.status === 'fetching')
    if (hasPending) {
      const timer = setTimeout(() => fetchJobs(true), 2000)
      return () => clearTimeout(timer)
    }
  }, [activeTab, fetchJobs, jobs])

  // ==================== 渲染辅助 ====================

  const renderStatus = (status: string) => {
    const map: Record<string, string> = {
      pending: '⏳ 等待中',
      fetching: '🔄 拉取中',
      success: '成功',
      failed: '失败',
      duplicate: '已存在',
    }
    return <span className={unifiedStyles.statusText} data-status={status}>{map[status] || '状态待确认'}</span>
  }

  const renderAttachmentStatus = (status: string | null) => {
    if (!status) return <span className={unifiedStyles.u1}>-</span>
    const map: Record<string, string> = {
      pending: '⏳ 待处理',
      success: '成功',
      failed: '失败',
      skipped: '跳过',
    }
    return <span className={unifiedStyles.statusText} data-status={status}>{map[status] || '附件状态待确认'}</span>
  }

  // 渲染附件列：区分"无附件"和"有附件但xxx"
  const renderAttachmentColumn = (job: FetchJob) => {
    if (!job.hasAttachment) {
      return <span className={unifiedStyles.u1}>无附件</span>
    }
    return renderAttachmentStatus(job.attachmentStatus)
  }


  // 题目列表渲染
  const renderProblemTable = (
    problems: Problem[], loading: boolean, page: number, totalPages: number, total: number,
    pageSize: number, setPage: (p: number) => void, setPageSize?: (s: number) => void,
    showPlatform?: boolean, showRefetch?: boolean,
  ) => (
    <>
      {loading ? (
        <div className={unifiedStyles.u2}><span className={[("resource-skeleton-line"), collisionStyles.u1].filter(Boolean).join(' ')}  aria-label="内容正在准备" /></div>
      ) : problems.length === 0 ? (
        <div className={unifiedStyles.u2}>暂无题目</div>
      ) : (
        <div className={unifiedStyles.u3}>
          <TableRoot className={unifiedStyles.u4}>
            <TableHead>
              <TableRow className={unifiedStyles.u5}>
                <TableHeaderCell className={unifiedStyles.u6}>题号</TableHeaderCell>
                <TableHeaderCell className={unifiedStyles.u6}>标题</TableHeaderCell>
                {showPlatform && <TableHeaderCell className={unifiedStyles.u6}>来源</TableHeaderCell>}
                <TableHeaderCell className={unifiedStyles.u6}>发布状态</TableHeaderCell>
                <TableHeaderCell className={unifiedStyles.u6}>可见范围</TableHeaderCell>
                <TableHeaderCell className={unifiedStyles.u6}>本地评测</TableHeaderCell>
                <TableHeaderCell className={unifiedStyles.u6}>操作</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {problems.map((problem) => {
                let source = problem.platform ? `${ojPlatformDisplayName(problem.platform)} / ${problem.problemId}` : '-'
                const publishBadge = getPublishStatusPresentation(problem.status, problem.libraryScope || 'platform')
                const visBadge = getVisibilityPresentation(problem.visibility, problem.status, problem.libraryScope || 'platform')
                return (
                  <TableRow key={problem.id} className={unifiedStyles.u5}>
                    <TableCell className={unifiedStyles.u7}>{problem.problemId}</TableCell>
                    <TableCell className={unifiedStyles.u7}>
                      <Button variant="ghost" type="button" onClick={() => router.push(`/platform-admin/problems/${problem.id}`)} className={unifiedStyles.u8}>{problem.title}</Button>
                    </TableCell>
                    {showPlatform && <TableCell className={unifiedStyles.u9}>{source}</TableCell>}
                    <TableCell><StatusBadge variant={publishBadge.variant}>{publishBadge.text}</StatusBadge></TableCell>
                    <TableCell><StatusBadge variant={visBadge.variant}>{visBadge.text}</StatusBadge></TableCell>
                    <TableCell><Button variant="ghost" onClick={() => router.push(problemManagementHref('/platform-admin', String(problem.id), { section: 'publish', focus: 'checks' }))}>{problem.judgeReadiness === 'ready' ? '已就绪' : problem.judgeReadiness === 'pending' ? '等待数据更新' : problem.judgeReadiness === 'not_ready' ? '条件未齐全' : problem.judgeConfigurationPresent ? '检查就绪情况' : '尚未配置'}</Button></TableCell>
                    <TableCell className={unifiedStyles.u7}>
                      <div className={unifiedStyles.u10}>
                        <Button variant="secondary" size="sm" onClick={() => router.push(`/platform-admin/problems/${problem.id}`)}>查看</Button>
                        <Button variant="secondary" size="sm" onClick={() => router.push(problemManagementHref('/platform-admin', String(problem.id), { returnTo: '/platform-admin/problems?tab=public' }))}>编辑</Button>
                        {showRefetch && problem.ojBindings && (
                          <Button variant="primary" size="sm" onClick={() => handleRefetchProblem(problem)}>重新拉取</Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </TableRoot>
          <Pagination
            currentPage={page}
            totalPages={totalPages}
            total={total}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />
        </div>
      )}
    </>
  )

  // ==================== 渲染 ====================

  return (
    <>
      <div className={unifiedStyles.u11}>
        <h1 className={unifiedStyles.u12}>题库管理</h1>

        {/* Tab 切换 */}
        <div className={unifiedStyles.u13}>
          <Button variant="ghost" className={unifiedStyles.tabButton} data-active={activeTab === 'fetch'} onClick={() => handleTabChange('fetch')}>导入记录</Button>
          <Button variant="ghost" className={unifiedStyles.tabButton} data-active={activeTab === 'public'} onClick={() => handleTabChange('public')}>平台题库</Button>
          {directory.data?.transfersEnabled && <Button variant="ghost" className={unifiedStyles.tabButton} onClick={() => updateQuery({ view: 'transfers' })}>复制与迁移记录</Button>}
        </div>

        {/* ==================== 拉取队列 Tab ==================== */}
        {activeTab === 'fetch' && (
          <div>
            {/* 拉取配置（统一平台选择 + Cookie + 批量拉取） */}
            <div className={unifiedStyles.u14}>
              <h2 className={unifiedStyles.u15}>拉取配置</h2>

              {/* 统一平台选择 */}
              <div className={unifiedStyles.u16}>
                <label className={unifiedStyles.u17}>选择平台</label>
                <div className={unifiedStyles.u18}>
                  <Select aria-label="选择" value={fetchPlatform} onChange={(e) => setFetchPlatform(e.target.value)} className={unifiedStyles.filterSelect}>
                    {OJ_PLATFORMS_NO_ALL.map(p => (
                      <option key={p.value} value={p.value}>{p.label}</option>
                    ))}
                  </Select>
                  {!FETCHABLE_PLATFORMS.find(p => p.value === fetchPlatform) && (
                    <span className={unifiedStyles.u19}>
                      该平台暂未支持拉取，敬请期待
                    </span>
                  )}
                </div>
              </div>

              {/* Cookie 配置（仅对该平台有字段定义时显示） */}
              {PLATFORM_COOKIE_FIELDS[fetchPlatform] && canManageCredentials && (
                <div className={unifiedStyles.u20}>
                  <p className={unifiedStyles.u21}>
                    已保存的值不会回传到浏览器。当前已配置：
                    {configuredCookieNames.length > 0 ? configuredCookieNames.join('、') : '无'}。
                    输入的新值会整体替换现有配置。
                  </p>
                  <div className={unifiedStyles.u22}>
                    {PLATFORM_COOKIE_FIELDS[fetchPlatform].map(field => (
                      <div key={field.key}>
                        <label className={unifiedStyles.u17}>{field.label}</label>
                        <Input type="text" value={platformCookies[field.key] || ''} onChange={(e) => setPlatformCookies({ ...platformCookies, [field.key]: e.target.value })} placeholder={field.placeholder}
                          className={unifiedStyles.u23} />
                      </div>
                    ))}
                    <Button variant="ghost" onClick={handleSaveCookies} disabled={savingCookies}
                      className={unifiedStyles.u24}>
                      {savingCookies ? '保存中...' : '保存配置'}
                    </Button>
                  </div>
                </div>
              )}

              {/* 批量拉取 */}
              <div className={PLATFORM_COOKIE_FIELDS[fetchPlatform] && canManageCredentials ? unifiedStyles.batchFetchSeparated : undefined}>
                <h3 className={unifiedStyles.u25}>批量拉取</h3>
                <p className={unifiedStyles.u21}>单次最多拉取 {maxBatchProblemIds} 道题；上限可通过服务器配置项 OJ_FETCH_MAX_BATCH_PROBLEM_IDS 调整（允许范围 1～1000）。</p>
                <Textarea value={problemIdsInput} onChange={(e) => setProblemIdsInput(e.target.value)}
                  placeholder="输入题号，每行一个或逗号分隔，例如：&#10;P1001&#10;P1002&#10;B2001"
                  className={unifiedStyles.u26} />
                <div className={unifiedStyles.u10}>
                  <Button variant="ghost" onClick={handleSubmit} disabled={submitting}
                    className={unifiedStyles.u27}>
                    {submitting ? '提交中...' : '开始拉取'}
                  </Button>
                  <Button variant="ghost" onClick={() => setProblemIdsInput('')}
                    className={unifiedStyles.u28}>
                    清空
                  </Button>
                </div>
              </div>
            </div>

            {/* 任务列表 */}
            <div className={unifiedStyles.u29}>
              <div className={unifiedStyles.u30}>
                <h2 className={unifiedStyles.u31}>任务列表</h2>
                <Button variant="secondary" size="sm" onClick={() => fetchJobs()}>刷新</Button>
              </div>

              {/* 任务筛选栏 */}
              <div className={unifiedStyles.u32}>
                  <Select aria-label="选择" value={jobsPlatformFilter} onChange={(e) => updateQuery({ jobsPlatform: e.target.value || null, jobsPage: null })} className={unifiedStyles.filterSelect}>
                  {OJ_PLATFORMS.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
                </Select>
                  <Select aria-label="选择" value={jobsStatusFilter} onChange={(e) => updateQuery({ jobsStatus: e.target.value || null, jobsPage: null })} className={unifiedStyles.filterSelect}>
                  {JOB_STATUS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </Select>
                {(jobsPlatformFilter || jobsStatusFilter) && (
                  <Button variant="ghost" onClick={() => updateQuery({ jobsPlatform: null, jobsStatus: null, jobsPage: null })}
                    className={unifiedStyles.u28}>
                    重置筛选
                  </Button>
                )}
              </div>

              {jobsLoading ? (
                <div className={unifiedStyles.u2}><span className={[("resource-skeleton-line"), collisionStyles.u2].filter(Boolean).join(' ')}  aria-label="内容正在准备" /></div>
              ) : !jobs || jobs.length === 0 ? (
                <div className={unifiedStyles.u2}>暂无任务</div>
              ) : (
                <TableRoot className={unifiedStyles.u4}>
                  <TableHead>
                    <TableRow className={unifiedStyles.u5}>
                      <TableHeaderCell className={unifiedStyles.u6}>平台</TableHeaderCell>
                      <TableHeaderCell className={unifiedStyles.u6}>题号</TableHeaderCell>
                      <TableHeaderCell className={unifiedStyles.u6}>状态</TableHeaderCell>
                      <TableHeaderCell className={unifiedStyles.u6}>附件</TableHeaderCell>
                      <TableHeaderCell className={unifiedStyles.u33}>信息</TableHeaderCell>
                      <TableHeaderCell className={unifiedStyles.u6}>操作</TableHeaderCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {jobs.map((job) => (
                      <TableRow key={job.id} className={unifiedStyles.u5}>
                        <TableCell className={unifiedStyles.u7}>{ojPlatformDisplayName(job.platform)}</TableCell>
                        <TableCell className={unifiedStyles.u7}>{job.problemId}</TableCell>
                        <TableCell className={unifiedStyles.u7}>{renderStatus(job.status)}</TableCell>
                        <TableCell className={unifiedStyles.u7}>{renderAttachmentColumn(job)}</TableCell>
                        <TableCell className={unifiedStyles.u34}>{job.message ? '任务需要处理，请重试' : '-'}</TableCell>
                        <TableCell className={unifiedStyles.u7}>
                          <div className={unifiedStyles.u10}>
                            {job.createdProblemId && (
                              <Button variant="secondary" size="sm" onClick={() => router.push(`/platform-admin/problems/${job.createdProblemId}`)}>查看</Button>
                            )}
                            <Button variant={job.status === 'failed' ? 'primary' : 'secondary'} size="sm" onClick={() => handleRetry(job.id)}>
                              {job.status === 'failed' ? '重试' : '重新拉取'}
                            </Button>
                            <Button variant="secondary" size="sm" onClick={() => handleDelete(job.id)}>删除</Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </TableRoot>
              )}
              <Pagination
                currentPage={jobsPage}
                totalPages={jobsTotalPages}
                total={jobsTotal}
                pageSize={jobsPageSize}
                onPageChange={page => updateQuery({ jobsPage: page > 1 ? String(page) : null })}
              />
            </div>
          </div>
        )}

        {/* ==================== 公共题库 Tab ==================== */}
        {activeTab === 'public' && (
          <div>
            <div className={unifiedStyles.u35}>
              <div>
                <label className={unifiedStyles.u17}>平台</label>
                <Select aria-label="选择" value={selectedPlatform} onChange={(e) => updateQuery({ publicPlatform: e.target.value || null, publicPage: null })} className={unifiedStyles.filterSelect}>
                  {OJ_PLATFORMS.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
                </Select>
              </div>
              <div className={unifiedStyles.u36}>
                <label className={unifiedStyles.u17}>搜索</label>
                <Input type="text" value={searchKeyword} onChange={(e) => updateQuery({ publicQ: e.target.value || null, publicPage: null })} placeholder="搜索题号或标题..."
                  className={unifiedStyles.u37} />
              </div>
              <label>本地评测<Select aria-label="筛选本地评测就绪情况" value={readinessFilter} onChange={event => updateQuery({ publicReadiness: event.target.value || null, publicPage: null })}><option value="">全部就绪情况</option><option value="ready">已就绪</option><option value="not_ready">条件未齐全</option><option value="pending">等待数据更新</option></Select></label>
              <label>发布状态<Select aria-label="筛选发布状态" value={statusFilter} onChange={event => updateQuery({ publicStatus: event.target.value || null, publicPage: null })}><option value="">全部状态</option><option value="draft">草稿</option><option value="published">已发布</option><option value="archived">已归档</option></Select></label>
              <label>可见范围<Select aria-label="筛选可见范围" value={visibilityFilter} onChange={event => updateQuery({ publicVisibility: event.target.value || null, publicPage: null })}><option value="">全部可见范围</option><option value="public">公开题库</option><option value="private">仅授权使用</option></Select></label>
              <Button variant="ghost" onClick={() => updateQuery({ publicPlatform: null, publicQ: null, publicStatus: null, publicVisibility: null, publicReadiness: null, publicPage: null })}
                className={unifiedStyles.u28}>
                重置
              </Button>
              <Button variant="ghost" onClick={() => router.push('/platform-admin/problems/new')}
                className={unifiedStyles.u24}>
                + 新建题目
              </Button>
            </div>
            {problemListError && <p role="alert">{problemListError}<Button variant="ghost" onClick={() => void fetchPublicProblems()}>重新读取</Button></p>}
            {renderProblemTable(publicProblems, publicLoading, publicPage, publicTotalPages, publicTotal, publicPageSize, page => updateQuery({ publicPage: page > 1 ? String(page) : null }), pageSize => updateQuery({ publicPageSize: pageSize === 10 ? null : String(pageSize), publicPage: null }), true, true)}
          </div>
        )}


      </div>

      <ConfirmModal
        isOpen={!!confirmState}
        onClose={() => setConfirmState(null)}
        onConfirm={async () => { await confirmState?.action(); setConfirmState(null) }}
        title="确认操作"
        message={confirmState?.message || ''}
        confirmText="确认"
        danger
      />
    </>
  )
}
