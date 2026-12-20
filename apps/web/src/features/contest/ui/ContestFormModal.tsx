'use client'

import { formatDateTimeMinute, formatDurationClock, parseDurationClock, toDateTimeLocalString } from '@/lib/durationClock'
import { toLocalDateTimeInput } from '@/lib/localDateTime'
import { publicErrorMessage } from '@/lib/humanErrors'
import { useState, useEffect, useRef } from 'react'
import collisionStyles from './ContestFormModal.collision.module.css'
import unifiedStyles from './ContestFormModal.unified.module.css'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import apiClient from '@/lib/apiClient'
import { useToast } from '@/components/ui/Toast'
import { Button } from '@/components/ui/Button'
import { ConfirmDialog, FormDialog } from '@/components/ui/Dialogs'
import { UserAvatar } from '@/components/user/UserAvatar'
import { useAuth } from '@/features/auth'
import { ProblemListEditor, type AddProblemReferences } from '@/features/problem-selection'
import { assertContestProblemMembership, contestProblemDeletions, contestProblemOrders, contestProblemSnapshot } from '../model/contestSaveIntegrity'

type StepResponse<T> = { success: boolean; data?: T; message?: string }
function responseData<T>(response: StepResponse<T>, message: string): T {
  if (!response.success || response.data === undefined || response.data === null) throw new Error(response.message || message)
  return response.data
}

interface ResolvedProblem { found: boolean; canonicalProblemId: string; title: string; created: boolean }
interface ContentOption {
  key: string
  sourceType: 'canonical' | 'user' | 'contest' | 'none'
  title: string | null
  format: string
  language: string | null
  authorUsername: string | null
  fileName: string | null
  previewText: string | null
}
interface ContentOptions {
  statement: ContentOption[]
  solution: ContentOption[]
  currentSelection?: { statementOptionKey: string | null; solutionOptionKey: string | null }
}
interface ProblemRow {
  id: string
  contestProblemId?: string
  platform: string
  problemId: string
  alias: string
  points: number
  resolving: boolean
  resolved: ResolvedProblem | null
  existing?: boolean
  contentOptionsLoading?: boolean
  contentOptionsError?: string
  statementOptions?: ContentOption[]
  solutionOptions?: ContentOption[]
  statementOptionKey?: string
  solutionOptionKey?: string
  originalStatementOptionKey?: string
  originalSolutionOptionKey?: string
}
interface ContestFormInfo {
  title: string
  description?: string | null
  format: 'oi' | 'ioi' | 'icpc'
  problemIdVisible?: boolean
  solutionVisible?: boolean
  includeAdminInRanking?: boolean
  startTime: string
  endTime: string
}
interface ContestParticipantCandidate {
  userId: string
  displayName: string
  username: string
  avatar: string | null
  teamNames: string[]
  action: 'DIRECT' | 'INVITE' | 'EXISTING'
}

interface ContestRatingConfig {
  scope?: 'NONE' | 'ORGANIZATION' | 'GLOBAL' | 'BOTH'
  weight?: number
  organizationMinParticipants?: number
  globalMinParticipants?: number
  revision?: number
  lockedAt?: string | null
  editable?: boolean
  allowedScopes?: Array<'NONE' | 'ORGANIZATION' | 'GLOBAL' | 'BOTH'>
}
interface ExistingContestProblem {
  id: string
  platform?: string | null
  platformProblemId?: string | null
  problemId: string
  problemTitle?: string | null
  alias?: string | null
  points?: number | null
}
type IdResponse = { id: string | number }
interface ContestFormModalProps {
  isOpen: boolean
  onClose: () => void
  teamId?: string
  schoolId?: string
  organizationId?: string
  contestId?: string
  onSaved?: () => void
  mode?: 'contest' | 'homework'
}

function infoSnapshot(info: ContestFormInfo): string {
  return JSON.stringify({
    title: info.title, description: info.description || '', format: info.format,
    problemIdVisible: info.problemIdVisible ?? false, solutionVisible: info.solutionVisible ?? false,
    includeAdminInRanking: info.includeAdminInRanking ?? false,
    startTime: new Date(info.startTime).toISOString(), endTime: new Date(info.endTime).toISOString(),
  })
}

let tempIdCounter = 0

/** A reopened modal or another target never inherits outstanding callbacks or save receipts. */
export function ContestFormModal(props: ContestFormModalProps) {
  const { sessionKey } = useAuth()
  if (!props.isOpen) return null
  const key = JSON.stringify([sessionKey, props.contestId, props.organizationId, props.teamId, props.schoolId, props.mode])
  return <ContestFormEditor key={key} {...props} />
}

