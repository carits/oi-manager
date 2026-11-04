'use client'

import { ojPlatformDisplayName } from '@/lib/oj-platforms'
import { problemManagementHref } from '../model/problemManagementRouting'

import { useState, useEffect, useRef } from 'react'
import collisionStyles from './PlatformProblemManagementPage.collision.module.css'
import { TableRoot, TableHead, TableBody, TableRow, TableHeaderCell, TableCell } from '@/components/ui/TablePrimitives'
import unifiedStyles from './PlatformProblemManagementPage.unified.module.css'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import { Button } from '@/components/ui/Button'
import { useRouter, useSearchParams } from 'next/navigation'
import { useAuth } from '@/features/auth'
import { useToast } from '@/components/ui/Toast'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { Modal } from '@/components/ui/Modal'
import { Pagination } from '@/components/ui/Pagination'
import type { OjFetchJob, ProblemAdminListItem } from '@oi-manager/contracts'
import {
  archivePlatformManagedProblem,
  createOjFetchBatch,
  deleteOjFetchJob,
  getOjPlatformConfig,
  getOjFetcherSettings,
  listOjFetchJobs,
  listPlatformManagedProblems,
  retryOjFetchJob,
  completeManualOjFetchJob,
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
  { value: 'waiting_user', label: '待上传题面' },
  { value: 'duplicate', label: '已存在' },
]

