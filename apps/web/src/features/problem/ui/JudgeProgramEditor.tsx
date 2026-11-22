'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, Download, RotateCcw, Upload } from 'lucide-react'
import { useUnsavedChanges } from '@/components/navigation/UnsavedChangesProvider'
import { Button } from '@/components/ui/Button'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import { SubmissionCodeEditor } from '@/features/submission'
import { JudgeProgramProtocolConfigSchema } from '@oi-manager/contracts'
import type { JudgeProgram as Program, JudgeProgramDraft as Draft, JudgeProgramTemplateSummary, JudgeProgramVerification as Verification, JudgeProgramVersion } from '@oi-manager/contracts'
import { useToast } from '@/components/ui/Toast'
import { JUDGE_PROGRAM_CAPABILITIES } from '@oi-manager/shared'
import { ApiError } from '@/lib/apiClient'
import { createClientUUID } from '@/lib/uuid'
import styles from './JudgeProgramEditor.module.css'
import type { GeneratorProtocolConfig as ProtocolConfig, JudgeProgramFixture as Fixture, JudgeProgramKind as Kind, ParameterRule, ProgramTemplate } from '../model/judgeProgramTemplateTypes'
import { getJudgeProgramTemplate, listJudgeProgramTemplates } from '../api/judgeProgramTemplateApi'
import { judgeProgramCopy, judgeProgramKindLabel, judgeProgramLanguageLabel, judgeProgramVerificationStatusLabel } from '../model/judge-program-display'
import { compileJudgeProgramVersion, createJudgeProgram, createJudgeProgramVersion, createValidatorSpec, getJudgeProgramVerification, listJudgeProgramDrafts, listJudgePrograms, listValidatorSpecs, materializeValidatorSpec, preflightJudgeProgramVersion, saveJudgeProgramDraft, submitJudgeProgramReview, updateJudgeProgram } from '../api/judgeProgramApi'

type ProgramReference = Pick<Program, 'id' | 'kind' | 'name'>
export type JudgeProgramEditSeed = { program: ProgramReference; language: string; protocol: string; source: string; protocolConfig?: unknown }
type CreatedProgramVersion = { program: ProgramReference; version: JudgeProgramVersion }
type PendingProgramAction =
  | { action: 'draft'; kind: Kind; revision: number; fingerprint: string; dataFingerprint: string }
  | { action: 'version' | 'spec' | 'materialize'; id: string; fingerprint: string; codeFingerprint: string }
  | { action: 'verification'; programId: string; versionId: string; mode: 'compile' | 'preflight'; requestId: string; fingerprint: string }
  | { action: 'activation'; programId: string; versionId: string }
function programDraftFingerprint(value: Pick<Draft, 'kind' | 'name' | 'language' | 'protocol' | 'templateId' | 'templateVersion' | 'source' | 'fixtures' | 'protocolConfig'>) {
  const normalize = (item: unknown): unknown => Array.isArray(item) ? item.map(normalize) : item && typeof item === 'object' ? Object.fromEntries(Object.entries(item).sort(([left], [right]) => left.localeCompare(right)).map(([key, next]) => [key, normalize(next)])) : item
  const fixtures = value.fixtures.map((item, index) => [item.name || `Fixture ${index + 1}`, item.stdin || '', item.expectedExitCode ?? null, item.expectedStdout ?? null, item.expectedSubtasks ? [...item.expectedSubtasks].sort((left, right) => left - right) : null])
  return JSON.stringify([value.kind, value.name.trim(), value.language, value.protocol, value.templateId, value.templateVersion, value.source, fixtures, normalize(value.protocolConfig)])
}
const rejectedRequest = (error: ApiError) => error.kind === 'http' && error.status >= 400 && error.status < 500

const DEFAULT_CONFIG: ProtocolConfig = { profiles: [{ id: 'default', label: '默认', params: {} }], parameterSchema: {}, io: { inputFile: null, outputFile: null } }

function downloadFile(filename: string, content: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }))
  link.download = filename
  link.click()
  URL.revokeObjectURL(link.href)
}

function downloadSource(name: string, language: string, source: string) {
  const extension = language === 'python3' ? 'py' : language === 'validator-dsl' ? 'json' : ['c', 'c11'].includes(language) ? 'c' : 'cpp'
  downloadFile(`${name || 'program'}.${extension}`, source)
}

const cloneConfig = (value?: ProtocolConfig) => value ? JSON.parse(JSON.stringify(value)) as ProtocolConfig : DEFAULT_CONFIG
const cloneFixtures = (value: Fixture[]) => JSON.parse(JSON.stringify(value)) as Fixture[]

