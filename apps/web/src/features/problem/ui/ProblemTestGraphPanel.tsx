'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { problemManagementHref } from '../model/problemManagementRouting'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Copy, Download, GripVertical, Plus, RefreshCw, Save, Trash2, Upload } from 'lucide-react'
import type {
  ProblemTestGraphPairInput,
  ProblemTestGraphSubtask,
  ProblemTestGraphWorkspace,
} from '@oi-manager/contracts'
import { testdataFileRole } from '@oi-manager/contracts'
import { Button } from '@/components/ui/Button'
import { ConfirmDialog, FormDialog } from '@/components/ui/Dialogs'
import { Input, SearchField, Select } from '@/components/ui/FormControls'
import { filenameFromContentDisposition, saveBlobDownload } from '@/lib/download'
import { useToast } from '@/components/ui/Toast'
import { ApiError } from '@/lib/apiClient'
import { createClientUUID } from '@/lib/uuid'
import styles from './ProblemTestGraphPanel.unified.module.css'
import { useUnsavedChanges } from '@/components/navigation/UnsavedChangesProvider'
import {
  getProblemTestGraph,
  getProblemTestSetSlots,
  registerProblemTestGraphTestcases,
  saveProblemTestGraph,
  setProblemTestGraphTestcaseProtection,
} from '../api/problemTestGraphApi'
import { deleteProblemTestdata, downloadProblemTestdata, downloadProblemTestdataBatch, importProblemTestdata } from '../api/problemFilesApi'
import { getProblemTestSetWriter, getProblemTestSetWriterByRequest } from '../api/problemJudgeSettingsApi'

const MAX_SUBTASKS = 15
const MAX_CASES_PER_SUBTASK = 10

type TestcaseRef = {
  testcaseId: string
  input: string
  output: string
  source: string
  score?: number | null
  time?: string | null
  memory?: string | null
}

type TestGroup = {
  id?: string
  key: string
  name: string
  kind: 'official' | 'hack_gate'
  score: number
  type: 'min' | 'max' | 'sum'
  cases: TestcaseRef[]
}

type Subtask = ProblemTestGraphSubtask
type TestdataFile = { id: string; filename: string; size: number; sha256?: string | null; uploadedAt?: string }
type TestcasePoolItem = {
  id: string
  inputFileId: string
  outputFileId: string
  input: string
  output: string
  source: string
  enabled: boolean
  isProtected: boolean
  protectionReason?: string | null
  protectedUntil?: string | null
  assignments: Array<{ subtaskId: number; groupId: string; groupKey: string; groupName: string; groupKind: string }>
}
type DetectedPair = { inputFileId: string; outputFileId: string; input: string; output: string; testcaseId: string | null }

type TestGraph = ProblemTestGraphWorkspace

type ValidationIssue = { path: string; message: string; subtaskId?: number; groupKey?: string }
function cloneSubtasks(subtasks: Subtask[]): Subtask[] {
  return JSON.parse(JSON.stringify(subtasks))
}

function graphFingerprint(fencingToken: number, subtasks: Subtask[]) {
  return JSON.stringify({ fencingToken, subtasks })
}

function validateGraph(subtasks: Subtask[]): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const ids = new Set<number>()
  const add = (path: string, message: string, subtaskId?: number, groupKey?: string) => issues.push({ path, message, subtaskId, groupKey })
  if (!subtasks.length) add('subtasks', '至少需要一个子任务')
  if (subtasks.length > MAX_SUBTASKS) add('subtasks', `每道 OI 题最多允许 ${MAX_SUBTASKS} 个子任务`)
  let total = 0
  for (const subtask of subtasks) {
    if (!Number.isInteger(subtask.id) || subtask.id <= 0 || ids.has(subtask.id)) add('subtask.id', `子任务编号 ${subtask.id || '—'} 无效或重复`, subtask.id)
    ids.add(subtask.id)
    if (!Number.isInteger(subtask.score) || subtask.score < 0) add('subtask.score', `子任务 ${subtask.id} 分值无效`, subtask.id)
    total += subtask.score || 0
    const official = subtask.groups.filter(group => group.kind === 'official')
    const gates = subtask.groups.filter(group => group.kind === 'hack_gate')
    if (!official.length) add('subtask.groups', `子任务 ${subtask.id} 至少需要一个正式分组`, subtask.id)
    if (gates.length !== 1) add('subtask.groups', `子任务 ${subtask.id} 必须恰好有一个质量保护组`, subtask.id)
    if (official.reduce((sum, group) => sum + Number(group.score || 0), 0) !== Number(subtask.score)) add('subtask.groups', `子任务 ${subtask.id} 的正式分组分值之和必须等于 ${subtask.score}`, subtask.id)
    const keys = new Set<string>()
    const uniqueCases = new Set<string>()
    for (const group of subtask.groups) {
      if (!group.key || keys.has(group.key)) add('group.key', `子任务 ${subtask.id} 存在空或重复的分组标识`, subtask.id, group.key)
      keys.add(group.key)
      if (!group.name.trim()) add('group.name', '分组名称不能为空', subtask.id, group.key)
      if (group.kind === 'official' && !group.cases.length) add('group.cases', `${group.name || group.key} 至少需要一个测试点`, subtask.id, group.key)
      const caseIds = group.cases.map(item => item.testcaseId)
      caseIds.forEach(id => uniqueCases.add(id))
      if (new Set(caseIds).size !== caseIds.length) add('group.cases', `${group.name || group.key} 存在重复测试点`, subtask.id, group.key)
    }
    const formalCaseCount = new Set(subtask.groups.flatMap(group => group.cases.filter(item => item.source !== 'sample').map(item => item.testcaseId))).size
    if (formalCaseCount > MAX_CASES_PER_SUBTASK) add('subtask.groups', '子任务 ' + subtask.id + ' 包含 ' + formalCaseCount + ' 个唯一正式测试点，最多允许 ' + MAX_CASES_PER_SUBTASK + ' 个', subtask.id)
  }
  if (total !== 100) add('subtasks.score', `子任务总分为 ${total}，必须为 100`)
  for (const subtask of subtasks) for (const dependency of subtask.if || []) {
    if (dependency === subtask.id) add('subtask.if', `子任务 ${subtask.id} 不能依赖自身`, subtask.id)
    else if (!ids.has(dependency)) add('subtask.if', `子任务 ${subtask.id} 依赖不存在的子任务 ${dependency}`, subtask.id)
  }
  const byId = new Map(subtasks.map(subtask => [subtask.id, subtask]))
  const visiting = new Set<number>()
  const visited = new Set<number>()
  const visit = (id: number): boolean => {
    if (visiting.has(id)) return false
    if (visited.has(id)) return true
    visiting.add(id)
    for (const dependency of byId.get(id)?.if || []) if (!visit(dependency)) return false
    visiting.delete(id)
    visited.add(id)
    return true
  }
  for (const id of ids) if (!visit(id)) { add('subtasks.if', '子任务依赖不能形成循环'); break }
  return issues
}

