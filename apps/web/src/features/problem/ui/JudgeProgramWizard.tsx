'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, Download, RotateCcw, Upload } from 'lucide-react'
import { useUnsavedChanges } from '@/components/navigation/UnsavedChangesProvider'
import { Button } from '@/components/ui/Button'
import { FormDialog } from '@/components/ui/Dialogs'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import type { JudgeProgram as Program, JudgeProgramDraft as Draft, JudgeProgramVerification as Verification, JudgeProgramVersion } from '@oi-manager/contracts'
import { useToast } from '@/components/ui/Toast'
import { ApiError } from '@/lib/apiClient'
import { createClientUUID } from '@/lib/uuid'
import styles from './JudgeProgramWizard.module.css'
import type { GeneratorProtocolConfig as ProtocolConfig, JudgeProgramFixture as Fixture, JudgeProgramKind as Kind, ParameterRule, ProgramCatalog, ProgramTemplate } from '../model/judgeProgramTemplateTypes'
import { getJudgeProgramTemplate } from '../api/judgeProgramTemplateApi'
import { judgeProgramCopy, judgeProgramKindLabel, judgeProgramLanguageLabel, judgeProgramProtocolLabel, judgeProgramVerificationStatusLabel } from '../model/judge-program-display'
import { compileJudgeProgramVersion, createJudgeProgram, createJudgeProgramVersion, createValidatorSpec, getJudgeProgramVerification, listJudgeProgramDrafts, listJudgePrograms, listValidatorSpecs, materializeValidatorSpec, preflightJudgeProgramVersion, saveJudgeProgramDraft, submitJudgeProgramReview, updateJudgeProgram } from '../api/judgeProgramApi'

type CreatedProgramVersion = { program: Program; version: JudgeProgramVersion }
type PendingProgramAction =
  | { action: 'draft'; kind: Kind; revision: number; fingerprint: string; dataFingerprint: string }
  | { action: 'version' | 'spec' | 'materialize'; id: string; fingerprint: string }
  | { action: 'verification'; programId: string; versionId: string; mode: 'compile' | 'preflight'; requestId: string }
  | { action: 'activation'; programId: string; versionId: string }
function programDraftFingerprint(value: Pick<Draft, 'kind' | 'name' | 'language' | 'protocol' | 'templateId' | 'templateVersion' | 'source' | 'fixtures' | 'protocolConfig'>) {
  const normalize = (item: unknown): unknown => Array.isArray(item) ? item.map(normalize) : item && typeof item === 'object' ? Object.fromEntries(Object.entries(item).sort(([left], [right]) => left.localeCompare(right)).map(([key, next]) => [key, normalize(next)])) : item
  const fixtures = value.fixtures.map((item, index) => [item.name || `Fixture ${index + 1}`, item.stdin || '', item.expectedExitCode ?? null, item.expectedStdout ?? null, item.expectedSubtasks ? [...item.expectedSubtasks].sort((left, right) => left - right) : null])
  return JSON.stringify([value.kind, value.name.trim(), value.language, value.protocol, value.templateId, value.templateVersion, value.source, fixtures, value.kind === 'generator' ? normalize(value.protocolConfig) : null])
}
const rejectedRequest = (error: ApiError) => error.kind === 'http' && error.status >= 400 && error.status < 500

const DEFAULT_DSL = JSON.stringify({ version: 1, input: [{ type: 'int', name: 'n', min: 1, max: 200000 }, { type: 'array', name: 'a', length: 'n', element: { min: -1000000000, max: 1000000000 } }], assertions: [], strictEof: true }, null, 2)
const DEFAULT_CONFIG: ProtocolConfig = { profiles: [{ id: 'default', label: '默认', params: {} }], parameterSchema: {} }
const STEPS = ['职责', '创建方式', '源码与协议', '测试程序', '验证与激活']

function downloadSource(name: string, language: string, source: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([source], { type: 'text/plain;charset=utf-8' }))
  link.download = `${name || 'program'}.${language === 'python3' ? 'py' : language === 'validator-dsl' ? 'json' : 'cpp'}`
  link.click(); URL.revokeObjectURL(link.href)
}

const cloneConfig = (value?: ProtocolConfig) => value ? JSON.parse(JSON.stringify(value)) as ProtocolConfig : DEFAULT_CONFIG
const cloneFixtures = (value: Fixture[]) => JSON.parse(JSON.stringify(value)) as Fixture[]