export function JudgeProgramEditor({ kind, onClose, problemId, subtasks, onChanged, canActivate = false, canSubmitReview = false, editSeed }: { kind: Kind; editSeed?: JudgeProgramEditSeed; onClose: () => void; problemId: string; subtasks: Array<{ id: number; score?: number; dependencies?: number[] }>; onChanged: () => Promise<void>; canActivate?: boolean; canSubmitReview?: boolean }) {
  const toast = useToast()
  const [name, setName] = useState(''), [language, setLanguage] = useState('cpp17'), [protocol, setProtocol] = useState('oj.standard/v1'), [templateId, setTemplateId] = useState(''), [source, setSource] = useState('')
  const [fixtures, setFixtures] = useState<Fixture[]>([])
  const [protocolConfig, setProtocolConfig] = useState<ProtocolConfig>(DEFAULT_CONFIG)
  const [confirmChange, setConfirmChange] = useState<{ message: string; apply: () => void } | null>(null)
  const [readingFiles, setReadingFiles] = useState(0)
  const [draft, setDraft] = useState<Draft | null>(null), [program, setProgram] = useState<ProgramReference | null>(null), [versionId, setVersionId] = useState(''), [verification, setVerification] = useState<Verification | null>(null)
  const [busy, setBusy] = useState(false), [previewLoading, setPreviewLoading] = useState(false)
  const [draftsReady, setDraftsReady] = useState(false)
  const [loadedTemplate, setLoadedTemplate] = useState<ProgramTemplate | null>(null), [previewTemplate, setPreviewTemplate] = useState<ProgramTemplate | null>(null)
  const [previewChoices, setPreviewChoices] = useState<JudgeProgramTemplateSummary[]>([])
  const [verificationReadError, setVerificationReadError] = useState('')
  const [verificationReload, setVerificationReload] = useState(0)
  const verificationId = verification?.id
  const verificationStatus = verification?.status
  const uploadInput = useRef<HTMLInputElement>(null)
  const versionCodeFingerprint = useRef('')
  const versionFingerprint = useRef('')
  const [pendingAction, setPendingAction] = useState<PendingProgramAction | null>(null)
  const [actionMessage, setActionMessage] = useState('')
  const savedSpec = useRef<{ id: string; fingerprint: string } | null>(null)
  const capability = JUDGE_PROGRAM_CAPABILITIES[kind]
  const languageOptions = Object.keys(capability.languages)
  const method = language === 'validator-dsl' ? 'dsl' : 'code'
  const selectedTemplate = loadedTemplate?.id === templateId ? loadedTemplate : null
  const selectedTemplateVersion = draft?.templateId === templateId ? draft.templateVersion : selectedTemplate?.version
  const initialEditSeed = useRef(editSeed)
  const initializationKey = useRef(''), readSequence = useRef(0), draftLock = useRef(false)
  const draftsByKind = useRef(new Map<Kind, Draft>())
  const baseline = useRef(''), templateSequence = useRef(0)
  const codeFingerprint = JSON.stringify([kind, name, language, protocol, templateId, source, protocolConfig])
  const fingerprint = JSON.stringify([kind, name, language, protocol, templateId, source, fixtures, protocolConfig])
  const currentFingerprint = useRef(fingerprint)
  currentFingerprint.current = fingerprint
  const dirty = Boolean(baseline.current) && fingerprint !== baseline.current
  useUnsavedChanges(`problem-program:${problemId}:${kind}`, dirty || busy || Boolean(pendingAction), fingerprint)

  const loadDraft = useCallback((next: Kind) => {
    const nextCapability = JUDGE_PROGRAM_CAPABILITIES[next]
    const seed = initialEditSeed.current
    const existing = draftsByKind.current.get(next)
    const defaultLanguage = next === 'validator' ? 'cpp17' : nextCapability.defaultLanguage
    const nextLanguage = existing?.language ?? seed?.language ?? defaultLanguage
    const nextName = existing?.name ?? seed?.program.name ?? ''
    const nextProtocol = existing?.protocol ?? seed?.protocol ?? nextCapability.languages[defaultLanguage]?.[0] ?? `oj.${next}/v1`
    const nextTemplateId = next === 'standard' ? '' : existing?.templateId ?? ''
    const nextSource = existing?.source ?? seed?.source ?? ''
    const nextFixtures = existing?.fixtures ?? []
    const parsedConfig = JudgeProgramProtocolConfigSchema.safeParse(seed?.protocolConfig)
    const nextConfig = existing?.protocolConfig ?? (parsedConfig.success ? parsedConfig.data : DEFAULT_CONFIG)
    baseline.current = JSON.stringify([next, nextName, nextLanguage, nextProtocol, nextTemplateId, nextSource, nextFixtures, nextConfig])
    templateSequence.current++
    setDraft(existing ?? null); setName(nextName); setLanguage(nextLanguage); setProtocol(nextProtocol)
    setTemplateId(nextTemplateId); setSource(nextSource); setFixtures(nextFixtures); setProtocolConfig(nextConfig)
    setLoadedTemplate(null); setPreviewTemplate(null); setPreviewLoading(false)
    setConfirmChange(null)
    setProgram(seed?.program.name === nextName ? seed.program : null); setVersionId(''); setVerification(null); setVerificationReadError(''); setActionMessage('')
  }, [])

  useEffect(() => {
    if (pendingAction || initializationKey.current === problemId) return
    initializationKey.current = problemId
    const generation = ++readSequence.current
    setBusy(true)
    setDraftsReady(false)
    draftsByKind.current.clear()
    loadDraft(kind)
    void listJudgeProgramDrafts(problemId).then(drafts => {
      if (generation !== readSequence.current) return
      draftsByKind.current = new Map(drafts.map(item => [item.kind, item]))
      loadDraft(kind)
      setDraftsReady(true)
    }).catch(() => {
      if (generation !== readSequence.current) return
      setActionMessage('草稿读取失败，请重新打开后编辑。')
    }).finally(() => { if (generation === readSequence.current) setBusy(false) })
  }, [problemId, kind, pendingAction, loadDraft])

  useEffect(() => () => {
    initializationKey.current = ''
    readSequence.current++
  }, [])

  const previewExample = async (exampleId?: string) => {
    const generation = ++templateSequence.current, opening = readSequence.current
    const stillCurrent = () => generation === templateSequence.current && opening === readSequence.current
    setPreviewLoading(true)
    try {
      const templates = exampleId ? previewChoices : (await listJudgeProgramTemplates()).templates
        .filter(template => template.kind === kind && template.language === language)
      if (!stillCurrent()) return
      const example = templates.find(item => item.id === (exampleId ?? templateId)) ?? templates.find(item => item.recommended) ?? templates[0]
      if (!example) { toast.error('当前语言暂无示例'); return }
      const result = await getJudgeProgramTemplate(example.id)
      if (stillCurrent()) {
        setPreviewChoices(templates)
        setPreviewTemplate(result)
      }
    } catch {
      if (stillCurrent()) toast.error('示例加载失败')
    } finally {
      if (stillCurrent()) setPreviewLoading(false)
    }
  }

  const failOrWait = (error: ApiError, pending: PendingProgramAction, message: string) => {
    if (rejectedRequest(error)) { setActionMessage(error.userMessage || message); return }
    setPendingAction(pending); setActionMessage('操作结果尚未确认，当前输入已保留。请读取原操作，不要重复执行。')
  }
  const saveDraft = async () => {
    if (busy || draftLock.current || pendingAction || !source.trim() || method === 'dsl') return
    const submitted = fingerprint, revision = draftsByKind.current.get(kind)?.revision ?? 0
    const payload = { kind, name: name || judgeProgramKindLabel(kind), language, protocol, templateId: templateId || null, templateVersion: selectedTemplateVersion ?? null, source, fixtures, protocolConfig }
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
        const materializedVersionId = pending.action === 'materialize'
          ? (await listValidatorSpecs(problemId)).find(item => item.id === pending.id)?.programVersionId
          : undefined
        const programs = await listJudgePrograms(problemId)
        const original = programs.flatMap(item => item.versions.map(version => ({ program: item, version }))).find(({ version }) => {
          if (pending.action === 'materialize') return String(version.id) === materializedVersionId
          const metadata = version.runtimeMetadata
          return metadata && typeof metadata === 'object' && 'creationRequestId' in metadata && metadata.creationRequestId === pending.id
        })
        if (!original) { setActionMessage('原程序版本尚未找到，请稍后再次读取；不会重复创建'); return }
        setProgram(original.program); setVersionId(String(original.version.id))
        versionCodeFingerprint.current = pending.codeFingerprint
        versionFingerprint.current = pending.fingerprint; baseline.current = pending.fingerprint
        const checks = await getJudgeProgramVerification(problemId, original.program.id, original.version.id)
        setVerification(checks.find(item => item.mode === 'preflight') || checks.find(item => item.mode === 'compile') || null)
      } else if (pending.action === 'verification') {
        const original = (await getJudgeProgramVerification(problemId, pending.programId, pending.versionId, pending.requestId)).find(item => String(item.id) === pending.requestId && item.mode === pending.mode)
        if (!original) { setActionMessage('原检查任务尚未找到，请稍后再次读取；不会重新排队'); return }
        setVerification(original)
        if (pending.mode === 'preflight') {
          versionFingerprint.current = pending.fingerprint
          baseline.current = pending.fingerprint
        }
      } else if (pending.action === 'activation') {
        const original = (await listJudgePrograms(problemId)).find(item => String(item.id) === pending.programId)
        if (!original || original.currentVersionId !== pending.versionId) { setActionMessage('尚未确认该版本已激活，请继续核对原程序；不会重复执行'); return }
        setProgram(original)
      }
      initializationKey.current = problemId
      setPendingAction(null); setActionMessage('原操作结果已确认；当前新增修改仍保留')
    } catch { setActionMessage('原操作暂时无法读取，结果继续待确认；不会重新提交') }
    finally { draftLock.current = false; setBusy(false) }
  }
  useEffect(() => {
    if (!program || !versionId || !verificationId || !['queued', 'running'].includes(verificationStatus || '')) return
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
  }, [program, versionId, verificationId, verificationStatus, problemId, onChanged, verificationReload])

  const switchLanguage = (next: string) => {
    const nextProtocol = capability.languages[next as keyof typeof capability.languages]?.[0]
    if (language === next || !nextProtocol) return
    templateSequence.current++
    setLanguage(next)
    setProtocol(nextProtocol)
    setTemplateId(''); setLoadedTemplate(null); setPreviewTemplate(null); setPreviewLoading(false)
  }

  const confirmReplacement = (replacement: boolean, message: string, apply: () => void) => {
    if (replacement) setConfirmChange({ message, apply })
    else apply()
  }

  const applyExample = (example: ProgramTemplate) => {
    if (example.kind !== kind || example.language !== language) return
    confirmReplacement(Boolean(source.trim() || fixtures.length), '载入示例并替换当前内容？', () => {
      setTemplateId(example.id); setProtocol(example.protocol); setName(example.title)
      setSource(example.source); setFixtures(cloneFixtures(example.examples)); setProtocolConfig(cloneConfig(example.protocolConfig))
      setLoadedTemplate(example); setPreviewTemplate(null)
    })
  }

  const restoreTemplateFixtures = () => {
    if (!selectedTemplate) return
    confirmReplacement(JSON.stringify(fixtures) !== JSON.stringify(selectedTemplate.examples), '用模板示例替换当前验证样例？', () => {
      setFixtures(cloneFixtures(selectedTemplate.examples))
    })
  }

  const upload = (file?: File) => {
    if (!file) return
    if (file.size > 256 * 1024) return toast.error('源码最大 256 KiB')
    const extension = file.name.split('.').pop()?.toLowerCase()
    const detected = extension === 'py' ? 'python3' : extension === 'json' ? 'validator-dsl'
      : extension === 'c' ? (language === 'c11' ? 'c11' : 'c')
      : ['cpp', 'cc', 'cxx'].includes(extension || '') ? (language.startsWith('cpp') ? language : 'cpp17') : undefined
    if ((detected && !languageOptions.includes(detected)) || (!detected && extension !== 'txt')) return toast.error('此类评测程序不支持该文件格式')
    confirmReplacement(Boolean(source.trim()), '用上传文件替换当前源码？', async () => {
      setReadingFiles(count => count + 1)
      try {
        const content = await file.text()
        if (detected) switchLanguage(detected)
        setSource(content)
      } catch {
        toast.error('源码读取失败')
      } finally {
        setReadingFiles(count => count - 1)
      }
    })
  }

  const updateFixture = (index: number, changes: Partial<Fixture>) => setFixtures(current => current.map((item, position) => position === index ? { ...item, ...changes } : item))
  const addFixture = () => setFixtures(current => [...current, { name: `验证样例 ${current.length + 1}`, stdin: '', ...(kind === 'standard' ? { expectedStdout: '' } : kind === 'validator' ? { expectedExitCode: 0 } : kind === 'classifier' ? { expectedSubtasks: [] } : {}) }])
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
      return { ...current, profiles, parameterSchema }
    })
  }
  const parseParameterValue = (value: string, type: ParameterRule['type']): string | number | boolean => type === 'boolean' ? value === 'true' : type === 'integer' ? Number.parseInt(value || '0', 10) : type === 'number' ? Number(value || 0) : value
  const knownSubtaskIds = useMemo(() => new Set(subtasks.map(item => item.id)), [subtasks])
  const unknownFixtureSubtasks = kind === 'classifier'
    ? [...new Set(fixtures.flatMap(item => item.expectedSubtasks || []))].filter(id => !knownSubtaskIds.has(id))
    : []
  const validatorFixturesReady = fixtures.some(item => item.expectedExitCode === 0)
    && fixtures.some(item => item.expectedExitCode !== undefined && item.expectedExitCode !== 0)
  const preflightReady = fixtures.length > 0 && unknownFixtureSubtasks.length === 0
    && (kind !== 'validator' || validatorFixturesReady)
  const currentVersion = Boolean(versionId) && (fingerprint === versionFingerprint.current
    || (codeFingerprint === versionCodeFingerprint.current
      && !(verification?.mode === 'preflight' && verification.status === 'completed')))

  const queueCheck = async (targetProgram: ProgramReference, targetVersionId: string, checkMode: 'compile' | 'preflight') => {
    let pending: PendingProgramAction | null = null
    try {
      const requestId = createClientUUID()
      pending = { action: 'verification', programId: String(targetProgram.id), versionId: targetVersionId, mode: checkMode, requestId, fingerprint }
      const result = checkMode === 'compile'
        ? await compileJudgeProgramVersion(problemId, targetProgram.id, targetVersionId, pending.requestId)
        : await preflightJudgeProgramVersion(problemId, targetProgram.id, targetVersionId, { fixtures, requestId: pending.requestId })
      if (!result.ok) { failOrWait(result.error, pending, '检查任务未创建，当前输入仍保留'); return }
      if (checkMode === 'preflight') {
        versionFingerprint.current = pending.fingerprint
        baseline.current = pending.fingerprint
      }
      setVerification(result.data); setActionMessage('')
    } catch {
      if (pending) { setPendingAction(pending); setActionMessage('检查任务创建结果待确认，请读取原操作；不会再次排队') }
      else setActionMessage('原检查状态读取失败，本次没有创建检查任务')
    }
  }
  const createVersion = async () => {
    if (busy || draftLock.current || pendingAction) return
    const submitted = fingerprint, requestId = createClientUUID()
    let pending: PendingProgramAction = { action: method === 'dsl' ? 'spec' : 'version', id: requestId, fingerprint: submitted, codeFingerprint }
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
        pending = { action: 'materialize', id: specId, fingerprint: submitted, codeFingerprint }
        const materialized = await materializeValidatorSpec(problemId, specId)
        if (!materialized.ok) { failOrWait(materialized.error, pending, '程序版本未生成'); return }
        created = materialized.data
      } else {
        const payload = { requestId, name: name || judgeProgramKindLabel(kind), language, protocol, templateId: templateId || undefined, templateVersion: selectedTemplateVersion ?? undefined, source, fixtures, protocolConfig }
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
      versionCodeFingerprint.current = codeFingerprint
      versionFingerprint.current = submitted; baseline.current = submitted
      setProgram(created.program); setVersionId(String(created.version.id)); setVerification(null)
      await queueCheck(created.program, String(created.version.id), 'compile')
    } catch { setPendingAction(pending); setActionMessage('程序操作结果待确认，当前输入仍保留；请读取原操作') }
    finally { draftLock.current = false; setBusy(false) }
  }
  const runCheck = async (checkMode: 'compile' | 'preflight') => {
    if (!program || !currentVersion || busy || draftLock.current || pendingAction || (checkMode === 'preflight' && !preflightReady)) return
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
  const locked = busy || readingFiles > 0 || Boolean(pendingAction)
  const editorDisabled = locked || !draftsReady || Boolean(confirmChange)
  const footer = <div className={styles.footer}>
    <Button variant="secondary" disabled={locked || Boolean(confirmChange)} onClick={() => confirmReplacement(dirty, '放弃未保存的修改？', onClose)}>取消编辑</Button>
    {method === 'code' && <Button variant="outline" disabled={editorDisabled || !source.trim()} onClick={saveDraft}>保存草稿</Button>}
    {pendingAction ? <Button variant="outline" loading={busy} onClick={recoverAction}>读取原操作结果</Button>
      : !currentVersion ? <Button variant="primary" loading={busy} disabled={editorDisabled || !languageOptions.includes(language) || !source.trim()} onClick={createVersion}>保存并编译</Button>
        : verification?.status === 'completed' && verification.mode === 'compile'
          ? <Button variant="primary" loading={busy} disabled={editorDisabled || !preflightReady} onClick={() => runCheck('preflight')}>运行规则检查</Button>
          : verification?.status === 'completed' && verification.mode === 'preflight'
            ? canActivate ? <Button variant="primary" loading={busy} disabled={editorDisabled} onClick={activate}>确认并启用</Button> : canSubmitReview ? <Button variant="primary" loading={busy} disabled={editorDisabled} onClick={submitReview}>提交审核</Button> : null
            : verification?.status === 'failed'
              ? <Button variant="primary" loading={busy} disabled={editorDisabled || (verification.mode === 'preflight' && !preflightReady)} onClick={() => runCheck(verification.mode)}>重新验证原版本</Button>
              : !verification ? <Button variant="primary" loading={busy} disabled={editorDisabled} onClick={() => runCheck('compile')}>编译已保存版本</Button> : null}
  </div>

  return <section className={styles.editorPanel} aria-label={judgeProgramKindLabel(kind) + "编辑"}>
    <fieldset className={styles.section} disabled={editorDisabled}>
      <div className={styles.programFields} data-standard={kind === 'standard'}>
        <label>语言<Select aria-label="语言" value={language} onChange={event => switchLanguage(event.target.value)}>
          {!languageOptions.includes(language) && <option value={language}>当前语言不可用</option>}
          {languageOptions.map(value => <option value={value} key={value}>{judgeProgramLanguageLabel(value)}</option>)}
        </Select></label>
        {kind !== 'standard' && <label>名称<Input value={name} maxLength={80} onChange={event => setName(event.target.value)} placeholder={judgeProgramKindLabel(kind)} /></label>}
      </div>
      <div className={styles.editorSection}>
        <div className={styles.editorHeader}>
          <strong>{method === 'dsl' ? '输入规则' : '源码'}</strong>
          <div className={styles.actions}>
            {kind !== 'standard' && <Button variant="ghost" loading={previewLoading} aria-expanded={Boolean(previewTemplate)} onClick={() => {
              if (previewTemplate) setPreviewTemplate(null)
              else void previewExample()
            }}>{previewTemplate ? '收起模板' : kind === 'validator' ? '查看模板' : '查看示例'}</Button>}
            <Button variant="ghost" icon={<Upload size={16} />} onClick={() => uploadInput.current?.click()}>{kind === 'generator' ? '上传生成器源码（.cpp / .py）' : '上传文件'}</Button>
            <input ref={uploadInput} hidden type="file" aria-label="上传程序文件" accept={kind === 'standard' ? ".c,.cpp,.cc,.cxx,.py,.txt" : ".json,.py,.cpp,.cc,.cxx,.txt"} onChange={event => {
              void upload(event.target.files?.[0])
              event.target.value = ''
            }} />
            {source.trim() && <Button variant="ghost" icon={<Download size={16} />} onClick={() => downloadSource(name, language, source)}>下载源码</Button>}
          </div>
        </div>
        {method === 'dsl'
          ? <Textarea aria-label="输入规则" className={styles.ruleEditor} spellCheck={false} value={source} onChange={event => setSource(event.target.value)} />
          : <SubmissionCodeEditor ariaLabel="程序源码" value={source} onChange={setSource} language={language} readOnly={editorDisabled} minHeight={360} />}
      </div>
      {kind === 'validator' && <section className={styles.protocolGuide} aria-label="输入检查程序说明">
        <strong>输入检查程序怎么写</strong>
        <ul>
          <li>程序从 stdin 读取一个完整测试点的输入。</li>
          <li>输入合法时返回 0，输入不合法时返回非 0。</li>
          <li>只检查输入格式和题目约束，不计算答案，也不读取输出文件。</li>
          <li>需要示例时点击上方“查看模板”，选择语言后可以直接载入。</li>
        </ul>
      </section>}
      {previewTemplate && <section className={styles.templatePreview} aria-label="程序示例">
        <div className={styles.fixtureHeader}>
          {kind === 'generator' && previewChoices.length > 1
            ? <Select aria-label="选择生成程序示例" value={previewTemplate.id} disabled={previewLoading}
                onChange={event => void previewExample(event.target.value)}>
                {previewChoices.map(item => <option key={item.id} value={item.id}>{judgeProgramCopy(item.title)}</option>)}
              </Select>
            : <strong>{judgeProgramCopy(previewTemplate.title)}</strong>}
          <Button variant="outline" disabled={previewLoading} onClick={() => applyExample(previewTemplate)}>载入示例</Button>
        </div>
        {kind === 'generator' ? <>
          <p>{judgeProgramCopy(previewTemplate.description)}</p>
          <details><summary>查看源码</summary><pre>{previewTemplate.source}</pre></details>
        </> : <pre>{previewTemplate.source}</pre>}
        {kind === 'validator' && <section className={styles.protocolGuide} aria-label="运行规则">
          <strong>运行规则</strong>
          <ul>{previewTemplate.protocolHelp.map(item => <li key={item}>{judgeProgramCopy(item)}</li>)}</ul>
        </section>}
        <details>
          <summary>{kind === 'validator' ? '验证样例' : '运行规则与验证样例'}</summary>
          {kind !== 'validator' && <ul>{previewTemplate.protocolHelp.map(item => <li key={item}>{judgeProgramCopy(item)}</li>)}</ul>}
          {previewTemplate.examples.map(item => <div className={styles.exampleFixture} key={item.name}>
            <strong>{judgeProgramCopy(item.name)}</strong>
            <pre>{item.stdin}</pre>
            {item.expectedStdout !== undefined ? <pre aria-label="期望输出">{item.expectedStdout}</pre>
              : item.expectedSubtasks?.length ? <span>期望子任务 {item.expectedSubtasks.join(', ')}</span>
              : item.expectedExitCode !== undefined && <span>预期结果：{item.expectedExitCode === 0 ? 'exit 0（输入合法）' : '非 0（输入不合法）'}</span>}
          </div>)}
          {previewTemplate.protocolConfig && (Object.keys(previewTemplate.protocolConfig.parameterSchema).length > 0
            ? <p>包含 {Object.keys(previewTemplate.protocolConfig.parameterSchema).length} 项参数规则、{previewTemplate.protocolConfig.profiles.length} 个预设方案。</p>
            : <p>此模板不需要参数，系统只提供随机种子和测试点编号。</p>)}
          {previewTemplate.requiredChanges.length > 0 && <ul>{previewTemplate.requiredChanges.map(item => <li key={item}>{judgeProgramCopy(item)}</li>)}</ul>}
          <Button variant="secondary" icon={<Download size={16} />} onClick={() =>
            downloadFile(`${judgeProgramKindLabel(kind)}-示例.json`, JSON.stringify(previewTemplate, null, 2))
          }>下载完整示例</Button>
        </details>
      </section>}
      {kind === 'standard' && <section className={styles.ioSettings} aria-label="标准程序输入输出">
        <div className={styles.ioGrid}>
          <label>输入文件<Select aria-label="输入文件" value={protocolConfig.io?.inputFile ? 'file' : 'stdin'} onChange={event => setProtocolConfig(current => ({ ...current, io: { inputFile: event.target.value === 'file' ? current.io?.inputFile || 'input.in' : null, outputFile: current.io?.outputFile || null } }))}>
            <option value="stdin">stdin</option><option value="file">文件名</option>
          </Select></label>
          {protocolConfig.io?.inputFile && <label>输入文件名<Input aria-label="输入文件名" value={protocolConfig.io.inputFile} maxLength={128} placeholder="例如 input.in" onChange={event => setProtocolConfig(current => ({ ...current, io: { inputFile: event.target.value, outputFile: current.io?.outputFile || null } }))} /></label>}
          <label>输出文件<Select aria-label="输出文件" value={protocolConfig.io?.outputFile ? 'file' : 'stdout'} onChange={event => setProtocolConfig(current => ({ ...current, io: { inputFile: current.io?.inputFile || null, outputFile: event.target.value === 'file' ? current.io?.outputFile || 'output.out' : null } }))}>
            <option value="stdout">stdout</option><option value="file">文件名</option>
          </Select></label>
          {protocolConfig.io?.outputFile && <label>输出文件名<Input aria-label="输出文件名" value={protocolConfig.io.outputFile} maxLength={128} placeholder="例如 output.out" onChange={event => setProtocolConfig(current => ({ ...current, io: { inputFile: current.io?.inputFile || null, outputFile: event.target.value } }))} /></label>}
        </div>
        <p className={styles.hint}>stdin 是标准输入，stdout 是标准输出。未选择文件时使用它们。</p>
      </section>}
      <details className={styles.options}>
        <summary>{kind === 'standard' ? '输入与预期输出' : '验证样例'}{fixtures.length ? `（${fixtures.length}）` : ''}{kind === 'generator' ? '与生成参数' : ''}</summary>
        <div className={styles.sectionBody}>
          {kind === 'classifier' && <p>当前子任务 {subtasks.map(item => `${item.id}（${item.score ?? '—'} 分）`).join('、') || '尚未配置'}</p>}
          {kind === 'generator' && (Object.keys(protocolConfig.parameterSchema).length > 0 || protocolConfig.profiles.some(item => Object.keys(item.params).length > 0)) && <div className={styles.profiles}><strong>预设参数方案</strong>{protocolConfig.profiles.map((item, index) => <div key={index}>
            <Input aria-label="方案标识" value={item.id} onChange={event => setProtocolConfig(current => ({ ...current, profiles: current.profiles.map((profile, position) => position === index ? { ...profile, id: event.target.value } : profile) }))} placeholder="方案标识" />
            <Input aria-label="方案名称" value={item.label} onChange={event => setProtocolConfig(current => ({ ...current, profiles: current.profiles.map((profile, position) => position === index ? { ...profile, label: event.target.value } : profile) }))} placeholder="方案名称" />
          </div>)}</div>}
          {kind === 'generator' && (Object.keys(protocolConfig.parameterSchema).length > 0 || protocolConfig.profiles.some(item => Object.keys(item.params).length > 0)) && <section className={styles.parameterEditor}><div className={styles.fixtureHeader}><div><h3>参数规则</h3><p>参数按规则检查，随机种子由系统生成。</p></div><Button variant="outline" onClick={addParameter}>添加参数</Button></div>{Object.entries(protocolConfig.parameterSchema).map(([key, rule]) => <article className={styles.parameter} key={key}><Input aria-label="参数名" defaultValue={key} onBlur={event => renameParameter(key, event.target.value.trim())} /><Select aria-label={`${key} 类型`} value={rule.type} onChange={event => setProtocolConfig(current => ({ ...current, parameterSchema: { ...current.parameterSchema, [key]: { ...rule, type: event.target.value as ParameterRule['type'] } } }))}><option value="integer">整数</option><option value="number">有限浮点数</option><option value="string">字符串</option><option value="boolean">布尔值</option></Select><Input aria-label={`${key} 默认值`} value={String(rule.default ?? '')} onChange={event => setProtocolConfig(current => ({ ...current, parameterSchema: { ...current.parameterSchema, [key]: { ...rule, default: parseParameterValue(event.target.value, rule.type) } } }))} placeholder="默认值" /><Button variant="ghost" onClick={() => setProtocolConfig(current => { const parameterSchema = { ...current.parameterSchema }; delete parameterSchema[key]; return { ...current, parameterSchema, profiles: current.profiles.map(profile => { const params = { ...profile.params }; delete params[key]; return { ...profile, params } }) } })}>删除</Button></article>)}</section>}
          <div className={styles.fixtureHeader}><div>{kind !== 'standard' && <p>{kind === 'validator' ? '必须同时包含应通过与应拒绝输入。' : kind === 'classifier' ? '每条输入都要填写满足的全部子任务。' : kind === 'generator' ? (Object.keys(protocolConfig.parameterSchema).length ? '验证样例包含生成条件。' : '系统只提供随机种子，验证样例用于检查生成结果。') : ''}</p>}</div><div className={styles.actions}>{selectedTemplate && <Button variant="secondary" onClick={restoreTemplateFixtures}><RotateCcw size={15} />恢复模板验证样例</Button>}<Button variant="outline" onClick={addFixture}>添加验证样例</Button></div></div>
          {fixtures.map((fixture, index) => kind === 'standard' ? <article className={styles.fixture} key={index}>
            <div><strong>{fixture.name}</strong><Button variant="ghost" onClick={() => setFixtures(current => current.filter((_, position) => position !== index))}>删除</Button></div>
            <div className={styles.standardPair}>
              <label>输入<Textarea rows={3} value={fixture.stdin} onChange={event => updateFixture(index, { stdin: event.target.value })} /></label>
              <label>预期输出<Textarea rows={3} value={fixture.expectedStdout ?? ''} onChange={event => updateFixture(index, { expectedStdout: event.target.value })} /></label>
            </div>
          </article> : <article className={styles.fixture} key={index}><div><div className={styles.fixtureName}><Input value={fixture.name} onChange={event => updateFixture(index, { name: event.target.value })} placeholder="验证样例名称" />{selectedTemplate?.examples.some(item => JSON.stringify(item) === JSON.stringify(fixture)) && <span>模板示例</span>}</div><Button variant="ghost" onClick={() => setFixtures(current => current.filter((_, position) => position !== index))}>删除</Button></div><Textarea rows={5} value={fixture.stdin} onChange={event => updateFixture(index, { stdin: event.target.value })} placeholder={kind === 'generator' ? '完整生成条件' : '完整标准输入'} />
          {kind === 'validator' && <Select value={fixture.expectedExitCode === 0 ? 'accept' : 'reject'} onChange={event => updateFixture(index, { expectedExitCode: event.target.value === 'accept' ? 0 : 1 })}><option value="accept">应接受</option><option value="reject">应拒绝</option></Select>}{kind === 'classifier' && <Input value={(fixture.expectedSubtasks || []).join(',')} onChange={event => updateFixture(index, { expectedSubtasks: event.target.value.split(',').map(Number).filter(Number.isInteger) })} placeholder="预期全部子任务，例如 1,2,3" />}</article>)}
        </div>
      </details>

      {kind === 'standard' && verification?.status === 'completed' && verification.mode === 'compile' && !fixtures.length && <p className={styles.hint}>运行检查需要一组输入和预期输出。</p>}
      {kind === 'validator' && currentVersion && verification?.status === 'completed' && verification.mode === 'compile' && !validatorFixturesReady &&
        <p className={styles.hint}>运行检查前，请在验证样例中各添加一条应接受和应拒绝的输入。</p>}
      {(kind === 'generator' || kind === 'classifier') && currentVersion && verification?.mode === 'compile' && verification.status === 'completed' && !fixtures.length &&
        <p className={styles.hint}>运行检查前，请添加验证样例。</p>}
      {!!unknownFixtureSubtasks.length && <p className={styles.blocker}>以下子任务不属于当前题目：{unknownFixtureSubtasks.join(', ')}。请修改对应的验证样例。</p>}
    </fieldset>
    {actionMessage && <p role="status">{actionMessage}</p>}
    {verificationReadError && <p role="alert">{verificationReadError}<Button variant="outline" onClick={() => setVerificationReload(value => value + 1)}>读取原检查状态</Button></p>}
    {currentVersion && verification && <section className={styles.sectionBody} aria-label="检查结果">
      <div role="status" className={verification.status === 'completed' ? styles.success : verification.status === 'failed' ? styles.failure : styles.pending}>
        {verification.status === 'completed' ? <CheckCircle2 size={20} /> : <AlertTriangle size={20} />}
        <strong>{verification.mode === 'compile' ? '编译' : '运行规则检查'} · {judgeProgramVerificationStatusLabel(verification.status)}</strong>
      </div>
      {!!verification.report?.warnings?.length && <p className={styles.warning}>有 {verification.report.warnings.length} 项需要确认。</p>}
      {verification.report?.fixtures?.map(item => <article className={styles.report} key={item.name}>
        <strong>{item.name} · {item.passed ? '通过' : '未通过'}</strong>
        <span>{item.timeMs} ms · {item.memoryKb} KiB</span>
        {item.stderrPreview && <details><summary>诊断信息</summary><pre>{item.stderrPreview}</pre></details>}
      </article>)}
    </section>}
    {confirmChange && <div className={styles.confirmChange} role="group" aria-label={confirmChange.message}>
      <span>{confirmChange.message}</span>
      <Button autoFocus variant="secondary" onClick={() => setConfirmChange(null)}>返回编辑</Button>
      <Button variant="primary" onClick={() => { setConfirmChange(null); confirmChange.apply() }}>确认</Button>
    </div>}
    {footer}
  </section>
}