function ContestFormEditor({ isOpen, onClose, teamId, schoolId, organizationId, contestId, onSaved, mode = 'contest' }: ContestFormModalProps) {
  const toast = useToast()
  const { user } = useAuth()
  const isEdit = Boolean(contestId)
  const entityName = mode === 'contest' ? '比赛' : '作业'
  const mountedRef = useRef(false)
  const savingRef = useRef(false)
  const readyRef = useRef(false)
  const baselineProblemsRef = useRef<ExistingContestProblem[] | null>(null)
  const baselineInfoRef = useRef('')
  const optionRequestsRef = useRef(new Map<string, number>())
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [format, setFormat] = useState<'oi' | 'ioi' | 'icpc'>('ioi')
  const [startTime, setStartTime] = useState('')
  const [endTime, setEndTime] = useState('')
  const [durationText, setDurationText] = useState('')
  useEffect(() => {
    const startMs = Date.parse(startTime)
    const endMs = Date.parse(endTime)
    if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs > startMs) {
      const minutes = Math.round((endMs - startMs) / 60_000)
      if (parseDurationClock(durationText) !== minutes) {
        setDurationText(formatDurationClock(minutes))
      }
    }
  }, [endTime, startTime]) // eslint-disable-line react-hooks/exhaustive-deps
  const handleContestStartTimeChange = (nextStart: string) => {
    setStartTime(nextStart)
    const nextStartMs = Date.parse(nextStart)
    const minutes = parseDurationClock(durationText)
    if (!Number.isNaN(nextStartMs) && minutes && minutes > 0) {
      setEndTime(toDateTimeLocalString(new Date(nextStartMs + minutes * 60_000)))
    }
  }
  const handleContestDurationChange = (raw: string) => {
    setDurationText(raw)
    const startMs = Date.parse(startTime)
    const minutes = parseDurationClock(raw)
    if (!Number.isNaN(startMs) && minutes && minutes > 0) {
      setEndTime(toDateTimeLocalString(new Date(startMs + minutes * 60_000)))
    } else if (!raw.trim()) {
      setEndTime('')
    }
  }
  const handleContestDurationBlur = () => {
    const minutes = parseDurationClock(durationText)
    if (minutes && minutes > 0) setDurationText(formatDurationClock(minutes))
  }
  const [problemIdVisible, setProblemIdVisible] = useState(false)
  const [solutionVisible, setSolutionVisible] = useState(false)
  const [includeAdminInRanking, setIncludeAdminInRanking] = useState(false)
  const [ratingScope, setRatingScope] = useState<'NONE' | 'ORGANIZATION' | 'GLOBAL' | 'BOTH'>('NONE')
  const [ratingWeight, setRatingWeight] = useState('1')
  const [organizationRatingMinimum, setOrganizationRatingMinimum] = useState('5')
  const [globalRatingMinimum, setGlobalRatingMinimum] = useState('20')
  const [ratingRevision, setRatingRevision] = useState(0)
  const [ratingLocked, setRatingLocked] = useState(false)
  const [allowedRatingScopes, setAllowedRatingScopes] = useState<Array<'NONE' | 'ORGANIZATION' | 'GLOBAL' | 'BOTH'>>(['NONE'])
  const [recoveryContestId, setRecoveryContestId] = useState<string | null>(null)
  const [recoveryMessage, setRecoveryMessage] = useState('')
  const [recoveryBlocked, setRecoveryBlocked] = useState(false)
  const [saveReceipts, setSaveReceipts] = useState<string[]>([])
  const [originalStartTime, setOriginalStartTime] = useState<Date | null>(null)
  const [originalStartTimeStr, setOriginalStartTimeStr] = useState('')
  const [problemRows, setProblemRows] = useState<ProblemRow[]>([])
  const [problemEditorBlocked, setProblemEditorBlocked] = useState(false)
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(isEdit)
  const [loadError, setLoadError] = useState('')
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [initialSnapshot, setInitialSnapshot] = useState('')
  const [baselinePending, setBaselinePending] = useState(true)
  const [confirmContent, setConfirmContent] = useState(false)
  const [closeRequested, setCloseRequested] = useState(false)
  const [participantCandidates, setParticipantCandidates] = useState<ContestParticipantCandidate[]>([])
  const [selectedParticipantIds, setSelectedParticipantIds] = useState<string[]>([])
  const [participantQuery, setParticipantQuery] = useState('')
  const [participantLoading, setParticipantLoading] = useState(!isEdit && mode === 'contest' && Boolean(organizationId || teamId))
  const [participantError, setParticipantError] = useState('')

  useEffect(() => {
    mountedRef.current = true
    const optionRequests = optionRequestsRef.current
    return () => { mountedRef.current = false; optionRequests.clear() }
  }, [])

  useEffect(() => {
    let cancelled = false
    const current = () => !cancelled && mountedRef.current
    readyRef.current = false
    setBaselinePending(true)
    setLoadError('')
    if (!contestId) {
      baselineProblemsRef.current = []
      const now = new Date()
      let hours = now.getHours()
      const date = new Date(now.getFullYear(), now.getMonth(), now.getDate())
      if (now.getMinutes() > 0 || now.getSeconds() > 0) hours += 1
      if (hours >= 22) { date.setDate(date.getDate() + 1); hours = 8 }
      date.setHours(hours, 0, 0, 0)
      setStartTime(toLocalDateTimeInput(date))
      const end = new Date(date)
      end.setHours(end.getHours() + 3)
      setEndTime(toLocalDateTimeInput(end))
      readyRef.current = true
      return () => { cancelled = true }
    }
    const load = async () => {
      setLoading(true)
      try {
        const [infoRes, problemsRes, ratingRes] = await Promise.all([
          apiClient.get<ContestFormInfo>(`/api/contests/${contestId}`),
          apiClient.get<ExistingContestProblem[]>(`/api/contests/${contestId}/problems`),
          mode === 'contest' ? apiClient.get<ContestRatingConfig>(`/api/contests/${contestId}/rating-config`) : Promise.resolve(null),
        ])
        if (!current()) return
        const info = responseData(infoRes, '比赛信息加载失败')
        const problems = responseData(problemsRes, '比赛题目加载失败')
        const config = ratingRes ? responseData(ratingRes, 'Rating 配置加载失败') : null
        const rows: ProblemRow[] = await Promise.all(problems.map(async problem => {
          const options = responseData(await apiClient.get<ContentOptions>(`/api/contests/${contestId}/problems/${problem.id}/content-options`), '题面和题解选项加载失败')
          const statementKey = options.currentSelection?.statementOptionKey ?? options.statement[0]?.key
          const solutionKey = options.currentSelection?.solutionOptionKey ?? options.solution.find(option => option.key !== 'none')?.key ?? 'none'
          return {
            id: `existing-${problem.id}`, contestProblemId: String(problem.id),
            platform: problem.platform || 'carits', problemId: problem.platformProblemId || problem.problemId,
            alias: problem.alias || '', points: problem.points ?? 100, resolving: false,
            resolved: { found: true, canonicalProblemId: problem.problemId, title: problem.problemTitle || '', created: false }, existing: true,
            statementOptions: options.statement, solutionOptions: options.solution,
            statementOptionKey: statementKey, solutionOptionKey: solutionKey,
            originalStatementOptionKey: statementKey, originalSolutionOptionKey: solutionKey,
          }
        }))
        if (!current()) return
        baselineProblemsRef.current = problems
        baselineInfoRef.current = infoSnapshot(info)
        setTitle(info.title)
        setDescription(info.description || '')
        setFormat(info.format)
        setProblemIdVisible(info.problemIdVisible ?? false)
        setSolutionVisible(info.solutionVisible ?? false)
        setIncludeAdminInRanking(info.includeAdminInRanking ?? false)
        const start = toLocalDateTimeInput(new Date(info.startTime))
        setStartTime(start)
        setOriginalStartTimeStr(start)
        setOriginalStartTime(new Date(info.startTime))
        setEndTime(toLocalDateTimeInput(new Date(info.endTime)))
        if (config) {
          setRatingScope(config.scope || 'NONE')
          setRatingWeight(String(config.weight ?? 1))
          setOrganizationRatingMinimum(String(config.organizationMinParticipants ?? 5))
          setGlobalRatingMinimum(String(config.globalMinParticipants ?? 20))
          setRatingRevision(config.revision ?? 0)
          setRatingLocked(Boolean(config.lockedAt) || config.editable === false)
          if (config.allowedScopes) setAllowedRatingScopes(config.allowedScopes)
        }
        setProblemRows(rows)
        readyRef.current = true
      } catch (error) {
        if (current()) setLoadError(publicErrorMessage(error, '比赛信息加载失败，请重试'))
      } finally {
        if (current()) setLoading(false)
      }
    }
    void load()
    return () => { cancelled = true }
  }, [contestId, mode, loadAttempt])

  useEffect(() => {
    if (isEdit || mode !== 'contest') return
    if (teamId) setAllowedRatingScopes(['NONE'])
    else if (organizationId) setAllowedRatingScopes(['NONE', 'ORGANIZATION'])
    else if (user && ['super_admin', 'platform_admin'].includes(user.accountRole)) setAllowedRatingScopes(['NONE', 'GLOBAL', 'BOTH'])
    else setAllowedRatingScopes(['NONE'])
  }, [isEdit, mode, organizationId, teamId, user, format])

  useEffect(() => {
    if (!isOpen || isEdit || mode !== 'contest' || (!organizationId && !teamId)) return
    let cancelled = false
    setParticipantLoading(true)
    setParticipantError('')
    void apiClient.post<{ items: ContestParticipantCandidate[] }>('/api/contest-participant-candidates', {
      organizationId: organizationId || undefined,
      teamId: teamId || undefined,
      teamIds: teamId ? [teamId] : undefined,
    }).then(response => {
      if (cancelled) return
      const items = responseData(response, '参赛学生加载失败').items
      setParticipantCandidates(items)
      setSelectedParticipantIds(teamId ? items.map(item => item.userId) : [])
    }).catch(error => {
      if (!cancelled) {
        setParticipantCandidates([])
        setSelectedParticipantIds([])
        setParticipantError(publicErrorMessage(error, '参赛学生加载失败'))
      }
    }).finally(() => {
      if (!cancelled) setParticipantLoading(false)
    })
    return () => { cancelled = true }
  }, [isEdit, isOpen, mode, organizationId, teamId])

  useEffect(() => {
    if (!allowedRatingScopes.includes(ratingScope)) setRatingScope('NONE')
  }, [allowedRatingScopes, ratingScope])

  const formSnapshot = JSON.stringify({
    title, description, format, startTime, endTime, problemIdVisible, solutionVisible, includeAdminInRanking,
    ratingScope, ratingWeight, organizationRatingMinimum, globalRatingMinimum,
    selectedParticipantIds: [...selectedParticipantIds].sort(),
    problems: problemRows.map(row => ({
      clientKey: row.id, canonicalProblemId: row.resolved?.canonicalProblemId, alias: row.alias, points: row.points,
      statementOptionKey: row.statementOptionKey || null, solutionOptionKey: row.solutionOptionKey || null,
    })),
  })
  useEffect(() => {
    if (loading || participantLoading || loadError || !readyRef.current || !baselinePending) return
    setInitialSnapshot(formSnapshot)
    setBaselinePending(false)
  }, [baselinePending, formSnapshot, loading, participantLoading, loadError])
  const formDirty = !baselinePending && Boolean(initialSnapshot) && formSnapshot !== initialSnapshot
  const requestClose = () => {
    if (savingRef.current || loading) return
    if (formDirty || recoveryBlocked) setCloseRequested(true)
    else onClose()
  }
  const updateRow = (id: string, updates: Partial<ProblemRow>) => {
    if (!savingRef.current) setProblemRows(current => current.map(row => row.id === id ? { ...row, ...updates } : row))
  }
  const loadRowOptions = async (id: string, canonicalProblemId: string) => {
    const requestId = (optionRequestsRef.current.get(id) || 0) + 1
    optionRequestsRef.current.set(id, requestId)
    const current = () => mountedRef.current && optionRequestsRef.current.get(id) === requestId
    updateRow(id, { contentOptionsLoading: true, contentOptionsError: '' })
    try {
      const options = responseData(await apiClient.get<ContentOptions>(`/api/problems/${canonicalProblemId}/content-options`), '题面选项加载失败')
      if (!current()) return
      updateRow(id, {
        contentOptionsLoading: false, statementOptions: options.statement, solutionOptions: options.solution,
        statementOptionKey: options.statement[0]?.key,
        solutionOptionKey: options.solution.find(option => option.key !== 'none')?.key || 'none',
      })
    } catch (error) {
      if (current()) updateRow(id, { contentOptionsLoading: false, contentOptionsError: publicErrorMessage(error, '题面选项加载失败') })
    }
  }
  const replaceSelectedProblems: AddProblemReferences = async (references, operation) => {
    const currentByProblemId = new Map(problemRows.flatMap(row => row.resolved ? [[row.resolved.canonicalProblemId, row] as const] : []))
    const nextRows: ProblemRow[] = []
    const rowsNeedingOptions: Array<{ rowId: string; canonicalProblemId: string }> = []

    for (const reference of references) {
      if (!operation.isCurrent()) return { acceptedIds: [] }
      const problem = reference.problem
      const existing = currentByProblemId.get(problem.id)
      if (existing) {
        nextRows.push({
          ...existing,
          platform: problem.platform,
          problemId: problem.problemId,
          alias: reference.alias || '',
          resolved: { found: true, canonicalProblemId: problem.id, title: problem.title, created: false },
        })
        continue
      }
      const id = `selected-${++tempIdCounter}`
      nextRows.push({
        id,
        platform: problem.platform,
        problemId: problem.problemId,
        alias: reference.alias || '',
        points: 100,
        resolving: false,
        resolved: { found: true, canonicalProblemId: problem.id, title: problem.title, created: false },
        contentOptionsLoading: true,
        statementOptions: [],
        solutionOptions: [],
      })
      rowsNeedingOptions.push({ rowId: id, canonicalProblemId: problem.id })
    }

    if (!operation.isCurrent()) return { acceptedIds: [] }
    const nextIds = new Set(nextRows.map(row => row.id))
    for (const row of problemRows) if (!nextIds.has(row.id)) optionRequestsRef.current.delete(row.id)
    setProblemRows(nextRows)

    for (const item of rowsNeedingOptions) {
      if (!operation.isCurrent()) return { acceptedIds: [] }
      await loadRowOptions(item.rowId, item.canonicalProblemId)
    }
    return { acceptedIds: references.map(reference => reference.problem.id) }
  }

  const ratingConfigurationValid = ratingScope === 'NONE' || (
    Number.isFinite(Number(ratingWeight)) && Number(ratingWeight) >= 0.1 && Number(ratingWeight) <= 1
    && Number.isInteger(Number(organizationRatingMinimum)) && Number(organizationRatingMinimum) >= 2
    && Number.isInteger(Number(globalRatingMinimum)) && Number(globalRatingMinimum) >= 2
    && allowedRatingScopes.includes(ratingScope)
  )
  const editContestStarted = Boolean(isEdit && originalStartTime && new Date() >= originalStartTime)
  const stepIssues = (step: number): string[] => {
    if (step === 0) return [
      !title.trim() ? '请填写标题' : '',
      !startTime || !endTime || !Number.isFinite(new Date(startTime).getTime()) || !Number.isFinite(new Date(endTime).getTime()) ? '请填写有效的开始与结束时间' : '',
      startTime && endTime && new Date(endTime) <= new Date(startTime) ? '结束时间必须晚于开始时间' : '',
      !isEdit && startTime && new Date(startTime) <= new Date() ? '开始时间必须晚于当前时间' : '',
      editContestStarted && startTime !== originalStartTimeStr ? '比赛已经开始，不能修改开始时间' : '',
      isEdit && !editContestStarted && startTime !== originalStartTimeStr && new Date(startTime) <= new Date() ? '修改后的开始时间必须晚于当前时间' : '',
      isEdit && endTime && new Date(endTime) <= new Date() ? '结束时间必须晚于当前时间' : '',
      !isEdit && mode === 'contest' && Boolean(organizationId || teamId) && participantLoading ? '参赛学生仍在加载' : '',
      !isEdit && mode === 'contest' && Boolean(organizationId || teamId) && participantError ? participantError : '',
      !isEdit && mode === 'contest' && Boolean(organizationId || teamId) && selectedParticipantIds.length === 0 ? '请至少选择一名参赛学生' : '',
    ].filter(Boolean)
    if (step === 1) return mode === 'contest' && !ratingConfigurationValid ? ['请修正 Rating 范围、影响强度或最低人数'] : []
    if (step === 2) {
      const aliases = problemRows.map(row => row.alias.trim()).filter(Boolean)
      return [
        mode === 'contest' && problemRows.length === 0 ? '请至少添加一道题目' : '',
        problemEditorBlocked ? '仍有题目需要修正' : '',
        problemRows.some(row => !row.resolved?.found) ? '仍有题目未能解析' : '',
        problemRows.some(row => row.alias.trim().length > 50) ? '题目别名不能超过 50 个字符' : '',
        new Set(aliases).size !== aliases.length ? '比赛题目别名不能重复' : '',
        problemRows.some(row => row.contentOptionsLoading) ? '题面选项仍在加载' : '',
        problemRows.some(row => row.contentOptionsError) ? '题面选项加载失败，请在题目行重试' : '',
        problemRows.some(row => !row.statementOptionKey) ? '请为每道题目选择题面' : '',
        format !== 'icpc' && problemRows.some(row => !Number.isFinite(row.points) || row.points < 0) ? '题目分值无效' : '',
      ].filter(Boolean)
    }
    return []
  }
  const contestValidationIssues = [0, 1, 2, 3].flatMap(stepIssues)

  const handleSave = async (confirmed = false) => {
    if (savingRef.current || loading || loadError || recoveryBlocked || !readyRef.current) return
    if (contestValidationIssues.length) { toast.error(contestValidationIssues[0]); return }
    const changedContent = problemRows.some(row => row.existing && (
      row.statementOptionKey !== row.originalStatementOptionKey || row.solutionOptionKey !== row.originalSolutionOptionKey
    ))
    if (editContestStarted && changedContent && !confirmed) {
      setConfirmContent(true)
      return
    }

    savingRef.current = true
    setSaving(true)
    setRecoveryMessage('')
    setSaveReceipts([])
    const rows = problemRows.map(row => ({ ...row }))
    const receipts: string[] = []
    let targetId = contestId || null
    let writeAttempted = false
    let baselineConflict = false
    let complete = false
    const active = () => {
      if (!mountedRef.current) throw new Error('编辑目标已关闭，已停止后续保存步骤')
    }
    const read = async <T,>(action: () => Promise<StepResponse<T>>, message: string): Promise<T> => {
      active()
      const response = await action()
      active()
      return responseData(response, message)
    }
    const write = async <T,>(label: string, action: () => Promise<StepResponse<T>>, requireId = false): Promise<StepResponse<T>> => {
      active()
      writeAttempted = true
      const response = await action()
      active()
      if (!response.success) throw new Error(`${label}失败：${response.message || '服务器拒绝请求'}`)
      if (requireId) {
        const id = (response.data as IdResponse | undefined)?.id
        if ((typeof id !== 'string' && typeof id !== 'number') || !String(id).trim()) {
          throw new Error(`${label}缺少服务端 ID，结果待确认`)
        }
      }
      receipts.push(label)
      setSaveReceipts([...receipts])
      return response
    }

    try {
      if (contestId) {
        const baseline = baselineProblemsRef.current
        if (!baseline) throw new Error('缺少编辑基线，请重新加载')
        const freshInfo = await read(() => apiClient.get<ContestFormInfo>(`/api/contests/${contestId}`), '无法核对比赛信息')
        const freshProblems = await read(() => apiClient.get<ExistingContestProblem[]>(`/api/contests/${contestId}/problems`), '无法核对比赛题目')
        if (infoSnapshot(freshInfo) !== baselineInfoRef.current || contestProblemSnapshot(freshProblems) !== contestProblemSnapshot(baseline)) {
          baselineConflict = true
          throw new Error('比赛内容已被他人修改，请刷新后重新编辑')
        }
        await write('更新比赛信息', () => apiClient.put(`/api/contests/${contestId}`, {
          title, description, format, problemIdVisible, solutionVisible, includeAdminInRanking,
          ...(startTime !== originalStartTimeStr ? { startTime: new Date(startTime).toISOString() } : {}),
          endTime: new Date(endTime).toISOString(),
        }))
      } else {
        const createUrl = organizationId ? `/api/organizations/${organizationId}/members/activities/contests`
          : teamId ? `/api/teams/${teamId}/contests` : '/api/platform-contests'
        const created = await write('创建比赛', () => apiClient.post<IdResponse>(createUrl, {
          title, description, format, type: mode, startTime: new Date(startTime).toISOString(), endTime: new Date(endTime).toISOString(),
          problemIdVisible, solutionVisible, includeAdminInRanking,
          participants: participantCandidates
            .filter(candidate => selectedParticipantIds.includes(candidate.userId))
            .map(candidate => ({ userId: candidate.userId, requestedAction: candidate.action })),
          sourceTeamIds: teamId ? [teamId] : [],
        }), true)
        targetId = String(responseData(created, '创建结果缺少比赛 ID').id)
      }
      const target = targetId!
      if (mode === 'contest' && (!isEdit || !ratingLocked)) {
        let revision = ratingRevision
        if (!isEdit) {
          const config = await read(() => apiClient.get<ContestRatingConfig>(`/api/contests/${target}/rating-config`), '无法读取新比赛的 Rating 配置')
          revision = config.revision ?? 0
        }
        await write('保存 Rating 配置', () => apiClient.put(`/api/contests/${target}/rating-config`, {
          scope: ratingScope, weight: Number(ratingWeight), organizationMinParticipants: Number(organizationRatingMinimum),
          globalMinParticipants: Number(globalRatingMinimum), expectedRevision: revision,
        }))
      }

      // Delete only explicit removals from the loaded baseline, never a newly fetched
      // row that another editor added after this modal was opened.
      for (const id of contestProblemDeletions(baselineProblemsRef.current || [], rows)) {
        await write(`移除题目条目 ${id}`, () => apiClient.delete(`/api/contests/${target}/problems/${id}`))
      }
      const createdIds = new Map<string, string>()
      for (const row of rows) {
        const points = format === 'icpc' ? null : row.points
        if (row.contestProblemId) {
          await write(`更新题目 ${row.problemId}`, () => apiClient.put(`/api/contests/${target}/problems/${row.contestProblemId}`, { alias: row.alias, points }))
          if (row.statementOptionKey !== row.originalStatementOptionKey || row.solutionOptionKey !== row.originalSolutionOptionKey) {
            await write(`保存题目 ${row.problemId} 的内容版本`, () => apiClient.put(`/api/contests/${target}/problems/${row.contestProblemId}/content-selection`, {
              statementOptionKey: row.statementOptionKey, solutionOptionKey: row.solutionOptionKey || 'none',
            }))
          }
        } else {
          const result = await write(`新增题目 ${row.problemId}`, () => apiClient.post<IdResponse>(`/api/contests/${target}/problems`, {
            problemId: row.resolved!.canonicalProblemId, alias: row.alias, points,
            statementOptionKey: row.statementOptionKey, solutionOptionKey: row.solutionOptionKey || 'none',
          }), true)
          const id = String(responseData(result, '新增题目缺少条目 ID').id)
          createdIds.set(row.id, id)
          // Keep the confirmed receipt on the original row even if a later step fails.
          setProblemRows(current => current.map(item => item.id === row.id ? { ...item, contestProblemId: id, existing: true } : item))
        }
      }
      const orders = contestProblemOrders(rows, createdIds)
      const beforeOrder = await read(() => apiClient.get<ExistingContestProblem[]>(`/api/contests/${target}/problems`), '无法确认排序前的题目集合')
      assertContestProblemMembership(beforeOrder, orders)
      if (orders.length) await write('保存完整题目顺序', () => apiClient.put(`/api/contests/${target}/problems/reorder`, { orders }))
      const saved = await read(() => apiClient.get<ExistingContestProblem[]>(`/api/contests/${target}/problems`), '无法回读确认保存结果')
      assertContestProblemMembership(saved, orders)
      if (JSON.stringify(saved.map(row => String(row.id))) !== JSON.stringify(orders.map(order => order.id))) {
        throw new Error('题目顺序保存状态未确认，请刷新核对')
      }
      complete = true
    } catch (error) {
      if (mountedRef.current) {
        const message = publicErrorMessage(error, '保存失败')
        setRecoveryContestId(targetId)
        setRecoveryBlocked(writeAttempted || baselineConflict)
        setRecoveryMessage(`${message}。${writeAttempted ? '部分修改可能已生效，请刷新核对后再继续操作。' : '当前输入已保留。'}`)
        toast.error(message)
      }
    } finally {
      savingRef.current = false
      if (mountedRef.current) setSaving(false)
    }
    // Parent callbacks are not part of the persistence attempt and cannot convert a
    // successfully verified save into a spurious recovery state.
    if (complete && mountedRef.current) {
      toast.success(`${entityName}${isEdit ? '更新' : '创建'}成功`)
      onClose()
      onSaved?.()
    }
  }

  const exportDraft = () => {
    const data = { version: 1, contestId: recoveryContestId || contestId || null, organizationId, teamId, schoolId, mode,
      form: JSON.parse(formSnapshot), rows: problemRows, confirmedSteps: saveReceipts, message: recoveryMessage }
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `contest-draft-${recoveryContestId || contestId || 'new'}.json`
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const recoveryHref = recoveryContestId ? (organizationId ? `/org/${organizationId}/contests/${recoveryContestId}`
    : teamId ? `/personal/teams/${teamId}/contests/${recoveryContestId}`
      : `${user?.accountRole === 'super_admin' ? '/admin' : '/platform-admin'}/contests/${recoveryContestId}`) : null
  const visibleParticipantCandidates = participantCandidates.filter(candidate => {
    const query = participantQuery.trim().toLowerCase()
    return !query || candidate.displayName.toLowerCase().includes(query) || candidate.username.toLowerCase().includes(query)
  })
  const selectedParticipants = participantCandidates.filter(candidate => selectedParticipantIds.includes(candidate.userId))
  const toggleParticipant = (userId: string) => setSelectedParticipantIds(current =>
    current.includes(userId) ? current.filter(id => id !== userId) : [...current, userId],
  )

  return <>
    <FormDialog isOpen={isOpen} onClose={onClose} title={`${isEdit ? '编辑' : '创建'}${entityName}`} size="xl"
      dirty={formDirty || recoveryBlocked} loading={saving || loading}
      footer={<div className={unifiedStyles.dialogActions}>
        <Button variant="secondary" onClick={requestClose} disabled={saving || loading}>取消</Button>
        <Button onClick={() => void handleSave()} disabled={saving || loading || Boolean(loadError) || recoveryBlocked}>
          {saving ? '保存中...' : isEdit ? '保存修改' : `创建${entityName}`}
        </Button>
      </div>}>
      <div className={unifiedStyles.dialogContent}>
        {loading ? <div className={unifiedStyles.loading}><span className={['resource-skeleton-line', collisionStyles.loadingLine].filter(Boolean).join(' ')} aria-label="内容正在准备" /></div>
          : loadError ? <section className={unifiedStyles.reviewCard} role="alert"><p>{loadError}</p><Button onClick={() => setLoadAttempt(value => value + 1)}>重新加载</Button></section>
          : <div className={unifiedStyles.formSections}>
            {recoveryMessage && <section className={unifiedStyles.reviewCard} role="alert">
              <h3>保存未完整完成</h3><p>{recoveryMessage}</p>
              {saveReceipts.length > 0 && <details><summary>已完成 {saveReceipts.length} 项保存（整套配置尚未全部确认）</summary><ul>{saveReceipts.map((receipt, index) => <li key={index}>{receipt}</li>)}</ul></details>}
              <Button onClick={exportDraft}>导出当前内容</Button>
              {recoveryHref && <Button variant="secondary" onClick={() => window.open(recoveryHref, '_blank', 'noopener,noreferrer')}>新窗口核对比赛</Button>}
              {recoveryBlocked && <p>请先核对当前比赛状态后重新打开编辑。</p>}
            </section>}

            <section className={unifiedStyles.formSection}>
              <div className={unifiedStyles.formSectionHeading}>
                <div><h3>基本信息</h3></div>
              </div>
              <div className={unifiedStyles.formGrid}>
                <label className={unifiedStyles.fullField}><span className={unifiedStyles.fieldLabel}>标题 *</span><Input value={title} disabled={saving} onChange={event => setTitle(event.target.value)} placeholder={`${entityName}名称`} /></label>
                <label className={unifiedStyles.fullField}><span className={unifiedStyles.fieldLabel}>公告</span><Textarea value={description} disabled={saving} onChange={event => setDescription(event.target.value)} placeholder={`${entityName}公告（可选）`} rows={2} className={unifiedStyles.descriptionInput} /></label>
                {mode !== 'contest' && <label><span className={unifiedStyles.fieldLabel}>赛制</span><Select aria-label="赛制" value={format} disabled={saving} onChange={event => setFormat(event.target.value as typeof format)}><option value="ioi">IOI（即时反馈 + 部分分）</option><option value="icpc">ICPC（即时反馈 + AC / 罚时）</option><option value="oi">OI（赛中不反馈，赛后统一公布）</option></Select></label>}
                <label><span className={unifiedStyles.fieldLabel}>开始时间 *</span><Input type="datetime-local" value={startTime} disabled={saving} onChange={event => handleContestStartTimeChange(event.target.value)} /></label>
                <label>
                  <span className={unifiedStyles.fieldLabel}>时长 *</span>
                  <div className={unifiedStyles.inlineInputs}>
                    <Input aria-label="比赛时长" value={durationText} disabled={saving} placeholder="如 2:00 或 168:00" onChange={event => handleContestDurationChange(event.target.value)} onBlur={handleContestDurationBlur} />
                    {Date.parse(endTime) > Date.parse(startTime) && <span style={{ color: 'var(--text-secondary)', fontSize: 'var(--text-sm)', whiteSpace: 'nowrap', alignSelf: 'center' }}>（结束时间：{formatDateTimeMinute(endTime)}）</span>}
                  </div>
                </label>
              </div>
            </section>

            {!isEdit && mode === 'contest' && Boolean(organizationId || teamId) && <section className={unifiedStyles.formSection}>
              <div className={unifiedStyles.formSectionHeading}>
                <div><h3>参赛学生</h3><p>受邀学生接受后可参加比赛。</p></div>
                <span>{selectedParticipants.length} 人已选择 · 直接加入 {selectedParticipants.filter(item => item.action !== 'INVITE').length} 人 · 邀请 {selectedParticipants.filter(item => item.action === 'INVITE').length} 人</span>
              </div>
              <Input aria-label="搜索参赛学生" value={participantQuery} disabled={saving || participantLoading} onChange={event => setParticipantQuery(event.target.value)} placeholder="搜索姓名或用户名" />
              {participantLoading ? <p>正在加载参赛学生…</p> : participantError ? <p role="alert">{participantError}</p> : <div className={unifiedStyles.participantGrid}>
                {visibleParticipantCandidates.map(candidate => <label key={candidate.userId} className={unifiedStyles.participantOption}>
                  <Input type="checkbox" checked={selectedParticipantIds.includes(candidate.userId)} disabled={saving} onChange={() => toggleParticipant(candidate.userId)} className={unifiedStyles.participantCheckbox} />
                  <UserAvatar className={unifiedStyles.participantAvatar} avatar={candidate.avatar} username={candidate.username} name={candidate.displayName} size="sm" decorative />
                  <span className={unifiedStyles.participantText}><strong>{candidate.displayName}</strong><small>{candidate.username} · {candidate.action === 'INVITE' ? '需接受邀请' : '可直接加入'}</small></span>
                </label>)}
                {visibleParticipantCandidates.length === 0 && <p>没有符合条件的学生。</p>}
              </div>}
            </section>}

            {mode === 'contest' && <section className={unifiedStyles.formSection}>
              <div className={unifiedStyles.formSectionHeading}>
                <div><h3>赛制与 Rating</h3></div>
              </div>
              <div className={unifiedStyles.formGrid}>
                <label><span className={unifiedStyles.fieldLabel}>赛制</span>
                  <Select aria-label="比赛赛制" value={format} disabled={saving || ratingLocked} onChange={event => setFormat(event.target.value as typeof format)}>
                    <option value="ioi">IOI（即时反馈 + 部分分）</option><option value="icpc">ICPC（即时反馈 + AC / 罚时）</option><option value="oi">OI（赛中不反馈，赛后统一公布）</option>
                  </Select>
                </label>
                <label><span className={unifiedStyles.fieldLabel}>Rating 范围</span>
                  <Select aria-label="Rating 范围" value={ratingScope} disabled={saving || ratingLocked} onChange={event => setRatingScope(event.target.value as typeof ratingScope)}>
                    {allowedRatingScopes.includes('NONE') && <option value="NONE">不计 Rating</option>}
                    {allowedRatingScopes.includes('ORGANIZATION') && <option value="ORGANIZATION">本校 Rating</option>}
                    {allowedRatingScopes.includes('GLOBAL') && <option value="GLOBAL">全局 Rating</option>}
                    {allowedRatingScopes.includes('BOTH') && <option value="BOTH">全局 + 本校</option>}
                  </Select>
                  <small>{ratingLocked ? '比赛已经开始，Rating 规则已冻结。' : `${organizationId ? '学校比赛只影响本校 Rating。' : teamId ? '个人团队赛暂不计个人 Rating。' : ''} Rating 类型自动跟随赛制：${format === 'icpc' ? 'ACM' : format.toUpperCase()}`}</small>
                </label>
                {ratingScope !== 'NONE' && <>
                  <label><span className={unifiedStyles.fieldLabel}>Rating 权重</span><Input aria-label="Rating 权重" type="number" min="0.1" max="1" step="0.1" value={ratingWeight} disabled={saving || ratingLocked} onChange={event => setRatingWeight(event.target.value)} /><small>标准比赛影响强度的 {Math.round((Number(ratingWeight) || 0) * 100)}%</small></label>
                  <label><span className={unifiedStyles.fieldLabel}>最低人数</span><div className={unifiedStyles.inlineInputs}><Input aria-label="本校 Rating 最低人数" type="number" min="2" value={organizationRatingMinimum} disabled={saving || ratingLocked} onChange={event => setOrganizationRatingMinimum(event.target.value)} /><Input aria-label="全局 Rating 最低人数" type="number" min="2" value={globalRatingMinimum} disabled={saving || ratingLocked} onChange={event => setGlobalRatingMinimum(event.target.value)} /></div></label>
                </>}
              </div>
            </section>}

            <section className={unifiedStyles.formSection}>
              <div className={unifiedStyles.formSectionHeading}>
                <div><h3>{mode === 'contest' ? '比赛题目' : '题目列表'}</h3></div>
              </div>
              <ProblemListEditor
                disabled={saving || recoveryBlocked}
                references={problemRows.flatMap(row => row.resolved ? [{
                  problem: {
                    id: row.resolved.canonicalProblemId,
                    platform: row.platform,
                    problemId: row.problemId,
                    title: row.resolved.title,
                  },
                  alias: row.alias || undefined,
                }] : [])}
                onReplace={replaceSelectedProblems}
                aliasLabel="别名"
                dataRequirement="stable"
                onBlockingChange={setProblemEditorBlocked}
                renderRowMeta={(reference) => {
                  const row = problemRows.find(item => item.resolved?.canonicalProblemId === reference.problem.id)
                  if (!row) return null
                  return <div className={unifiedStyles.problemExtras}>
                    {row.contentOptionsLoading && <span className={unifiedStyles.problemMeta}>准备题面…</span>}
                    {row.contentOptionsError && <span className={unifiedStyles.problemError}>{row.contentOptionsError} <Button size="sm" variant="ghost" disabled={saving} onClick={() => void loadRowOptions(row.id, reference.problem.id)}>重试</Button></span>}
                    {format !== 'icpc' && <label className={unifiedStyles.problemCompactField}><span>分值</span><Input aria-label={`${row.problemId} 分值`} type="number" min={0} value={row.points} disabled={saving} onChange={event => updateRow(row.id, { points: Number(event.target.value) })} /></label>}
                  </div>
                }}
              />
            </section>

            <section className={unifiedStyles.formSection}>
              <div className={unifiedStyles.formSectionHeading}>
                <div><h3>可见性</h3></div>
              </div>
              <div className={unifiedStyles.formGrid}>
                <label><span className={unifiedStyles.fieldLabel}>题目来源显示</span><Select aria-label="题目来源显示" value={problemIdVisible ? 'always' : 'after'} disabled={saving} onChange={event => setProblemIdVisible(event.target.value === 'always')}><option value="after">赛后显示</option><option value="always">始终显示</option></Select></label>
                <label><span className={unifiedStyles.fieldLabel}>题解显示</span><Select aria-label="题解显示" value={solutionVisible ? 'always' : 'after'} disabled={saving} onChange={event => setSolutionVisible(event.target.value === 'always')}><option value="after">赛后显示</option><option value="always">始终显示</option></Select></label>
                <div><span className={unifiedStyles.fieldLabel}>管理员排名</span><label className={unifiedStyles.checkboxLabel}><Input type="checkbox" checked={includeAdminInRanking} disabled={saving} onChange={event => setIncludeAdminInRanking(event.target.checked)} className={unifiedStyles.checkbox} /><span className={unifiedStyles.checkboxText}>包含管理员</span></label></div>
              </div>
            </section>
          </div>}
      </div>
    </FormDialog>
    <ConfirmDialog isOpen={confirmContent} onClose={() => setConfirmContent(false)}
      onConfirm={() => { setConfirmContent(false); void handleSave(true) }}
      title="更换进行中的比赛内容？" message="所有参与者将看到新内容，之前使用的内容仍会保留。"
      confirmText="确认更换" danger />
    <ConfirmDialog isOpen={closeRequested} onClose={() => setCloseRequested(false)} onConfirm={() => { setCloseRequested(false); onClose() }}
      title="放弃本地未保存的配置？" message={recoveryBlocked ? '已生效的修改会保留，未保存的更改将丢失，建议先导出备份。' : '关闭后，本次尚未保存的配置修改将丢失。'} confirmText="放弃本地修改" danger />
  </>
}