export function JudgeProgramWizard({ open, onClose, initialTemplateId, problemId, judgeMode, catalog, subtasks, onChanged, canActivate = false, canSubmitReview = false }: { open: boolean; onClose: () => void; initialTemplateId?: string | null; problemId: string; judgeMode: 'acm' | 'oi'; catalog: ProgramCatalog | null; subtasks: Array<{ id: number; score?: number; dependencies?: number[] }>; onChanged: () => Promise<void>; canActivate?: boolean; canSubmitReview?: boolean }) {
  const toast = useToast()
  const [step, setStep] = useState(0), [kind, setKind] = useState<Kind>('standard'), [method, setMethod] = useState<'code' | 'dsl'>('code')
  const [name, setName] = useState(''), [language, setLanguage] = useState('cpp17'), [protocol, setProtocol] = useState('oj.standard/v1'), [templateId, setTemplateId] = useState(''), [source, setSource] = useState('')
  const [fixtures, setFixtures] = useState<Fixture[]>([]), [protocolConfig, setProtocolConfig] = useState<ProtocolConfig>(DEFAULT_CONFIG)
  const [draft, setDraft] = useState<Draft | null>(null), [program, setProgram] = useState<Program | null>(null), [versionId, setVersionId] = useState(''), [verification, setVerification] = useState<Verification | null>(null)
  const [busy, setBusy] = useState(false), [protocolOpen, setProtocolOpen] = useState(false)
  const [loadedTemplate, setLoadedTemplate] = useState<ProgramTemplate | null>(null), [previewTemplate, setPreviewTemplate] = useState<ProgramTemplate | null>(null)
  const [blankChosen, setBlankChosen] = useState(false)
  const [verificationReadError, setVerificationReadError] = useState('')
  const [verificationReload, setVerificationReload] = useState(0)
  const verificationId = verification?.id
  const verificationStatus = verification?.status
  const versionFingerprint = useRef('')
  const [pendingAction, setPendingAction] = useState<PendingProgramAction | null>(null)
  const [actionMessage, setActionMessage] = useState('')
  const savedSpec = useRef<{ id: string; fingerprint: string } | null>(null)
  const templates = useMemo(() => catalog?.templates.filter(item => item.kind === kind) || [], [catalog, kind])
  const selectedTemplate = loadedTemplate?.id === templateId ? loadedTemplate : null
  const selectedTemplateVersion = draft?.templateId === templateId ? draft.templateVersion : selectedTemplate?.version
  const initializationKey = useRef(''), readSequence = useRef(0), draftLock = useRef(false)
  const draftsByKind = useRef(new Map<Kind, Draft>())
  const baseline = useRef(''), templateSequence = useRef(0)
  const fingerprint = JSON.stringify([kind, name, language, protocol, templateId, source, fixtures, protocolConfig])
  const currentFingerprint = useRef(fingerprint)
  currentFingerprint.current = fingerprint
  const dirty = Boolean(source.trim() || fixtures.length) && fingerprint !== baseline.current
  useUnsavedChanges(`problem-program:${problemId}`, open && (dirty || busy || Boolean(pendingAction)), fingerprint)

  const loadTemplate = useCallback(async (id: string) => {
    const generation = ++templateSequence.current, startingFingerprint = currentFingerprint.current, opening = readSequence.current
    try {
      const result = await getJudgeProgramTemplate(id)
      if (generation !== templateSequence.current || opening !== readSequence.current) return
      if (currentFingerprint.current !== startingFingerprint) return toast.error('读取模板期间内容已修改，当前输入保留；请再次选择模板')
      setKind(result.kind); setMethod(result.language === 'validator-dsl' ? 'dsl' : 'code'); setTemplateId(id); setLanguage(result.language); setProtocol(result.protocol); setName(result.title); setSource(result.source || ''); setFixtures(cloneFixtures(result.examples || [])); setProtocolConfig(cloneConfig(result.protocolConfig)); setLoadedTemplate(result); setPreviewTemplate(null); setBlankChosen(false); setDraft(null); setProgram(null); setVersionId(''); setVerification(null)
    } catch { toast.error('模板加载失败') }
  }, [toast])

  const previewTemplateById = useCallback(async (id: string) => {
    try { setPreviewTemplate(await getJudgeProgramTemplate(id)) }
    catch { toast.error('模板预览加载失败') }
  }, [toast])

  const selectKind = useCallback((next: Kind) => {
    const defaultLanguage = catalog?.capabilities[next]?.defaultLanguage || 'cpp17'
    const defaultProtocol = catalog?.capabilities[next]?.languages[defaultLanguage]?.[0] || `oj.${next}/v1`
    setKind(next); setMethod(defaultLanguage === 'validator-dsl' ? 'dsl' : 'code'); setName(''); setLanguage(defaultLanguage); setProtocol(defaultProtocol); setTemplateId(''); setSource(''); setFixtures([]); setProtocolConfig(cloneConfig()); setLoadedTemplate(null); setPreviewTemplate(null); setBlankChosen(false); setDraft(null); setProgram(null); setVersionId(''); setVerification(null)
  }, [catalog])

  useEffect(() => {
    if (!open) { initializationKey.current = ''; readSequence.current++; return }
    if (pendingAction || !catalog || initializationKey.current === `${problemId}:${initialTemplateId || ''}`) return
    initializationKey.current = `${problemId}:${initialTemplateId || ''}`
    const generation = ++readSequence.current, startingFingerprint = currentFingerprint.current
    setBusy(true); setStep(initialTemplateId ? 1 : 0)
    void listJudgeProgramDrafts(problemId).then(async drafts => {
      if (generation !== readSequence.current) return
      draftsByKind.current = new Map(drafts.map(item => [item.kind, item]))
      if (currentFingerprint.current !== startingFingerprint) { toast.error('读取期间已有新的输入，当前内容未替换'); return }
      if (initialTemplateId) { await loadTemplate(initialTemplateId); return }
      const existing = drafts.find(item => item.kind === 'standard')
      if (existing) {
        setKind(existing.kind); setDraft(existing); setName(existing.name); setLanguage(existing.language); setProtocol(existing.protocol); setTemplateId(existing.templateId || ''); setSource(existing.source); setFixtures(existing.fixtures || []); setProtocolConfig(existing.protocolConfig || DEFAULT_CONFIG); setLoadedTemplate(null); setBlankChosen(!existing.templateId)
        baseline.current = JSON.stringify([existing.kind, existing.name, existing.language, existing.protocol, existing.templateId || '', existing.source, existing.fixtures || [], existing.protocolConfig || DEFAULT_CONFIG])
        if (existing.templateId) {
          const template = await getJudgeProgramTemplate(existing.templateId)
          if (generation === readSequence.current) setLoadedTemplate(template)
        }
      } else selectKind('standard')
    }).catch(() => { if (generation === readSequence.current) toast.error('评测程序草稿加载失败，请关闭后重新打开；不会覆盖服务端草稿') })
      .finally(() => { if (generation === readSequence.current) setBusy(false) })
  }, [open, catalog, problemId, initialTemplateId, loadTemplate, selectKind, pendingAction, toast])

  const failOrWait = (error: ApiError, pending: PendingProgramAction, message: string) => {
    if (rejectedRequest(error)) { setActionMessage(error.userMessage || message); return }
    setPendingAction(pending); setActionMessage('操作结果尚未确认，当前输入已保留。请读取原操作，不要重复执行。')
  }
  const saveDraft = async () => {
    if (busy || draftLock.current || pendingAction || !source.trim() || method === 'dsl') return
    const submitted = fingerprint, revision = draftsByKind.current.get(kind)?.revision ?? 0
    const payload = { kind, name: name || catalog?.capabilities[kind]?.title || judgeProgramKindLabel(kind), language, protocol, templateId: templateId || null, templateVersion: selectedTemplateVersion ?? null, source, fixtures, protocolConfig }
    const pending: PendingProgramAction = { action: 'draft', kind, revision, fingerprint: submitted, dataFingerprint: programDraftFingerprint(payload) }
    draftLock.current = true; setBusy(true); setActionMessage('')
    try {
      const result = await saveJudgeProgramDraft(problemId, { ...payload, templateId: payload.templateId || undefined, templateVersion: payload.templateVersion ?? undefined, expectedRevision: revision })
      if (!result.ok) { failOrWait(result.error, pending, '草稿未保存，当前输入仍保留'); return }
      draftsByKind.current.set(kind, result.data)
      setDraft(result.data); baseline.current = submitted
      setActionMessage(currentFingerprint.current === submitted ? '评测程序草稿已保存' : '本次草稿已保存，新增修改仍保留')
    } catch { setPendingAction(pending); setActionMessage('草稿保存结果待确认，请读取原操作；不会重复保存') }
    finally { draftLock.current = false; setBusy(false) }
  }

  const recoverAction = async () => {
    const pending = pendingAction
    if (!pending || draftLock.current) return
    draftLock.current = true; setBusy(true)
    try {
      if (pending.action === 'draft') {
        const original = (await listJudgeProgramDrafts(problemId)).find(item => item.kind === pending.kind)
        if (!original || original.revision !== pending.revision + 1 || programDraftFingerprint(original) !== pending.dataFingerprint) { setActionMessage('尚不能确认本次草稿已保存，当前输入继续保留；请核对原草稿'); return }
        draftsByKind.current.set(pending.kind, original); setDraft(original); baseline.current = pending.fingerprint
      } else if (pending.action === 'spec') {
        const original = (await listValidatorSpecs(problemId)).find(item => item.id === pending.id)
        if (!original) { setActionMessage('原输入规则尚未找到，请稍后再次读取；不会创建另一份规则'); return }
        savedSpec.current = { id: original.id, fingerprint: pending.fingerprint }
      } else if (pending.action === 'version' || pending.action === 'materialize') {
        const versionId = pending.action === 'materialize' ? (await listValidatorSpecs(problemId)).find(item => item.id === pending.id)?.programVersionId : pending.id
        const programs = await listJudgePrograms(problemId)
        const original = programs.flatMap(item => item.versions.map(version => ({ program: item, version }))).find(item => String(item.version.id) === versionId)
        if (!original) { setActionMessage('原程序版本尚未找到，请稍后再次读取；不会重复创建'); return }
        setProgram(original.program); setVersionId(String(original.version.id)); versionFingerprint.current = pending.fingerprint; baseline.current = pending.fingerprint
        const checks = await getJudgeProgramVerification(problemId, original.program.id, original.version.id)
        setVerification(checks.find(item => item.mode === 'preflight') || checks.find(item => item.mode === 'compile') || null)
      } else if (pending.action === 'verification') {
        const original = (await getJudgeProgramVerification(problemId, pending.programId, pending.versionId, pending.requestId)).find(item => String(item.id) === pending.requestId && item.mode === pending.mode)
        if (!original) { setActionMessage('原检查任务尚未找到，请稍后再次读取；不会重新排队'); return }
        setVerification(original)
      } else if (pending.action === 'activation') {
        const original = (await listJudgePrograms(problemId)).find(item => String(item.id) === pending.programId)
        if (!original || original.currentVersionId !== pending.versionId) { setActionMessage('尚未确认该版本已激活，请继续核对原程序；不会重复执行'); return }
        setProgram(original)
      }
      initializationKey.current = `${problemId}:${initialTemplateId || ''}`
      setPendingAction(null); setActionMessage('原操作结果已确认；当前新增修改仍保留')
    } catch { setActionMessage('原操作暂时无法读取，结果继续待确认；不会重新提交') }
    finally { draftLock.current = false; setBusy(false) }
  }
  useEffect(() => {
    if (!open || !program || !versionId || !verificationId || !['queued', 'running'].includes(verificationStatus || '')) return
    let stopped = false, failures = 0, polls = 0, timer: ReturnType<typeof setTimeout> | undefined
    const refresh = async () => {
      try {
        const jobs = await getJudgeProgramVerification(problemId, program.id, versionId, verificationId)
        if (stopped) return
        const original = jobs.find(job => job.id === verificationId)
        if (!original) { setVerificationReadError('原检查任务暂未找到，请重新读取；不会重新创建'); return }
        setVerification(original); setVerificationReadError(''); failures = 0
        if (['queued', 'running'].includes(original.status) && ++polls < 120) timer = setTimeout(refresh, 1500)
        else if (!['queued', 'running'].includes(original.status)) await onChanged().catch(() => { if (!stopped) setVerificationReadError('检查结果已读取，程序列表刷新失败') })
      } catch (error) {
        if (stopped) return
        setVerificationReadError('原检查状态读取失败，请重新读取；不会重复创建检查任务')
        if (!(error instanceof ApiError && [401, 403, 404].includes(error.status)) && ++failures <= 3) timer = setTimeout(refresh, failures * 2000)
      }
    }
    void refresh()
    return () => { stopped = true; clearTimeout(timer) }
  }, [open, program, versionId, verificationId, verificationStatus, problemId, onChanged, verificationReload])

  const switchLanguage = (next: string) => {
    if (source.trim() && next !== language && !window.confirm('切换语言会清空当前编辑内容，未保存的内容将被替换。确定切换吗？')) return
    setLanguage(next); setMethod(next === 'validator-dsl' ? 'dsl' : 'code'); setProtocol(catalog?.capabilities[kind]?.languages[next]?.[0] || protocol); setTemplateId(''); setLoadedTemplate(null); setSource(next === 'validator-dsl' ? DEFAULT_DSL : ''); setFixtures([]); setProtocolConfig(cloneConfig()); setBlankChosen(true)
  }
  const chooseTemplate = (id: string) => {
    const hasContent = Boolean(source.trim() || fixtures.length)
    const modifiedCurrentTemplate = Boolean(selectedTemplate && (source !== selectedTemplate.source || JSON.stringify(fixtures) !== JSON.stringify(selectedTemplate.examples) || JSON.stringify(protocolConfig) !== JSON.stringify(selectedTemplate.protocolConfig || DEFAULT_CONFIG)))
    if ((id !== templateId && hasContent) || modifiedCurrentTemplate) {
      if (!window.confirm('使用其他模板会替换当前源码、验证样例和数据生成配置。尚未保存的修改会丢失，确定继续吗？')) return
    }
    void loadTemplate(id)
  }
  const startBlank = () => { setTemplateId(''); setLoadedTemplate(null); setPreviewTemplate(null); setName(''); setSource(language === 'validator-dsl' ? DEFAULT_DSL : ''); setFixtures([]); setProtocolConfig(cloneConfig()); setBlankChosen(true) }
  const resetTemplate = () => { if (selectedTemplate && window.confirm('确定恢复推荐模板内容？')) void loadTemplate(selectedTemplate.id) }
  const restoreTemplateFixtures = () => { if (!selectedTemplate) return; if (JSON.stringify(fixtures) !== JSON.stringify(selectedTemplate.examples) && !window.confirm('当前验证样例将替换为模板示例，确定继续吗？')) return; setFixtures(cloneFixtures(selectedTemplate.examples)) }
  const upload = async (file?: File) => { if (!file) return; if (file.size > 256 * 1024) return toast.error('源码最大 256 KiB'); if (source.trim() && !window.confirm('上传内容将覆盖当前编辑器，尚未保存的修改会丢失。继续吗？')) return; const before = currentFingerprint.current; try { const next = await file.text(); if (before !== currentFingerprint.current) return toast.error('读取文件期间内容已修改，当前输入保留'); setSource(next) } catch { toast.error('源码读取失败，原输入仍保留') } }
  const updateFixture = (index: number, changes: Partial<Fixture>) => setFixtures(current => current.map((item, position) => position === index ? { ...item, ...changes } : item))
  const addFixture = () => setFixtures(current => [...current, { name: `验证样例 ${current.length + 1}`, stdin: '', ...(kind === 'validator' ? { expectedExitCode: 0 } : kind === 'classifier' ? { expectedSubtasks: [] } : {}) }])
  const addParameter = () => {
    let index = Object.keys(protocolConfig.parameterSchema).length + 1, key = `param${index}`
    while (protocolConfig.parameterSchema[key]) key = `param${++index}`
    setProtocolConfig(current => ({ ...current, parameterSchema: { ...current.parameterSchema, [key]: { type: 'integer', default: 1 } } }))
  }
  const renameParameter = (oldKey: string, nextKey: string) => {
    if (!/^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/.test(nextKey) || oldKey === nextKey || protocolConfig.parameterSchema[nextKey]) return
    setProtocolConfig(current => {
      const parameterSchema: Record<string, ParameterRule> = {}, profiles = current.profiles.map(profile => ({ ...profile, params: { ...profile.params } }))
      for (const [key, rule] of Object.entries(current.parameterSchema)) parameterSchema[key === oldKey ? nextKey : key] = rule
      for (const profile of profiles) if (Object.prototype.hasOwnProperty.call(profile.params, oldKey)) { profile.params[nextKey] = profile.params[oldKey]; delete profile.params[oldKey] }
      return { profiles, parameterSchema }
    })
  }
  const parseParameterValue = (value: string, type: ParameterRule['type']): string | number | boolean => type === 'boolean' ? value === 'true' : type === 'integer' ? Number.parseInt(value || '0', 10) : type === 'number' ? Number(value || 0) : value
  const knownSubtaskIds = useMemo(() => new Set(subtasks.map(item => item.id)), [subtasks])
  const unknownFixtureSubtasks = useMemo(() => kind === 'classifier' ? [...new Set(fixtures.flatMap(item => item.expectedSubtasks || []))].filter(id => !knownSubtaskIds.has(id)) : [], [fixtures, kind, knownSubtaskIds])

  const queueCheck = async (targetProgram: Program, targetVersionId: string, checkMode: 'compile' | 'preflight') => {
    let pending: PendingProgramAction | null = null
    try {
      const requestId = createClientUUID()
      pending = { action: 'verification', programId: String(targetProgram.id), versionId: targetVersionId, mode: checkMode, requestId }
      const result = checkMode === 'compile'
        ? await compileJudgeProgramVersion(problemId, targetProgram.id, targetVersionId, pending.requestId)
        : await preflightJudgeProgramVersion(problemId, targetProgram.id, targetVersionId, { fixtures, requestId: pending.requestId })
      if (!result.ok) { failOrWait(result.error, pending, '检查任务未创建，当前输入仍保留'); return }
      setVerification(result.data); setActionMessage('原版本已保存，检查任务已进入队列')
    } catch {
      if (pending) { setPendingAction(pending); setActionMessage('检查任务创建结果待确认，请读取原操作；不会再次排队') }
      else setActionMessage('原检查状态读取失败，本次没有创建检查任务')
    }
  }
  const createVersion = async () => {
    if (busy || draftLock.current || pendingAction) return
    const submitted = fingerprint, requestId = createClientUUID()
    let pending: PendingProgramAction = { action: method === 'dsl' ? 'spec' : 'version', id: requestId, fingerprint: submitted }
    draftLock.current = true; setBusy(true); setActionMessage('')
    try {
      let created: CreatedProgramVersion
      if (method === 'dsl') {
        let specId = savedSpec.current?.fingerprint === submitted ? savedSpec.current.id : null
        if (!specId) {
          let spec: unknown
          try { spec = JSON.parse(source) } catch { return toast.error('输入规则格式不正确，请检查后重试') }
          const saved = await createValidatorSpec(problemId, { spec, requestId })
          if (!saved.ok) { failOrWait(saved.error, pending, '输入规则未保存'); return }
          specId = saved.data.id; savedSpec.current = { id: specId, fingerprint: submitted }
        }
        pending = { action: 'materialize', id: specId, fingerprint: submitted }
        const materialized = await materializeValidatorSpec(problemId, specId)
        if (!materialized.ok) { failOrWait(materialized.error, pending, '程序版本未生成'); return }
        created = materialized.data
      } else {
        const payload = { requestId, name: name || catalog?.capabilities[kind]?.title, language, protocol, templateId: templateId || undefined, templateVersion: selectedTemplateVersion ?? undefined, source, fixtures, protocolConfig }
        if (program && program.kind === kind && program.name === payload.name) {
          const response = await createJudgeProgramVersion(problemId, program.id, payload)
          if (!response.ok) { failOrWait(response.error, pending, '程序版本未保存'); return }
          created = { program, version: response.data }
        } else {
          const response = await createJudgeProgram(problemId, { ...payload, kind })
          if (!response.ok) { failOrWait(response.error, pending, '程序版本未保存'); return }
          created = response.data
        }
      }
      versionFingerprint.current = submitted; baseline.current = submitted
      setProgram(created.program); setVersionId(String(created.version.id)); setVerification(null)
      await queueCheck(created.program, String(created.version.id), 'compile')
    } catch { setPendingAction(pending); setActionMessage('程序操作结果待确认，当前输入仍保留；请读取原操作') }
    finally { draftLock.current = false; setBusy(false) }
  }
  const runCheck = async (checkMode: 'compile' | 'preflight') => {
    if (!program || !versionId || busy || draftLock.current || pendingAction || fingerprint !== versionFingerprint.current) return
    draftLock.current = true; setBusy(true)
    try { await queueCheck(program, versionId, checkMode) }
    finally { draftLock.current = false; setBusy(false) }
  }
  const submitReview = async () => {
    if (!program || !versionId || busy || draftLock.current || pendingAction || fingerprint !== versionFingerprint.current) return
    draftLock.current = true; setBusy(true); setActionMessage('')
    try {
      const result = await submitJudgeProgramReview(problemId, program.id, versionId)
      if (!result.ok) { setActionMessage(result.error.userMessage || '提交审核失败'); return }
      setActionMessage('程序版本已提交审核，等待题目管理者处理')
      await onChanged().catch(() => {})
    } catch { setActionMessage('提交审核结果待确认，请重新读取审核状态') }
    finally { draftLock.current = false; setBusy(false) }
  }
  const activate = async () => {
    if (!program || !versionId || busy || draftLock.current || pendingAction || fingerprint !== versionFingerprint.current) return
    const pending: PendingProgramAction = { action: 'activation', programId: String(program.id), versionId }
    draftLock.current = true; setBusy(true)
    try {
      const result = await updateJudgeProgram(problemId, program.id, { currentVersionId: versionId })
      if (!result.ok) { failOrWait(result.error, pending, '激活未完成'); return }
      setActionMessage('评测程序已激活')
      try { await onChanged() } catch { setActionMessage('评测程序已激活，列表刷新失败；请重新读取'); return }
      onClose()
    } catch { setPendingAction(pending); setActionMessage('激活结果待确认，请读取原操作；不会重复激活') }
    finally { draftLock.current = false; setBusy(false) }
  }
  const canNext = step < 4
  const nextDisabled = step === 1 && !selectedTemplate && !blankChosen
  const footer = <div className={styles.footer}>
    <Button variant="outline" disabled={busy || Boolean(pendingAction) || !source.trim() || method === 'dsl'} onClick={saveDraft}>保存程序草稿</Button>
    <Button variant="secondary" disabled={busy || Boolean(pendingAction)} onClick={step ? () => setStep(value => value - 1) : onClose}><ChevronLeft size={16} />{step ? '上一步' : '取消'}</Button>
    {pendingAction ? <Button variant="outline" loading={busy} onClick={recoverAction}>读取原操作结果</Button> : canNext
      ? <Button variant="primary" disabled={busy || nextDisabled} onClick={() => setStep(value => value + 1)}>下一步<ChevronRight size={16} /></Button>
      : !versionId || fingerprint !== versionFingerprint.current
        ? <Button variant="primary" loading={busy} disabled={!source.trim() || !fixtures.length} onClick={createVersion}>保存版本并编译</Button>
        : verification?.status === 'completed' && verification.mode === 'compile'
          ? <Button variant="primary" loading={busy} disabled={unknownFixtureSubtasks.length > 0} onClick={() => runCheck('preflight')}>运行规则检查</Button>
          : verification?.status === 'completed' && verification.mode === 'preflight'
            ? canActivate ? <Button variant="primary" loading={busy} onClick={activate}>人工确认并激活</Button> : canSubmitReview ? <Button variant="primary" loading={busy} onClick={submitReview}>提交审核</Button> : <Button disabled>等待题目管理者审核</Button>
            : verification?.status === 'failed'
              ? <Button variant="primary" loading={busy} onClick={() => runCheck(verification.mode)}>重新验证原版本</Button>
              : !verification ? <Button variant="primary" loading={busy} onClick={() => runCheck('compile')}>编译已保存版本</Button> : <Button disabled>评测服务处理中…</Button>}
  </div>

  return <FormDialog isOpen={open} onClose={() => { if (!busy && !draftLock.current && !pendingAction) onClose() }} title="新增评测程序" description="选择示例 → 修改源码与验证样例 → 完成编译和规则检查 → 人工启用" size="xl" dirty={dirty} loading={busy} footer={footer}>
    {actionMessage && <p role="status">{actionMessage}</p>}
    {verificationReadError && <p role="alert">{verificationReadError}<Button variant="outline" onClick={() => setVerificationReload(value => value + 1)}>读取原检查状态</Button></p>}
    <ol className={styles.steps}>{STEPS.map((label, index) => <li key={label} data-active={step === index} data-done={step > index}><span>{index + 1}</span>{label}</li>)}</ol>

    {step === 0 && <div className={styles.kindGrid}>{Object.entries(catalog?.capabilities || {}).filter(([value]) => judgeMode === 'oi' || value !== 'classifier').map(([value, capability]) => <Button variant={kind === value ? 'primary' : 'outline'} className={styles.kindCard} key={value} disabled={busy || Boolean(pendingAction)} onClick={() => { if (value !== kind && dirty && !window.confirm('切换职责会替换当前未保存输入，确定继续吗？')) return; selectKind(value as Kind) }}><strong>{judgeProgramKindLabel(value)}</strong><span>{judgeProgramCopy(capability.description)}</span></Button>)}</div>}

    {step === 1 && <div className={styles.section}>
      <div className={styles.fixtureHeader}><div><h3>选择模板或空白开始</h3><p>模板会同时载入源码和验证样例；数据生成程序还会载入参数规则与预设方案。模板不会自动启用。</p></div></div>
      <div className={styles.templateGrid}>
        {templates.map(template => <article className={styles.templateCard} data-selected={templateId === template.id} key={template.id}>
          <div><strong>{judgeProgramCopy(template.title, judgeProgramKindLabel(template.kind))}</strong>{template.recommended && <span className={styles.recommended}>推荐</span>}</div>
          <p>{judgeProgramCopy(template.description)}</p>
          <span>{judgeProgramLanguageLabel(template.language)} · {judgeProgramProtocolLabel(template.protocol)} · {template.fixtureCount} 个验证样例{template.profileCount ? ` · ${template.profileCount} 个参数方案` : ''}</span>
          <div className={styles.actions}><Button variant="secondary" onClick={() => void previewTemplateById(template.id)}>预览完整示例</Button><Button variant="primary" onClick={() => chooseTemplate(template.id)}>使用此模板</Button></div>
        </article>)}
      </div>
      {previewTemplate && <section className={styles.templatePreview}>
        <div className={styles.fixtureHeader}><div><h3>{judgeProgramCopy(previewTemplate.title, judgeProgramKindLabel(previewTemplate.kind))} · 完整示例</h3><p>{judgeProgramCopy(previewTemplate.description)}</p></div><Button variant="primary" onClick={() => chooseTemplate(previewTemplate.id)}>使用此模板</Button></div>
        <strong>协议</strong><div className={styles.protocol}>{previewTemplate.protocolHelp.map(item => <span key={item}>{judgeProgramCopy(item)}</span>)}</div>
        <strong>{previewTemplate.language === 'validator-dsl' ? '输入规则' : '源码'}</strong><pre>{previewTemplate.source}</pre>
        {previewTemplate.protocolConfig && <><strong>参数规则与预设方案</strong><div className={styles.protocol}><span>可配置参数：{Object.keys(previewTemplate.protocolConfig.parameterSchema || {}).length} 项</span><span>预设参数方案：{previewTemplate.protocolConfig.profiles?.length || 0} 个</span></div></>}
        <strong>验证样例（{previewTemplate.examples.length}）</strong>{previewTemplate.examples.map(item => <code key={item.name}>{item.name} · {item.expectedSubtasks?.length ? `子任务 ${item.expectedSubtasks.join(', ')}` : item.expectedStdout !== undefined ? '校验标准输出' : item.expectedExitCode === 0 ? '应接受' : item.expectedExitCode ? '应拒绝' : '确定性联调'}</code>)}
        <strong>使用前必须修改</strong><ul>{previewTemplate.requiredChanges.map(item => <li key={item}>{item}</li>)}</ul>
      </section>}
      <section className={styles.blankStart}>
        <div><strong>不使用模板，空白开始</strong><span>适合已经准备好完整源码和验证样例的管理员。</span></div>
        <Select aria-label="空白程序语言" value={language} onChange={event => switchLanguage(event.target.value)}>{Object.keys(catalog?.capabilities[kind]?.languages || {}).map(value => <option value={value} key={value}>{judgeProgramLanguageLabel(value)}</option>)}</Select>
        <Button variant={blankChosen && !templateId ? 'primary' : 'outline'} onClick={startBlank}>选择空白编辑器</Button>
      </section>
      <div className={styles.protocol}><strong>{judgeProgramCopy(catalog?.capabilities[kind]?.description)}</strong>{catalog?.capabilities[kind]?.quickProtocol.map(item => <span key={item}>{judgeProgramCopy(item)}</span>)}</div>
    </div>}

    {step === 2 && <div className={styles.section}>
      {selectedTemplate && <aside className={styles.templateBanner}><strong>正在使用：{selectedTemplate.title} v{selectedTemplateVersion ?? selectedTemplate.version}</strong><span>这是教学示例，必须按当前题目修改。</span></aside>}
      <div className={styles.editorHeader}><div><strong>{method === 'dsl' ? '输入规则 示例（可修改）' : selectedTemplate ? '模板源码示例（可修改）' : '程序源码'}</strong><span>协议：{protocol} · 模板：{selectedTemplate ? selectedTemplate.title : '空白开始'}</span></div><div className={styles.actions}>{selectedTemplate && <Button variant="ghost" onClick={resetTemplate}><RotateCcw size={15} />恢复完整模板</Button>}<Button variant="ghost" onClick={() => setProtocolOpen(value => !value)}>查看协议</Button><label className={styles.upload}><Upload size={15} />上传源码<Input type="file" accept={method === 'dsl' ? '.json' : language === 'python3' ? '.py,.txt' : '.cpp,.cc,.cxx,.txt'} onChange={event => void upload(event.target.files?.[0])} /></label><Button variant="ghost" onClick={() => downloadSource(name, language, source)}><Download size={15} />下载</Button></div></div>
      {protocolOpen && <div className={styles.protocol}>{catalog?.capabilities[kind]?.quickProtocol.map(item => <span key={item}>{judgeProgramCopy(item)}</span>)}</div>}
      <label>程序名称<Input value={name} maxLength={80} onChange={event => setName(event.target.value)} placeholder={judgeProgramKindLabel(kind)} /></label>
      <label>{method === 'dsl' ? '输入规则 示例（可修改）' : '模板源码示例（可修改）'}<Textarea aria-label={method === 'dsl' ? '输入规则 示例（可修改）' : '模板源码示例（可修改）'} className={styles.editor} spellCheck={false} value={source} onChange={event => setSource(event.target.value)} placeholder="选择模板、上传源码或从空白开始" /></label>
      {kind === 'classifier' && <aside className={styles.subtasks}><strong>{subtasks.length ? `当前题目子任务：${subtasks.map(item => `${item.id}（${item.score ?? '—'} 分）`).join('、')}` : '当前题目子任务：尚未建立'}</strong>{subtasks.length ? subtasks.map(item => <span key={item.id}>子任务 {item.id}（{item.score ?? '—'} 分）{item.dependencies?.length ? ` · 依赖 ${item.dependencies.join(', ')}` : ''}</span>) : <span>当前题目尚未建立子任务。</span>}{unknownFixtureSubtasks.length > 0 && <p className={styles.blocker}>模板验证样例引用了当前题目不存在的子任务：{unknownFixtureSubtasks.join(', ')}。请在下一步修改，否则不能检查。</p>}</aside>}
      {kind === 'generator' && <div className={styles.profiles}><strong>预设参数方案（已随源码载入）</strong>{protocolConfig.profiles.map((item, index) => <div key={index}><Input value={item.id} onChange={event => setProtocolConfig(current => ({ ...current, profiles: current.profiles.map((profile, position) => position === index ? { ...profile, id: event.target.value } : profile) }))} placeholder="方案标识" /><Input value={item.label} onChange={event => setProtocolConfig(current => ({ ...current, profiles: current.profiles.map((profile, position) => position === index ? { ...profile, label: event.target.value } : profile) }))} placeholder="显示名称" /></div>)}</div>}
    </div>}

    {step === 3 && <div className={styles.section}>
      {kind === 'generator' && <section className={styles.parameterEditor}><div className={styles.fixtureHeader}><div><h3>参数规则</h3><p>参数会自动检查，随机种子由系统安全生成；模板中的参数规则与预设方案已完整载入。</p></div><Button variant="outline" onClick={addParameter}>添加参数</Button></div>{Object.entries(protocolConfig.parameterSchema).map(([key, rule]) => <article className={styles.parameter} key={key}><Input aria-label="参数名" defaultValue={key} onBlur={event => renameParameter(key, event.target.value.trim())} /><Select aria-label={`${key} 类型`} value={rule.type} onChange={event => setProtocolConfig(current => ({ ...current, parameterSchema: { ...current.parameterSchema, [key]: { ...rule, type: event.target.value as ParameterRule['type'] } } }))}><option value="integer">整数</option><option value="number">有限浮点数</option><option value="string">字符串</option><option value="boolean">布尔值</option></Select><Input aria-label={`${key} 默认值`} value={String(rule.default ?? '')} onChange={event => setProtocolConfig(current => ({ ...current, parameterSchema: { ...current.parameterSchema, [key]: { ...rule, default: parseParameterValue(event.target.value, rule.type) } } }))} placeholder="默认值" /><Button variant="ghost" onClick={() => setProtocolConfig(current => { const parameterSchema = { ...current.parameterSchema }; delete parameterSchema[key]; return { parameterSchema, profiles: current.profiles.map(profile => { const params = { ...profile.params }; delete params[key]; return { ...profile, params } }) } })}>删除</Button></article>)}</section>}
      <div className={styles.fixtureHeader}><div><h3>验证样例</h3><p>{kind === 'validator' ? '必须同时包含应通过与应拒绝输入。' : kind === 'classifier' ? '每条输入都要填写满足的全部子任务。' : kind === 'generator' ? '验证样例包含完整生成条件，用于检查数据生成、输入、答案和结果校验是否一致。' : '每条输入都应提供明确期望输出。'}</p></div><div className={styles.actions}>{selectedTemplate && <Button variant="secondary" onClick={restoreTemplateFixtures}><RotateCcw size={15} />恢复模板验证样例</Button>}<Button variant="outline" onClick={addFixture}>添加验证样例</Button></div></div>
      {unknownFixtureSubtasks.length > 0 && <p className={styles.blocker}>以下子任务不属于当前题目：{unknownFixtureSubtasks.join(', ')}。修改所有相关验证样例后才能运行规则检查。</p>}
      {fixtures.map((fixture, index) => <article className={styles.fixture} key={index}><div><div className={styles.fixtureName}><Input value={fixture.name} onChange={event => updateFixture(index, { name: event.target.value })} placeholder="验证样例名称" /><span>{selectedTemplate?.examples.some(item => JSON.stringify(item) === JSON.stringify(fixture)) ? '模板示例' : '自定义'}</span></div><Button variant="ghost" onClick={() => setFixtures(current => current.filter((_, position) => position !== index))}>删除</Button></div><Textarea rows={5} value={fixture.stdin} onChange={event => updateFixture(index, { stdin: event.target.value })} placeholder={kind === 'generator' ? '完整生成条件' : '完整标准输入'} />{kind === 'validator' && <Select value={fixture.expectedExitCode === 0 ? 'accept' : 'reject'} onChange={event => updateFixture(index, { expectedExitCode: event.target.value === 'accept' ? 0 : 1 })}><option value="accept">应接受</option><option value="reject">应拒绝</option></Select>}{kind === 'classifier' && <Input value={(fixture.expectedSubtasks || []).join(',')} onChange={event => updateFixture(index, { expectedSubtasks: event.target.value.split(',').map(Number).filter(Number.isInteger) })} placeholder="预期全部子任务，例如 1,2,3" />}{kind === 'standard' && <Textarea rows={3} value={fixture.expectedStdout || ''} onChange={event => updateFixture(index, { expectedStdout: event.target.value })} placeholder="期望标准输出" />}</article>)}
    </div>}

    {step === 4 && <div className={styles.section}><h3>验证与激活</h3><p>保存源码不会直接启用。系统会编译并运行全部验证样例，检查通过后仍需人工启用。</p>{unknownFixtureSubtasks.length > 0 && <p className={styles.blocker}>子任务判定程序的验证样例仍包含未知子任务：{unknownFixtureSubtasks.join(', ')}，运行规则检查已禁用。</p>}{!verification ? <div className={styles.pending}><AlertTriangle size={20} />尚未生成可检查的程序版本</div> : <div className={verification.status === 'completed' ? styles.success : verification.status === 'failed' ? styles.failure : styles.pending}>{verification.status === 'completed' ? <CheckCircle2 size={20} /> : <AlertTriangle size={20} />}<div><strong>{verification.mode === 'compile' ? '编译' : '运行规则检查'}：{judgeProgramVerificationStatusLabel(verification.status)}</strong>{verification.errorMessage && <p>检查未通过，请修改后重试。</p>}</div></div>}{Boolean(verification?.report?.warnings?.length) && <p className={styles.warning}>检查发现 {verification?.report?.warnings?.length} 项需要确认的内容。</p>}{verification?.report?.fixtures?.map(item => <article className={styles.report} key={item.name}><strong>{item.passed ? '✓' : '×'} {item.name}</strong><span>{item.passed ? '检查通过' : '检查未通过'} · {item.timeMs} ms · {item.memoryKb} KiB</span>{item.stderrPreview && <details><summary>诊断信息</summary><pre>{item.stderrPreview}</pre></details>}</article>)}</div>}
  </FormDialog>
}