export function PlatformProblemManagementPage() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const tabParam = searchParams.get('tab')
  const toast = useToast()
  const { user } = useAuth()
  const canManageCredentials = hasAccountCapability(user?.accountRole, 'manage-platform-secrets')
  const [confirmState, setConfirmState] = useState<{ id: string; message: string; action: () => Promise<void> } | null>(null)

  const [manualJob, setManualJob] = useState<FetchJob | null>(null)
  const [manualTitle, setManualTitle] = useState('')
  const [manualContent, setManualContent] = useState('')
  const [manualLanguage, setManualLanguage] = useState<'zh' | 'en'>('zh')
  const [manualTimeLimit, setManualTimeLimit] = useState('')
  const [manualMemoryLimit, setManualMemoryLimit] = useState('')
  const [manualSourceUrl, setManualSourceUrl] = useState('')
  const [manualSubmitting, setManualSubmitting] = useState(false)

  // 平台题库统一管理，导入记录作为次级入口。
  const [activeTab, setActiveTab] = useState<'fetch' | 'public'>(
    tabParam === 'fetch' ? 'fetch' : 'public'
  )

  // 拉取队列状态
  const [jobs, setJobs] = useState<FetchJob[]>([])
  const [jobsLoading, setJobsLoading] = useState(false)
  const [jobsPage, setJobsPage] = useState(() => Math.max(1, Number(searchParams.get('jobsPage') || 1)))
  const [jobsTotalPages, setJobsTotalPages] = useState(1)
  const [jobsTotal, setJobsTotal] = useState(0)
  const [jobsPageSize] = useState(20)
  const [jobsPlatformFilter, setJobsPlatformFilter] = useState(() => searchParams.get('jobsPlatform') || '')
  const [jobsStatusFilter, setJobsStatusFilter] = useState(() => searchParams.get('jobsStatus') || '')

  const updateJobFilterUrl = (patch: { platform?: string; status?: string; page?: number }) => {
    const params = new URLSearchParams(searchParams.toString())
    for (const [key, value] of Object.entries({
      jobsPlatform: patch.platform ?? jobsPlatformFilter,
      jobsStatus: patch.status ?? jobsStatusFilter,
      jobsPage: String(patch.page ?? jobsPage),
    })) {
      if (value) params.set(key, value)
      else params.delete(key)
    }
    router.replace(`/platform-admin/problems?${params.toString()}`, { scroll: false })
  }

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
  const [publicPage, setPublicPage] = useState(1)
  const [publicTotalPages, setPublicTotalPages] = useState(1)
  const [publicTotal, setPublicTotal] = useState(0)
  const [publicPageSize, setPublicPageSize] = useState(10)



  // 筛选
  const [selectedPlatform, setSelectedPlatform] = useState('')
  const [searchKeyword, setSearchKeyword] = useState('')
  const [statusFilter, setStatusFilter] = useState<'' | 'draft' | 'published' | 'archived'>('')
  const [readinessFilter, setReadinessFilter] = useState<'' | 'ready' | 'not_ready' | 'pending'>('')
  const [problemListError, setProblemListError] = useState('')
  const listSequence = useRef(0)

  // 切换tab时更新URL
  const handleTabChange = (tab: 'fetch' | 'public') => {
    setActiveTab(tab)
    router.push(`/platform-admin/problems?tab=${tab}`)
  }

  // ==================== 数据加载 ====================

  // 加载任务列表（支持分页和筛选）
  // silent=true 时不切换 loading 状态（用于自动刷新，避免滚动条跳动）
  const fetchJobs = async (silent = false) => {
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
  }

  // 加载当前平台的 Cookie 配置
  const fetchConfig = async () => {
    if (!canManageCredentials) return
    try {
      const result = await getOjPlatformConfig(fetchPlatform)
      setConfiguredCookieNames(result.cookieNames)
      setPlatformCookies({})
    } catch (error) {
      console.error('Failed to fetch config:', error)
    }
  }

  // 加载公共题库
  const fetchPublicProblems = async () => {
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
  }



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

  const openManualUpload = (job: FetchJob) => {
    setManualJob(job)
    setManualTitle(job.problemId)
    setManualContent('')
    setManualLanguage('zh')
    setManualTimeLimit('')
    setManualMemoryLimit('')
    setManualSourceUrl('')
  }

  const closeManualUpload = () => {
    if (!manualSubmitting) setManualJob(null)
  }

  const handleManualUpload = async () => {
    if (!manualJob) return
    const title = manualTitle.trim()
    const content = manualContent.trim()
    if (!title || !content) {
      toast.warning('请填写题目标题和完整题面')
      return
    }
    const parsePositiveInt = (value: string, label: string) => {
      if (!value.trim()) return undefined
      const parsed = Number(value)
      if (!Number.isInteger(parsed) || parsed <= 0) {
        toast.warning(label + '必须是正整数')
        throw new Error(label + '无效')
      }
      return parsed
    }
    try {
      const timeLimit = parsePositiveInt(manualTimeLimit, '时间限制')
      const memoryLimit = parsePositiveInt(manualMemoryLimit, '内存限制')
      setManualSubmitting(true)
      const result = await completeManualOjFetchJob(manualJob.id, {
        title,
        content,
        language: manualLanguage,
        ...(timeLimit === undefined ? {} : { timeLimit }),
        ...(memoryLimit === undefined ? {} : { memoryLimit }),
        ...(manualSourceUrl.trim() ? { sourceUrl: manualSourceUrl.trim() } : {}),
      })
      if (!result.ok) throw result.error
      toast.success('题面已上传，任务已完成')
      setManualJob(null)
      fetchJobs()
    } catch (error) {
      console.error('Failed to upload manual statement:', error)
      if (!(error instanceof Error && /无效/.test(error.message))) toast.error('上传题面失败')
    } finally {
      setManualSubmitting(false)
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

  // 删除题目
  const handleDeleteProblem = async (problemId: string) => {
    setConfirmState({
      id: problemId,
      message: '确定归档此题目？归档后不再供业务选题使用，历史提交与评测事实保留。',
      action: async () => {
        try {
          const result = await archivePlatformManagedProblem(problemId)
          if (!result.ok) throw result.error
          if (activeTab === 'public') fetchPublicProblems()

        } catch (error) {
          console.error('Failed to delete problem:', error)
          toast.error('归档失败')
        }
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

  useEffect(() => {
    if (activeTab === 'fetch' && canManageCredentials) fetchConfig()
  }, [canManageCredentials, activeTab])
  // 从 localStorage 恢复平台选择（SSR 安全）
  useEffect(() => {
    const saved = localStorage.getItem('oj-fetch-platform')
    if (saved && saved !== fetchPlatform) setFetchPlatform(saved)
  }, [])
  useEffect(() => {
    if (activeTab === 'fetch' && canManageCredentials) fetchConfig()
    localStorage.setItem('oj-fetch-platform', fetchPlatform)
  }, [canManageCredentials, fetchPlatform, activeTab])
  useEffect(() => { if (activeTab === 'public') void fetchPublicProblems(); return () => { listSequence.current++ } }, [activeTab, publicPage, publicPageSize, selectedPlatform, searchKeyword, statusFilter, readinessFilter])

  useEffect(() => { if (activeTab === 'fetch') fetchJobs() }, [activeTab, jobsPage, jobsPageSize, jobsPlatformFilter, jobsStatusFilter])

  // 自动刷新任务列表
  useEffect(() => {
    if (activeTab !== 'fetch') return
    const hasPending = jobs.some(j => j.status === 'pending' || j.status === 'fetching')
    if (hasPending) {
      const timer = setTimeout(() => fetchJobs(true), 2000)
      return () => clearTimeout(timer)
    }
  }, [activeTab, jobs])

  // ==================== 渲染辅助 ====================

  const renderStatus = (status: string) => {
    const map: Record<string, string> = {
      pending: '⏳ 等待中',
      fetching: '🔄 拉取中',
      success: '成功',
      failed: '失败',
      waiting_user: '待上传题面',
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
                <TableHeaderCell className={unifiedStyles.u6}>本地评测</TableHeaderCell>
                <TableHeaderCell className={unifiedStyles.u6}>操作</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {problems.map((problem) => {
                let source = problem.platform ? `${ojPlatformDisplayName(problem.platform)} / ${problem.problemId}` : '-'
                return (
                  <TableRow key={problem.id} className={unifiedStyles.u5}>
                    <TableCell className={unifiedStyles.u7}>{problem.problemId}</TableCell>
                    <TableCell className={unifiedStyles.u7}>
                      <Button variant="ghost" type="button" onClick={() => router.push(`/platform-admin/problems/${problem.id}`)} className={unifiedStyles.u8}>{problem.title}</Button>
                    </TableCell>
                    {showPlatform && <TableCell className={unifiedStyles.u9}>{source}</TableCell>}
                    <TableCell>{problem.status === 'published' ? '已发布' : problem.status === 'draft' ? '草稿' : problem.status === 'archived' ? '已归档' : '状态待确认'}</TableCell>
                    <TableCell><Button variant="ghost" onClick={() => router.push(problemManagementHref('/platform-admin', String(problem.id), { section: 'publish', focus: 'checks' }))}>{problem.judgeReadiness === 'ready' ? '已就绪' : problem.judgeReadiness === 'pending' ? '等待数据更新' : problem.judgeReadiness === 'not_ready' ? '条件未齐全' : problem.judgeConfigurationPresent ? '检查就绪情况' : '尚未配置'}</Button></TableCell>
                    <TableCell className={unifiedStyles.u7}>
                      <div className={unifiedStyles.u10}>
                        <Button variant="secondary" size="sm" onClick={() => router.push(`/platform-admin/problems/${problem.id}`)}>查看</Button>
                        <Button variant="secondary" size="sm" onClick={() => router.push(problemManagementHref('/platform-admin', String(problem.id), { returnTo: '/platform-admin/problems?tab=public' }))}>编辑</Button>
                        {showRefetch && problem.ojBindings && (
                          <Button variant="primary" size="sm" onClick={() => handleRefetchProblem(problem)}>重新拉取</Button>
                        )}
                        <Button variant="danger" size="sm" onClick={() => handleDeleteProblem(String(problem.id))}>归档</Button>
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
                <Select aria-label="选择" value={jobsPlatformFilter} onChange={(e) => { setJobsPlatformFilter(e.target.value); setJobsPage(1); updateJobFilterUrl({ platform: e.target.value, page: 1 }) }} className={unifiedStyles.filterSelect}>
                  {OJ_PLATFORMS.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
                </Select>
                <Select aria-label="选择" value={jobsStatusFilter} onChange={(e) => { setJobsStatusFilter(e.target.value); setJobsPage(1); updateJobFilterUrl({ status: e.target.value, page: 1 }) }} className={unifiedStyles.filterSelect}>
                  {JOB_STATUS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </Select>
                {(jobsPlatformFilter || jobsStatusFilter) && (
                  <Button variant="ghost" onClick={() => { setJobsPlatformFilter(''); setJobsStatusFilter(''); setJobsPage(1); updateJobFilterUrl({ platform: '', status: '', page: 1 }) }}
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
                        <TableCell className={unifiedStyles.u34}>{job.message || '-'}</TableCell>
                        <TableCell className={unifiedStyles.u7}>
                          <div className={unifiedStyles.u10}>
                            {job.createdProblemId && (
                              <Button variant="secondary" size="sm" onClick={() => router.push(`/platform-admin/problems/${job.createdProblemId}`)}>查看</Button>
                            )}
                            {(job.status === 'waiting_user' || job.status === 'failed') && (
                              <Button variant="primary" size="sm" onClick={() => openManualUpload(job)}>上传题面</Button>
                            )}
                            <Button variant={job.status === 'failed' || job.status === 'duplicate' ? 'primary' : 'secondary'} size="sm" onClick={() => handleRetry(job.id)}>
                              {job.status === 'failed' || job.status === 'duplicate' ? '重试' : '重新拉取'}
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
                onPageChange={setJobsPage}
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
                <Select aria-label="选择" value={selectedPlatform} onChange={(e) => { setSelectedPlatform(e.target.value); setPublicPage(1) }} className={unifiedStyles.filterSelect}>
                  {OJ_PLATFORMS.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
                </Select>
              </div>
              <div className={unifiedStyles.u36}>
                <label className={unifiedStyles.u17}>搜索</label>
                <Input type="text" value={searchKeyword} onChange={(e) => { setSearchKeyword(e.target.value); setPublicPage(1) }} placeholder="搜索题号或标题..."
                  className={unifiedStyles.u37} />
              </div>
              <label>本地评测<Select aria-label="筛选本地评测就绪情况" value={readinessFilter} onChange={event => { setReadinessFilter(event.target.value as typeof readinessFilter); setPublicPage(1) }}><option value="">全部就绪情况</option><option value="ready">已就绪</option><option value="not_ready">条件未齐全</option><option value="pending">等待数据更新</option></Select></label>
              <label>发布状态<Select aria-label="筛选发布状态" value={statusFilter} onChange={event => { setStatusFilter(event.target.value as typeof statusFilter); setPublicPage(1) }}><option value="">全部状态</option><option value="draft">草稿</option><option value="published">已发布</option><option value="archived">已归档</option></Select></label>
              <Button variant="ghost" onClick={() => { setSelectedPlatform(''); setSearchKeyword(''); setStatusFilter(''); setPublicPage(1) }}
                className={unifiedStyles.u28}>
                重置
              </Button>
              <Button variant="ghost" onClick={() => router.push('/platform-admin/problems/new')}
                className={unifiedStyles.u24}>
                + 新建题目
              </Button>
            </div>
            {problemListError && <p role="alert">{problemListError}<Button variant="ghost" onClick={() => void fetchPublicProblems()}>重新读取</Button></p>}
            {renderProblemTable(publicProblems, publicLoading, publicPage, publicTotalPages, publicTotal, publicPageSize, setPublicPage, setPublicPageSize, true, true)}
          </div>
        )}


      </div>

      <Modal
        isOpen={!!manualJob}
        onClose={closeManualUpload}
        title={manualJob ? '上传题面：' + ojPlatformDisplayName(manualJob.platform) + ' / ' + manualJob.problemId : '上传题面'}
        description="自动抓取失败的任务可以在这里补充题面。提交后会创建平台题库题目并将任务标记为成功。"
        size="lg"
        busy={manualSubmitting}
        closeOnOverlay={!manualSubmitting}
        footer={
          <>
            <Button variant="secondary" onClick={closeManualUpload} disabled={manualSubmitting}>取消</Button>
            <Button variant="primary" onClick={() => void handleManualUpload()} loading={manualSubmitting}>提交题面</Button>
          </>
        }
      >
        <div style={{ display: 'grid', gap: 12 }}>
          <label>题目标题<Input value={manualTitle} onChange={event => setManualTitle(event.target.value)} maxLength={300} disabled={manualSubmitting} /></label>
          <label>题面语言<Select value={manualLanguage} onChange={event => setManualLanguage(event.target.value as 'zh' | 'en')} disabled={manualSubmitting}><option value="zh">中文</option><option value="en">英文</option></Select></label>
          <label>题面内容（支持 Markdown）<Textarea rows={16} value={manualContent} onChange={event => setManualContent(event.target.value)} maxLength={2000000} disabled={manualSubmitting} placeholder="粘贴完整题面，至少包含题目描述、输入、输出和样例。" /></label>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <label>时间限制（毫秒，可选）<Input inputMode="numeric" value={manualTimeLimit} onChange={event => setManualTimeLimit(event.target.value)} disabled={manualSubmitting} /></label>
            <label>内存限制（MB，可选）<Input inputMode="numeric" value={manualMemoryLimit} onChange={event => setManualMemoryLimit(event.target.value)} disabled={manualSubmitting} /></label>
          </div>
          <label>来源链接（可选）<Input type="url" value={manualSourceUrl} onChange={event => setManualSourceUrl(event.target.value)} disabled={manualSubmitting} placeholder="https://..." /></label>
        </div>
      </Modal>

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