function moveItem<T>(items: T[], from: number, to: number): T[] {
  if (from === to || to < 0 || to >= items.length) return items
  const next = [...items]
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item)
  return next
}

export function ProblemTestGraphPanel({ problemId, onDirtyChange }: { problemId: string; onDirtyChange?: (dirty: boolean) => void }) {
  const toast = useToast()
  const pathname = usePathname()
  const configurationHref = problemManagementHref(pathname.split('/problems/')[0], problemId, { section: 'judge', focus: 'configuration' })
  const uploadRef = useRef<HTMLInputElement>(null)
  const baseFingerprint = useRef('')
  const baseFence = useRef(0)
  const draftRef = useRef<Subtask[]>([])
  const pendingDraft = useRef<Subtask[] | null>(null)
  const saveRequestId = useRef('')
  const [operation, setOperation] = useState<{ status: string; operationId?: string; message: string } | null>(null)
  const [conflict, setConflict] = useState(false)
  const [confirmReload, setConfirmReload] = useState(false)
  const [viewSlot, setViewSlot] = useState<'STABLE' | 'EVOLVING'>('STABLE')
  const [availableSlots, setAvailableSlots] = useState<Array<'STABLE' | 'EVOLVING'>>([])
  const [pendingView, setPendingView] = useState<'STABLE' | 'EVOLVING' | null>(null)
  const loadSequence = useRef(0)
  const targetSlot = useRef(viewSlot)
  targetSlot.current = viewSlot
  const [selectedPairs, setSelectedPairs] = useState<Set<string>>(new Set())
  const [graph, setGraph] = useState<TestGraph | null>(null)
  const [subtasks, setSubtasks] = useState<Subtask[]>([])
  draftRef.current = subtasks
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const saveLock = useRef(false)
  const poolLock = useRef(false)
  const [poolBusy, setPoolBusy] = useState(false)
  const [poolMessage, setPoolMessage] = useState('')
  const [pendingPool, setPendingPool] = useState<
    | { kind: 'protection'; id: string; isProtected: boolean }
    | { kind: 'delete'; id: string }
    | { kind: 'pairs'; pairs: ProblemTestGraphPairInput[] }
    | null
  >(null)
  const [uploading, setUploading] = useState(false)
  const [uploadMode, setUploadMode] = useState<'official' | 'sample'>('official')
  const uploadLock = useRef(false)
  const [uploadAttempt, setUploadAttempt] = useState<{ files: File[]; mode: 'official' | 'sample'; status: 'rejected' | 'unknown'; message: string } | null>(null)
  const [selectedSubtaskId, setSelectedSubtaskId] = useState<number | null>(null)
  const [selectedGroupKey, setSelectedGroupKey] = useState<string | null>(null)
  const [selectedTestcaseIds, setSelectedTestcaseIds] = useState<Set<string>>(new Set())
  const [query, setQuery] = useState('')
  const [manualInputId, setManualInputId] = useState('')
  const [manualOutputId, setManualOutputId] = useState('')
  const [deleteFile, setDeleteFile] = useState<TestdataFile | null>(null)
  const [draggedSubtask, setDraggedSubtask] = useState<number | null>(null)
  const [draggedGroup, setDraggedGroup] = useState<number | null>(null)
  const [overrideReason, setOverrideReason] = useState('')
  const [protectingTestcase, setProtectingTestcase] = useState<TestcasePoolItem | null>(null)
  const [protectionReason, setProtectionReason] = useState('')
  const [batchDownloading, setBatchDownloading] = useState(false)

  const load = useCallback(async () => {
    const sequence = ++loadSequence.current
    setLoading(true)
    try {
      const [result, slots] = await Promise.all([getProblemTestGraph(problemId, viewSlot), getProblemTestSetSlots(problemId)])
      if (sequence !== loadSequence.current) return
      setAvailableSlots(slots.slots.map(item => item.slot))
      setGraph(result)
      const next = cloneSubtasks(result.subtasks || [])
      setSubtasks(next)
      baseFence.current = result.fencingToken
      baseFingerprint.current = graphFingerprint(result.fencingToken, next)
      setConflict(false)
      setSelectedSubtaskId(current => next.some(item => item.id === current) ? current : next[0]?.id ?? null)
      setSelectedGroupKey(null)
      setSelectedTestcaseIds(new Set())
    } catch {
      if (sequence === loadSequence.current) { setConflict(true); toast.error('测试数据加载失败，尚未应用的修改仍保留') }
    } finally {
      if (sequence === loadSequence.current) setLoading(false)
    }
  }, [problemId, viewSlot, toast])

  const refreshPool = useCallback(async (): Promise<TestGraph | null> => {
    try {
      const slot = targetSlot.current
      const sequence = loadSequence.current
      const next = await getProblemTestGraph(problemId, slot)
      if (slot !== targetSlot.current || sequence !== loadSequence.current) return null
      setGraph(next)
      if (next.fencingToken !== baseFence.current) setConflict(true)
      return next
    } catch { toast.error('测试数据刷新失败'); return null }
  }, [problemId, toast])

  useEffect(() => { void load(); return () => { loadSequence.current += 1 } }, [load])
  const dirty = poolBusy || Boolean(pendingPool) || saving || uploading || operation?.status === 'queued' || operation?.status === 'unknown' || Boolean(uploadAttempt) || (Boolean(graph?.migrated) && graphFingerprint(baseFence.current, subtasks) !== baseFingerprint.current)
  useUnsavedChanges(`problem-test-graph:${problemId}`, dirty, `${graphFingerprint(baseFence.current, subtasks)}:${uploading}:${JSON.stringify(uploadAttempt && [uploadAttempt.status, uploadAttempt.files.map(file => [file.name, file.size, file.lastModified])])}`)
  useEffect(() => { onDirtyChange?.(dirty) }, [dirty, onDirtyChange])

  const selectedSubtask = subtasks.find(item => item.id === selectedSubtaskId) || null
  const selectedGroup = selectedSubtask?.groups.find(group => group.key === selectedGroupKey) || selectedSubtask?.groups.find(group => group.kind === 'official') || null
  useEffect(() => {
    if (!selectedSubtask) return
    if (!selectedSubtask.groups.some(group => group.key === selectedGroupKey)) setSelectedGroupKey(selectedSubtask.groups.find(group => group.kind === 'official')?.key || selectedSubtask.groups[0]?.key || null)
  }, [selectedGroupKey, selectedSubtask])

  const issues = useMemo(() => validateGraph(subtasks), [subtasks])
  const totalScore = subtasks.reduce((sum, item) => sum + Number(item.score || 0), 0)
  const visibleTestcases = useMemo(() => (graph?.testcases || []).filter(item => `${item.input} ${item.output} ${item.contributor?.username || ''}`.toLowerCase().includes(query.trim().toLowerCase())), [graph?.testcases, query])
  const unregisteredPairs = graph?.pairs.filter(pair => !pair.testcaseId) || []

  const updateSubtask = (id: number, updater: (subtask: Subtask) => Subtask) => setSubtasks(current => current.map(item => item.id === id ? updater(item) : item))
  const replaceGraphData = (next: TestGraph) => {
    setGraph(next)
    const draft = cloneSubtasks(next.subtasks || [])
    setSubtasks(draft)
    baseFence.current = next.fencingToken
    baseFingerprint.current = graphFingerprint(next.fencingToken, draft)
    setConflict(false)
    setSelectedSubtaskId(draft[0]?.id ?? null)
    setSelectedGroupKey(null)
  }

  const save = async () => {
    if (!graph || saveLock.current || poolLock.current || pendingPool || uploadAttempt || issues.length || conflict || operation?.status === 'queued' || operation?.status === 'unknown') return
    const submitted = cloneSubtasks(subtasks)
    const requestId = createClientUUID()
    saveRequestId.current = requestId
    pendingDraft.current = submitted
    saveLock.current = true; setSaving(true)
    try {
      const result = await saveProblemTestGraph(problemId, {
        requestId,
        slot: graph.slot,
        expectedFencingToken: baseFence.current,
        subtasks: submitted,
        overrideReason: overrideReason.trim() || undefined,
      })
      if (!result.ok) {
        if (result.error.kind !== 'http' || result.error.status >= 500) { setOperation({ status: 'unknown', message: '更新结果待确认，请查询原操作，不要重复应用' }); return }
        if (result.error.code === 'TEST_GRAPH_STALE') setConflict(true)
        setOperation({ status: 'rejected', message: result.error.code === 'TEST_GRAPH_STALE' ? '测试数据已被其他管理员修改，当前草稿仍保留，请核对后重新加载' : result.error.userMessage || '更新未生效，当前修改仍保留' })
        return
      }
      const outcome = result.data.mutation
      if (!outcome) { setOperation({ status: 'unknown', message: '更新结果待确认，修改已保留，请核对更新记录' }); return }
      setOperation(outcome)
      if (outcome.status === 'applied') {
        if (result.data.fencingToken !== baseFence.current + 1) { setConflict(true); toast.error('本次更新已生效，但数据随后又有变化，当前输入保留，请核对后重新加载'); return }
        if (JSON.stringify(draftRef.current) === JSON.stringify(submitted)) replaceGraphData(result.data)
        else { setGraph(result.data); baseFence.current = result.data.fencingToken; baseFingerprint.current = graphFingerprint(result.data.fencingToken, submitted) }
        setOverrideReason('')
        toast.success(outcome.message)
      } else if (outcome.status === 'queued') { pendingDraft.current = submitted; toast.success(outcome.message) }
      else toast.error(outcome.message)
    } catch { setOperation({ status: 'unknown', message: '更新结果待确认，修改已保留，请核对更新记录，不要重复应用' }) }
    finally { saveLock.current = false; setSaving(false) }
  }

  const checkOperation = async () => {
    if (saveLock.current || (!operation?.operationId && !saveRequestId.current)) return
    saveLock.current = true; setSaving(true)
    try {
      const writer = operation?.operationId ? await getProblemTestSetWriter(problemId, operation.operationId) : await getProblemTestSetWriterByRequest(problemId, saveRequestId.current)
      if (!writer) { toast.error('尚未找到原更新记录，请稍后再核对'); return }
      if (writer.status === 'SUCCEEDED') {
        const latest = await getProblemTestGraph(problemId, targetSlot.current)
        const submitted = pendingDraft.current
        if (latest.fencingToken !== baseFence.current + 1) { setConflict(true); setOperation({ status: 'applied', operationId: writer.id, message: '本次更新已生效，但数据随后又有变化，请核对后重新加载' }); return }
        if (submitted && JSON.stringify(draftRef.current) === JSON.stringify(submitted)) replaceGraphData(latest)
        else { setGraph(latest); setConflict(true) }
        pendingDraft.current = null
        setOperation({ status: 'applied', operationId: writer.id, message: '评测数据更新已生效' })
      } else if (['FAILED', 'CANCELLED'].includes(writer.status)) setOperation({ status: 'rejected', operationId: writer.id, message: '更新未生效，修改已保留，请核对数据后重试' })
      else setOperation(current => current && { ...current, message: '评测数据仍在等待安全更新，尚未生效' })
    } catch { toast.error('暂时无法核对更新状态，修改和原任务已保留') }
    finally { saveLock.current = false; setSaving(false) }
  }

  const addSubtask = () => {
    if (subtasks.length >= MAX_SUBTASKS) return toast.error(`每道 OI 题最多允许 ${MAX_SUBTASKS} 个子任务`)
    const id = subtasks.length ? Math.max(...subtasks.map(item => item.id)) + 1 : 1
    const officialKey = `official-${id}-${Date.now()}`
    const next: Subtask = { id, score: 0, if: [], groups: [
      { key: officialKey, name: '官方测试组', kind: 'official', score: 0, type: 'min', cases: [] },
      { key: 'hack-gate', name: 'Hack 得分门槛', kind: 'hack_gate', score: 0, type: 'min', cases: [] },
    ] }
    setSubtasks(current => [...current, next])
    setSelectedSubtaskId(id)
    setSelectedGroupKey(officialKey)
  }

  const copySubtask = (source: Subtask) => {
    if (subtasks.length >= MAX_SUBTASKS) return toast.error(`每道 OI 题最多允许 ${MAX_SUBTASKS} 个子任务`)
    const id = subtasks.length ? Math.max(...subtasks.map(item => item.id)) + 1 : 1
    const next: Subtask = {
      dbId: undefined, id, score: source.score, if: [...source.if],
      groups: source.groups.map((group, index) => group.kind === 'hack_gate'
        ? { ...group, id: undefined, key: 'hack-gate', cases: [] }
        : { ...group, id: undefined, key: `official-${id}-${index + 1}-${Date.now()}`, name: `${group.name} 副本`, cases: group.cases.map(item => ({ ...item })) }),
    }
    setSubtasks(current => [...current, next])
    setSelectedSubtaskId(id)
    setSelectedGroupKey(next.groups.find(group => group.kind === 'official')?.key || null)
  }

  const deleteSubtask = (id: number) => {
    const next = subtasks.filter(item => item.id !== id).map(item => ({ ...item, if: item.if.filter(dependency => dependency !== id) }))
    setSubtasks(next)
    setSelectedSubtaskId(next[0]?.id ?? null)
  }

  const changeSubtaskId = (oldId: number, newId: number) => {
    setSubtasks(current => current.map(item => item.id === oldId ? { ...item, id: newId } : { ...item, if: item.if.map(dependency => dependency === oldId ? newId : dependency) }))
    setSelectedSubtaskId(newId)
  }

  const addGroup = () => {
    if (!selectedSubtask) return
    const key = `official-${selectedSubtask.id}-${Date.now()}`
    updateSubtask(selectedSubtask.id, item => ({ ...item, groups: [...item.groups.filter(group => group.kind === 'official'), { key, name: '新测试组', kind: 'official', score: 0, type: 'min', cases: [] }, ...item.groups.filter(group => group.kind === 'hack_gate')] }))
    setSelectedGroupKey(key)
  }

  const updateGroup = (key: string, updater: (group: TestGroup) => TestGroup) => {
    if (!selectedSubtask) return
    updateSubtask(selectedSubtask.id, item => ({ ...item, groups: item.groups.map(group => group.key === key ? updater(group) : group) }))
  }

  const deleteGroup = (key: string) => {
    if (!selectedSubtask) return
    updateSubtask(selectedSubtask.id, item => ({ ...item, groups: item.groups.filter(group => group.key !== key) }))
    setSelectedGroupKey(selectedSubtask.groups.find(group => group.kind === 'official' && group.key !== key)?.key || null)
  }

  const downloadSelectedTestcases = async () => {
    if (!selectedTestcaseIds.size || batchDownloading) return
    const items = (graph?.testcases || []).filter(item => selectedTestcaseIds.has(item.id))
    const fileIds = [...new Set(items.flatMap(item => [item.inputFileId, item.outputFileId]).filter(Boolean))]
    if (!fileIds.length) return
    setBatchDownloading(true)
    try {
      const result = await downloadProblemTestdataBatch(problemId, fileIds, 'selected')
      saveBlobDownload(result.blob, filenameFromContentDisposition(result.contentDisposition, `${problemId}-testdata-selected.zip`))
    } catch { toast.error('批量下载失败') }
    finally { setBatchDownloading(false) }
  }

  const assignSelected = () => {
    if (!selectedGroup || selectedGroup.kind !== 'official' || !selectedTestcaseIds.size || !selectedSubtask) return
    const additions = (graph?.testcases || []).filter(item => selectedTestcaseIds.has(item.id) && !selectedGroup.cases.some(current => current.testcaseId === item.id)).map(item => ({ testcaseId: item.id, input: item.input, output: item.output, source: item.source, contributor: item.contributor ?? null }))
    const currentUnique = new Set(selectedSubtask.groups.flatMap(group => group.cases.map(item => item.testcaseId)))
    const newUnique = additions.filter(item => !currentUnique.has(item.testcaseId))
    if (currentUnique.size + newUnique.length > MAX_CASES_PER_SUBTASK) return toast.error(`子任务 ${selectedSubtask.id} 最多允许 ${MAX_CASES_PER_SUBTASK} 个唯一测试点；达到上限后请先替换现有测试点`)
    updateGroup(selectedGroup.key, group => ({ ...group, cases: [...group.cases, ...additions] }))
    setSelectedTestcaseIds(new Set())
  }

  const mutatePool = async (
    pending: NonNullable<typeof pendingPool>,
    action: () => Promise<{ ok: boolean; error?: ApiError }>,
    success: string,
  ) => {
    if (poolLock.current || pendingPool || saveLock.current || uploadLock.current) return false
    poolLock.current = true; setPoolBusy(true); setPoolMessage('')
    try {
      const result = await action()
      if (!result.ok) throw result.error
      setPoolMessage(success)
      await refreshPool()
      return true
    } catch (error) {
      if (error instanceof ApiError && error.kind === 'http' && error.status >= 400 && error.status < 500) {
        setPoolMessage(error.userMessage || '操作未生效，当前输入仍保留')
      } else {
        setPendingPool(pending); setPoolMessage('操作结果待确认，请读取当前记录；不会重复执行，当前输入仍保留')
      }
      return false
    } finally { poolLock.current = false; setPoolBusy(false) }
  }

  const readPoolResult = async () => {
    const original = pendingPool
    if (!original || poolLock.current) return
    poolLock.current = true; setPoolBusy(true)
    try {
      const current = await getProblemTestGraph(problemId, targetSlot.current)
      setGraph(current)
      if (current.fencingToken !== baseFence.current) setConflict(true)
      const confirmed = original.kind === 'delete'
        ? !current.files.some(file => file.id === original.id)
        : original.kind === 'protection'
          ? current.testcases.some(item => item.id === original.id && item.isProtected === original.isProtected)
          : original.pairs.every(pair => current.pairs.some(item => item.inputFileId === pair.inputFileId && item.outputFileId === pair.outputFileId && Boolean(item.testcaseId)))
      if (!confirmed) { setPoolMessage('当前记录尚未达到本次目标，请稍后再读取；不会重复执行'); return }
      setPendingPool(null); setPoolMessage('当前记录已达到本次目标；本次读取没有重复写入，也不改变未应用的分组草稿')
      if (original.kind === 'delete') setDeleteFile(null)
      if (original.kind === 'protection') setProtectingTestcase(null)
    } catch { setPoolMessage('当前记录读取失败，结果继续待确认；输入和分组草稿仍保留') }
    finally { poolLock.current = false; setPoolBusy(false) }
  }

  const toggleProtection = async (item: TestcasePoolItem) => {
    if (poolLock.current || pendingPool || saveLock.current) return
    if (!item.isProtected) { setProtectingTestcase(item); setProtectionReason(''); return }
    await mutatePool({ kind: 'protection', id: item.id, isProtected: false }, () => setProblemTestGraphTestcaseProtection(problemId, item.id, { isProtected: false, reason: '' }), '保护状态已更新')
  }
  const protectTestcase = async () => {
    if (!protectingTestcase || protectionReason.trim().length < 5) return
    const confirmed = await mutatePool({ kind: 'protection', id: protectingTestcase.id, isProtected: true }, () => setProblemTestGraphTestcaseProtection(problemId, protectingTestcase.id, { isProtected: true, reason: protectionReason.trim() }), '测试点已设为永久保护')
    if (confirmed) { setProtectingTestcase(null); setProtectionReason('') }
  }

  const registerPairs = async (pairs: ProblemTestGraphPairInput[], source: 'official' | 'sample' = 'official') => {
    const confirmed = await mutatePool(
      { kind: 'pairs', pairs },
      () => registerProblemTestGraphTestcases(problemId, pairs, source),
      source === 'sample' ? '样例已加入测试点池；样例会执行但不计分，请点击更新评测数据使其生效' : '测试点已加入测试点池，尚未分配到评分组',
    )
    if (confirmed) {
      setSelectedPairs(new Set()); setManualInputId(''); setManualOutputId('')
      if (source === 'sample') {
        const latest = await getProblemTestGraph(problemId, targetSlot.current)
        setGraph(latest)
        const pairKeys = new Set(pairs.map(pair => String(pair.inputFileId) + '\0' + String(pair.outputFileId)))
        const sampleItems = latest.testcases.filter(item => pairKeys.has(String(item.inputFileId) + '\0' + String(item.outputFileId)))
        if (sampleItems.length) {
          setSubtasks(current => current.map((subtask, index) => {
            if (index !== 0) return subtask
            const group = subtask.groups.find(item => item.kind === 'official')
            if (!group) return subtask
            const existing = new Set(group.cases.map(item => item.testcaseId))
            const additions = sampleItems.filter(item => !existing.has(item.id)).map(item => ({ testcaseId: item.id, input: item.input, output: item.output, source: item.source, contributor: item.contributor ?? null }))
            return additions.length ? { ...subtask, groups: subtask.groups.map(item => item.key === group.key ? { ...item, cases: [...item.cases, ...additions] } : item) } : subtask
          }))
        }
      }
    }
  }

  const uploadBatch = async (files: File[], mode: 'official' | 'sample' = uploadMode) => {
    if (!files.length || uploadLock.current || poolLock.current || pendingPool || saveLock.current) return
    uploadLock.current = true; setUploading(true)
    try {
      const existingNames = new Set((graph?.files || []).map(file => file.filename))
      const result = await importProblemTestdata(problemId, files, mode)
      if (result.ok) {
        setUploadAttempt(null)
        const refreshed = await refreshPool()
        if (mode === 'sample' && refreshed) {
          // The durable import response exposes operation state rather than
          // internal numbered names. Read the refreshed authoritative pool so
          // this works for both local storage and fixed-Judge uploads.
          const uploadedNames = refreshed.files
            .filter(file => !existingNames.has(file.filename))
            .map(file => file.filename)
          const names = new Set(uploadedNames)
          const pairs = refreshed.pairs.filter(pair => names.has(pair.input) && names.has(pair.output)).map(pair => ({ inputFileId: pair.inputFileId, outputFileId: pair.outputFileId }))
          if (pairs.length) {
            uploadLock.current = false
            await registerPairs(pairs, 'sample')
            uploadLock.current = true
          }
        }
        toast.success(mode === 'sample'
          ? `样例已导入${result.data.outcome === 'pending' ? '，正在检查并启用' : ''}；更新评测数据后会参与评测但不计分`
          : `本批文件已导入${result.data.outcome === 'pending' ? '，正在检查并启用' : ''}；请继续安排到评分组`)
      } else {
        const rejected = result.error.kind === 'http' && result.error.status >= 400 && result.error.status < 500
        setUploadAttempt({ files, mode, status: rejected ? 'rejected' : 'unknown', message: rejected ? '本批未上传，文件已保留，可修正后重试。' : '上传结果待确认，文件已保留；请读取原导入操作，不要重复上传。' })
      }
    } catch { setUploadAttempt({ files, mode, status: 'unknown', message: '上传结果待确认，文件已保留；请读取原导入操作，不要重复上传。' }) }
    finally { uploadLock.current = false; setUploading(false); if (uploadRef.current) uploadRef.current.value = '' }
  }
  const handleUpload = async (files: File[], mode: 'official' | 'sample' = uploadMode) => {
    if (uploadAttempt) return
    setUploadMode(mode)
    await uploadBatch(files, mode)
  }
  const readUploadResult = async () => {
    const original = uploadAttempt
    if (!original || uploadLock.current) return
    uploadLock.current = true; setUploading(true)
    try {
      const current = await getProblemTestGraph(problemId, targetSlot.current)
      setGraph(current)
      if (current.fencingToken !== baseFence.current) setConflict(true)
      if (original.status !== 'unknown') return
      if (original.files.some(file => /\.zip$/i.test(file.name)) || !globalThis.crypto?.subtle) {
        setUploadAttempt({ ...original, message: '文件池已读取，但无法逐项核对本批内容；继续保留待确认，不重复上传。' })
        return
      }
      const checks = await Promise.all(original.files.map(async file => {
        const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))).map(value => value.toString(16).padStart(2, '0')).join('')
        return current.files.some(item => item.sha256 === hash && item.size === file.size)
      }))
      if (checks.every(Boolean)) { setUploadAttempt(null); toast.success('现有服务器文件与本批逐项一致；没有重复上传，也不代表已用于评测') }
      else setUploadAttempt({ ...original, message: '尚未找到与本批全部一致的服务器文件，继续保留待确认；不会自动重试。' })
    } catch { setUploadAttempt({ ...original, message: '读取文件池失败，文件仍保留；没有重复上传。' }) }
    finally { uploadLock.current = false; setUploading(false) }
  }

  const removeFile = async () => {
    if (!deleteFile) return
    const confirmed = await mutatePool({ kind: 'delete', id: deleteFile.id }, () => deleteProblemTestdata(problemId, deleteFile.id), '测试数据文件已删除')
    if (confirmed) setDeleteFile(null)
  }

  const downloadFile = async (file: TestdataFile) => {
    try {
      const result = await downloadProblemTestdata(problemId, file.id)
      saveBlobDownload(result.blob, filenameFromContentDisposition(result.contentDisposition, file.filename))
    } catch { toast.error('下载失败') }
  }


  if (loading) return <div className={styles.loading}>正在加载数据与分组工作台…</div>
  if (!graph) return <div className={styles.error}>测试数据加载失败，当前修改仍保留。<Button variant="outline" onClick={() => void load()}>重新加载</Button></div>
  if (graph.initialSetup) return <section className={styles.migrationCard}><h3>首次评测配置尚未应用</h3><p>先选择 OI 并应用评测配置，再安排子任务与测试点。这里不会创建或迁移历史数据。</p><Link href={configurationHref}>前往评测配置</Link><Button variant="outline" onClick={() => void load()}>读取已应用的配置</Button></section>
  if (!graph.migrated) return <section className={styles.migrationCard}><div><h3>测试图尚未初始化</h3><p>请由运维人员运行离线迁移审计任务，页面不再提供历史数据迁移操作。</p></div>{graph.migrationIssues?.length ? <p>检测到 {graph.migrationIssues.length} 项需要处理的数据问题，请联系平台运维。</p> : null}</section>

  return <section className={styles.root}>
    <nav aria-label="评测数据用途">{availableSlots.map(slot => <Button key={slot} variant={slot === viewSlot ? 'primary' : 'outline'} disabled={saving || uploading || poolBusy || Boolean(pendingPool) || operation?.status === 'queued' || operation?.status === 'unknown'} onClick={() => { if (slot === viewSlot) return; if (dirty) setPendingView(slot); else { setOperation(null); setViewSlot(slot) } }}>{slot === 'STABLE' ? '正式评测数据' : '训练增强数据'}</Button>)}</nav>
    <header className={styles.toolbar}>
      <div className={styles.toolbarTitle}><strong>数据与分组</strong><span>{graph.slot === 'STABLE' ? '正式评测数据' : '训练增强数据'}</span><span className={totalScore === 100 ? styles.scoreOk : styles.scoreError}>总分 {totalScore}/100</span><span className={issues.length ? styles.issueCount : styles.ready}>{issues.length ? `${issues.length} 个问题` : '配置有效'}</span></div>
      <div data-management-focus="import" className={styles.toolbarActions}><label className={styles.uploadButton} onClick={() => setUploadMode('official')}><Upload size={16} aria-hidden="true" />{uploading && uploadMode === 'official' ? '上传中…' : '上传评测数据'}<Input ref={uploadRef} type="file" multiple accept=".in,.out,.ans,.txt,.yaml,.yml,.zip" disabled={uploading || poolBusy || Boolean(pendingPool) || Boolean(uploadAttempt)} onChange={event => handleUpload(Array.from(event.target.files || []), 'official')} /></label><label className={styles.uploadSampleButton} onClick={() => setUploadMode('sample')}><Upload size={16} aria-hidden="true" />{uploading && uploadMode === 'sample' ? '上传中…' : '上传样例'}<Input type="file" multiple accept=".in,.out,.ans,.txt,.zip" disabled={uploading || poolBusy || Boolean(pendingPool) || Boolean(uploadAttempt)} onChange={event => handleUpload(Array.from(event.target.files || []), 'sample')} /></label><Button variant="outline" icon={<RefreshCw size={16} />} disabled={saving || poolBusy || Boolean(pendingPool) || operation?.status === 'queued' || operation?.status === 'unknown'} onClick={() => { if (dirty) setConfirmReload(true); else void load() }}>重新加载</Button><Button variant="primary" icon={<Save size={16} />} loading={saving} disabled={!dirty || poolBusy || Boolean(pendingPool) || Boolean(uploadAttempt) || issues.length > 0 || conflict || operation?.status === 'queued' || operation?.status === 'unknown'} onClick={save}>更新评测数据</Button></div>
    </header>
    {uploadAttempt && <section aria-label="待上传文件">
      <p role="status">{uploadAttempt.message}</p>
      <ul>{uploadAttempt.files.map((file, index) => <li key={index}>{file.name}{uploadAttempt.status === 'rejected' && <Button variant="ghost" disabled={uploading} onClick={() => setUploadAttempt(current => current && { ...current, files: current.files.filter((_, position) => position !== index) })}>移除</Button>}</li>)}</ul>
      <Button variant="outline" disabled={uploading} onClick={readUploadResult}>读取服务器文件</Button>
      {uploadAttempt.status === 'rejected' && <Button variant="primary" disabled={uploading || !uploadAttempt.files.length} onClick={() => uploadBatch(uploadAttempt.files, uploadAttempt.mode)}>重试保留的文件（将生成新编号）</Button>}
      {uploadAttempt.status !== 'unknown' && <Button variant="ghost" disabled={uploading} onClick={() => setUploadAttempt(null)}>取消本批上传</Button>}
    </section>}
    {poolMessage && <div role="status"><p>{poolMessage}</p>{pendingPool && <Button variant="outline" loading={poolBusy} onClick={readPoolResult}>读取当前测试点和文件</Button>}</div>}
    {conflict && <p role="alert" className={styles.error}>测试数据已在其他操作中更新。当前分组修改仍保留，请核对后重新加载；不会自动使用新版本覆盖。</p>}
    {operation && <div role="status"><span>{operation.message}</span>{(operation.operationId || saveRequestId.current) && ['queued', 'unknown'].includes(operation.status) && <Button variant="outline" size="sm" onClick={checkOperation}>查看更新状态</Button>}</div>}
    {graph.pairIssues?.length > 0 && <div role="alert" className={styles.validationBar}>{graph.pairIssues.map(issue => <p key={issue.key}>{issue.filenames.join('、')}：{issue.kind === 'ambiguous' ? '输入或答案存在多个候选，无法自动配对' : issue.kind === 'missing_input' ? '缺少输入文件' : '缺少答案文件'}</p>)}</div>}
    <div className={styles.poolToolbar}><Input value={overrideReason} onChange={event => setOverrideReason(event.target.value)} placeholder="需要超出默认数据限制时，请填写发布原因（至少 10 字）" aria-label="强制发布原因" /></div>
    {issues.length > 0 && <div className={styles.validationBar}>{issues.slice(0, 4).map(issue => <Button variant="text" key={`${issue.path}-${issue.message}`} onClick={() => { if (issue.subtaskId) setSelectedSubtaskId(issue.subtaskId); if (issue.groupKey) setSelectedGroupKey(issue.groupKey) }}>{issue.message}</Button>)}{issues.length > 4 && <span>另有 {issues.length - 4} 个问题</span>}</div>}

    <div className={styles.workspace}>
      <section className={styles.column} aria-label="子任务列表">
        <div className={styles.columnHeader}><div><strong>子任务</strong><span>{subtasks.length}/{MAX_SUBTASKS} 项</span></div><Button variant="outline" size="sm" icon={<Plus size={15} />} disabled={subtasks.length >= MAX_SUBTASKS} onClick={addSubtask}>添加</Button></div>
        <div className={styles.columnBody}>{subtasks.map((subtask, index) => <article key={`${subtask.id}-${index}`} draggable onDragStart={() => setDraggedSubtask(index)} onDragOver={event => event.preventDefault()} onDrop={() => { if (draggedSubtask != null) setSubtasks(current => moveItem(current, draggedSubtask, index)); setDraggedSubtask(null) }} className={`${styles.subtaskCard} ${selectedSubtaskId === subtask.id ? styles.selectedCard : ''}`} onClick={() => setSelectedSubtaskId(subtask.id)}><div className={styles.cardTitle}><GripVertical size={15} aria-hidden="true" /><strong>子任务 {subtask.id}</strong><span>{subtask.score} 分</span></div><div className={styles.cardMeta}>{subtask.groups.filter(group => group.kind === 'official').length} 个分组 · {new Set(subtask.groups.flatMap(group => group.cases.map(item => item.testcaseId))).size}/{MAX_CASES_PER_SUBTASK} 个测试点</div><div className={styles.cardMeta}>{subtask.if.length ? `依赖 S${subtask.if.join(', S')}` : '无依赖'}</div><div className={styles.cardActions}><Button variant="text" iconOnly aria-label="上移子任务" disabled={index === 0} onClick={event => { event.stopPropagation(); setSubtasks(current => moveItem(current, index, index - 1)) }}><ArrowUp size={15} /></Button><Button variant="text" iconOnly aria-label="下移子任务" disabled={index === subtasks.length - 1} onClick={event => { event.stopPropagation(); setSubtasks(current => moveItem(current, index, index + 1)) }}><ArrowDown size={15} /></Button><Button variant="text" iconOnly aria-label="复制子任务" disabled={subtasks.length >= MAX_SUBTASKS} onClick={event => { event.stopPropagation(); copySubtask(subtask) }}><Copy size={15} /></Button><Button variant="text" iconOnly aria-label="删除子任务" onClick={event => { event.stopPropagation(); deleteSubtask(subtask.id) }}><Trash2 size={15} /></Button></div></article>)}</div>
      </section>

      <section className={styles.column} aria-label="分组配置">
        <div className={styles.columnHeader}><div><strong>分组配置</strong><span>{selectedSubtask ? `子任务 ${selectedSubtask.id}` : '未选择'}</span></div><Button variant="outline" size="sm" icon={<Plus size={15} />} disabled={!selectedSubtask} onClick={addGroup}>添加分组</Button></div>
        <div className={styles.columnBody}>{selectedSubtask && <div className={styles.subtaskForm}><label>子任务编号<Input type="number" min={1} value={selectedSubtask.id} onChange={event => changeSubtaskId(selectedSubtask.id, Number(event.target.value))} /></label><label>分值<Input type="number" min={0} value={selectedSubtask.score} onChange={event => updateSubtask(selectedSubtask.id, item => ({ ...item, score: Number(event.target.value) }))} /></label><fieldset><legend>依赖</legend><div className={styles.dependencies}>{subtasks.filter(item => item.id !== selectedSubtask.id).map(item => <label key={item.id}><Input type="checkbox" checked={selectedSubtask.if.includes(item.id)} onChange={event => updateSubtask(selectedSubtask.id, current => ({ ...current, if: event.target.checked ? [...current.if, item.id] : current.if.filter(id => id !== item.id) }))} />S{item.id}</label>)}</div></fieldset></div>}
          {selectedSubtask?.groups.map((group, index) => <article key={group.key} draggable={group.kind === 'official'} onDragStart={() => setDraggedGroup(index)} onDragOver={event => event.preventDefault()} onDrop={() => { if (draggedGroup != null && group.kind === 'official') updateSubtask(selectedSubtask.id, item => ({ ...item, groups: moveItem(item.groups, draggedGroup, index) })); setDraggedGroup(null) }} className={`${styles.groupCard} ${selectedGroup?.key === group.key ? styles.selectedCard : ''} ${group.kind === 'hack_gate' ? styles.hackGate : ''}`} onClick={() => setSelectedGroupKey(group.key)}><div className={styles.cardTitle}><GripVertical size={15} aria-hidden="true" /><strong>{group.kind === 'hack_gate' ? '系统质量保护组' : group.name}</strong><span>{group.cases.length} 点</span></div>{group.kind === 'official' ? <div className={styles.groupForm}><label>名称<Input value={group.name} onChange={event => updateGroup(group.key, current => ({ ...current, name: event.target.value }))} /></label><label>分值<Input type="number" min={0} value={group.score} onChange={event => updateGroup(group.key, current => ({ ...current, score: Number(event.target.value) }))} /></label><label>聚合<Select value={group.type} onChange={event => updateGroup(group.key, current => ({ ...current, type: event.target.value as TestGroup['type'] }))}><option value="min">取最低分</option><option value="max">取最高分</option><option value="sum">累计得分</option></Select></label><div className={styles.cardActions}><Button variant="text" iconOnly aria-label="上移分组" disabled={index === 0} onClick={event => { event.stopPropagation(); updateSubtask(selectedSubtask.id, item => ({ ...item, groups: moveItem(item.groups, index, index - 1) })) }}><ArrowUp size={15} /></Button><Button variant="text" iconOnly aria-label="下移分组" disabled={index >= selectedSubtask.groups.length - 2} onClick={event => { event.stopPropagation(); updateSubtask(selectedSubtask.id, item => ({ ...item, groups: moveItem(item.groups, index, index + 1) })) }}><ArrowDown size={15} /></Button><Button variant="text" iconOnly aria-label="删除分组" onClick={event => { event.stopPropagation(); deleteGroup(group.key) }}><Trash2 size={15} /></Button></div></div> : <p>由系统维护 · 采用系统判定规则 · 不占分值 · 普通保存不能修改</p>}</article>)}
          {selectedGroup?.kind === 'official' && <div className={styles.groupCases}><div className={styles.sectionLabel}><strong>当前分组测试点</strong><span>{selectedGroup.cases.length}</span></div>{selectedGroup.cases.map((item, index) => <div key={item.testcaseId} className={styles.groupCase}><div><strong>{item.source === 'sample' ? '样例 · ' + item.input : item.input}</strong><span>→ {item.output}</span><small>贡献者：{item.contributor?.username || '—'}</small></div><Input aria-label={`${item.input} 单点分值`} type="number" placeholder="点分" value={item.score ?? ''} onChange={event => updateGroup(selectedGroup.key, group => ({ ...group, cases: group.cases.map((current, currentIndex) => currentIndex === index ? { ...current, score: event.target.value === '' ? null : Number(event.target.value) } : current) }))} /><Input aria-label={`${item.input} 时间覆盖`} placeholder="时间" value={item.time ?? ''} onChange={event => updateGroup(selectedGroup.key, group => ({ ...group, cases: group.cases.map((current, currentIndex) => currentIndex === index ? { ...current, time: event.target.value || null } : current) }))} /><Input aria-label={`${item.input} 内存覆盖`} placeholder="内存" value={item.memory ?? ''} onChange={event => updateGroup(selectedGroup.key, group => ({ ...group, cases: group.cases.map((current, currentIndex) => currentIndex === index ? { ...current, memory: event.target.value || null } : current) }))} /><div className={styles.caseActions}><Button variant="text" iconOnly aria-label={`上移 ${item.input}`} disabled={index === 0} onClick={() => updateGroup(selectedGroup.key, group => ({ ...group, cases: moveItem(group.cases, index, index - 1) }))}><ArrowUp size={14} /></Button><Button variant="text" iconOnly aria-label={`下移 ${item.input}`} disabled={index === selectedGroup.cases.length - 1} onClick={() => updateGroup(selectedGroup.key, group => ({ ...group, cases: moveItem(group.cases, index, index + 1) }))}><ArrowDown size={14} /></Button><Button variant="text" iconOnly aria-label={`从分组移除 ${item.input}`} onClick={() => updateGroup(selectedGroup.key, group => ({ ...group, cases: group.cases.filter(current => current.testcaseId !== item.testcaseId) }))}><Trash2 size={14} /></Button></div></div>)}</div>}
        </div>
      </section>

      <section className={styles.column} aria-label="测试点池">
        <div className={styles.columnHeader}><div><strong>测试点池</strong><span>{graph.testcases.length} 已注册</span></div>{unregisteredPairs.length > 0 && <Button variant="outline" size="sm" disabled={!selectedPairs.size} onClick={() => registerPairs(unregisteredPairs.filter(pair => selectedPairs.has(pair.inputFileId)))}>加入所选配对 ({selectedPairs.size})</Button>}</div>
        <div className={styles.poolToolbar}><SearchField value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索输入、输出或贡献者" /><Button variant="primary" size="sm" disabled={!selectedTestcaseIds.size || selectedGroup?.kind !== 'official'} onClick={assignSelected}>加入当前分组 ({selectedTestcaseIds.size})</Button><Button variant="outline" size="sm" icon={<Download size={14} />} disabled={!selectedTestcaseIds.size || batchDownloading} onClick={() => void downloadSelectedTestcases()}>{batchDownloading ? '打包中…' : `批量下载 (${selectedTestcaseIds.size})`}</Button>{unregisteredPairs.length > 0 && <div className={styles.unregistered}><strong>待注册输入/输出对</strong>{unregisteredPairs.map(pair => <label key={`${pair.inputFileId}-${pair.outputFileId}`}><Input type="checkbox" checked={selectedPairs.has(pair.inputFileId)} onChange={event => setSelectedPairs(current => { const next = new Set(current); event.target.checked ? next.add(pair.inputFileId) : next.delete(pair.inputFileId); return next })} />{pair.input} → {pair.output}（贡献者：{pair.contributor?.username || '—'}）</label>)}</div>}{graph.unmatchedFiles.length > 0 && <div className={styles.unmatched}>未匹配：{graph.unmatchedFiles.map(file => file.filename).join('、')}</div>}</div>
        <div className={styles.columnBody}>{visibleTestcases.map(item => <div key={item.id} className={styles.testcaseCard}><Input type="checkbox" aria-label={`选择 ${item.input}`} checked={selectedTestcaseIds.has(item.id)} onChange={event => setSelectedTestcaseIds(current => { const next = new Set(current); event.target.checked ? next.add(item.id) : next.delete(item.id); return next })} /><div><strong>{item.input}{item.isProtected ? ' · 永久保护' : item.protectedUntil ? ' · 保护期内' : ''}</strong><span>→ {item.output}</span><small>贡献者：{item.contributor?.username || '—'} · {item.source === 'sample' ? '样例（执行但不计分）' : item.source === 'hack' ? 'Hack 数据' : item.assignments.length ? item.assignments.map(assignment => `S${assignment.subtaskId}/${assignment.groupName}`).join(' · ') : '尚未分组'}</small>{item.protectionReason && <small>{item.protectionReason}</small>}</div><Button variant="text" size="sm" onClick={() => toggleProtection(item)}>{item.isProtected ? '解除保护' : '永久保护'}</Button></div>)}</div>
        <div className={styles.registration}><div className={styles.sectionLabel}><strong>手动注册测试点</strong><span>用于无法按同名自动配对的文件</span></div><Select value={manualInputId} onChange={event => setManualInputId(event.target.value)}><option value="">选择输入文件</option>{graph.files.filter(file => testdataFileRole(file.filename) === 'input').map(file => <option key={file.id} value={file.id}>{file.filename}</option>)}</Select><Select value={manualOutputId} onChange={event => setManualOutputId(event.target.value)}><option value="">选择答案文件</option>{graph.files.filter(file => testdataFileRole(file.filename) === 'output').map(file => <option key={file.id} value={file.id}>{file.filename}</option>)}</Select><Button variant="outline" disabled={!manualInputId || !manualOutputId} onClick={() => registerPairs([{ inputFileId: manualInputId, outputFileId: manualOutputId }])}>注册配对</Button></div>
      </section>
    </div>

    <details className={styles.files}><summary>测试数据文件（{graph.files.length}）与未匹配文件（{graph.unmatchedFiles.length}）</summary><div className={styles.fileGrid}>{graph.files.map(file => <div key={file.id} className={styles.fileRow}><div><strong>{file.filename}</strong><span>{file.size < 1024 ? `${file.size} B` : `${(file.size / 1024).toFixed(1)} KiB`} · 贡献者：{file.contributor?.username || '—'}</span></div><div><Button variant="text" iconOnly aria-label={`下载 ${file.filename}`} onClick={() => downloadFile(file)}><Download size={15} /></Button><Button variant="text" iconOnly aria-label={`删除 ${file.filename}`} onClick={() => setDeleteFile(file)}><Trash2 size={15} /></Button></div></div>)}</div></details>

    <ConfirmDialog isOpen={pendingView !== null} onClose={() => setPendingView(null)} onConfirm={() => { if (pendingView) { setOperation(null); setViewSlot(pendingView) }; setPendingView(null) }} title="放弃当前数据修改并切换？" message="切换后将读取另一套评测数据，当前未应用的分组修改将被放弃。" confirmText="放弃并切换" danger />
    <ConfirmDialog isOpen={confirmReload} onClose={() => setConfirmReload(false)} onConfirm={() => { setConfirmReload(false); void load() }} title="放弃未应用的分组修改？" message="重新加载会读取最新安排，本次尚未应用的修改将被放弃。" confirmText="重新加载" danger />
    <ConfirmDialog isOpen={Boolean(deleteFile)} onClose={() => setDeleteFile(null)} onConfirm={removeFile} title="删除测试数据文件？" message={deleteFile ? `确定删除 ${deleteFile.filename}？正在被正式分组或质量保护规则使用的文件不能删除。` : ''} confirmText="删除" danger />
    <FormDialog isOpen={Boolean(protectingTestcase)} onClose={() => { setProtectingTestcase(null); setProtectionReason('') }} onSubmit={protectTestcase} title="永久保护测试点" description={protectingTestcase ? `${protectingTestcase.input} → ${protectingTestcase.output}` : ''} submitText="确认保护" dirty={Boolean(protectionReason)}><label>保护原因<Input value={protectionReason} onChange={event => setProtectionReason(event.target.value)} placeholder="至少 5 字，例如：覆盖题目唯一边界结构" /></label></FormDialog>

  </section>
}
