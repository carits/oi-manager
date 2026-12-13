'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, Circle, Settings, XCircle } from 'lucide-react'
import type { ProblemContributionReadiness, WorkspaceSummary } from '@oi-manager/contracts'
import { Button } from '@/components/ui/Button'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { useToast } from '@/components/ui/Toast'
import { useUnsavedChanges } from '@/components/navigation/UnsavedChangesProvider'
import { ContributionTasks, getMyContributionTask } from '@/features/contribution'
import { SubmissionCodeEditor, SubmissionIoFields, type SubmissionIoValue } from '@/features/submission'
import { listWorkspaces } from '@/features/workspace'
import { ApiError } from '@/lib/apiClient'
import { publicErrorMessage } from '@/lib/humanErrors'
import { getLanguageLabel } from '@/lib/judge-constants'
import { createClientUUID } from '@/lib/uuid'
import {
  contributeProblemCandidateData,
  contributeProblemCandidateGenerator,
  createProblemHackAttempt,
  getProblemContributionReadiness,
} from '../api/problemContributionApi'
import type { ProblemManagementSection } from '../model/problemManagementRouting'
import styles from './ProblemHackPanel.module.css'

type ManagementTarget = { section: ProblemManagementSection; focus?: string }
type InputChoice = 'data' | 'cpp17' | 'python3'

const READINESS_TARGET: Record<string, ManagementTarget> = {
  CONTRIBUTION_DISABLED: { section: 'contributions' },
  TESTDATA_NOT_READY: { section: 'testdata', focus: 'import' },
  CHECKER_NOT_READY: { section: 'judge', focus: 'checker' },
  CONTRIBUTION_NOT_AVAILABLE: { section: 'publish', focus: 'checks' },
  STD_NOT_ACTIVE: { section: 'judge', focus: 'standard' },
  VALIDATOR_NOT_ACTIVE: { section: 'judge', focus: 'validator' },
  CLASSIFIER_NOT_ACTIVE: { section: 'judge', focus: 'classifier' },
  WRONG_CORPUS_REQUIRED: { section: 'publish', focus: 'checks' },
  WRONG_CORPUS_NOT_READY: { section: 'publish', focus: 'checks' },
  WRONG_CORPUS_INSUFFICIENT_FOR_AUTO_SELECTION: { section: 'publish', focus: 'checks' },
  HACK_ASSET_SELECTION_REQUIRED: { section: 'contributions' },
}

const READINESS_MESSAGE: Record<string, string> = {
  CONTRIBUTION_DISABLED: '当前题目尚未开放数据贡献与 Hack，请由题目维护者启用高级能力。',
  TESTDATA_NOT_READY: '题目测试数据尚未就绪，暂不能提交贡献。',
  CHECKER_NOT_READY: '题目答案检查方式尚未就绪，暂不能提交贡献。',
  CONTRIBUTION_NOT_AVAILABLE: '当前题目状态或权限暂不支持提交数据贡献。',
  STD_NOT_ACTIVE: '当前题目尚未启用标准程序（STD），暂不能自动验证新数据。',
  VALIDATOR_NOT_ACTIVE: '当前题目尚未启用输入检查程序（Validator），暂不能校验新输入。',
  WRONG_CORPUS_REQUIRED: '系统正在准备质量评估基准，请稍后再试。',
  CLASSIFIER_NOT_ACTIVE: '子任务分组程序尚未启用，提交后将等待进一步处理。',
  WRONG_CORPUS_NOT_READY: '质量评估样本正在积累中，提交后需等待评估采用。',
  WRONG_CORPUS_INSUFFICIENT_FOR_AUTO_SELECTION: '部分子任务处于观察阶段，提交后暂不会自动采用。',
  HACK_ASSET_SELECTION_REQUIRED: '评测程序版本已更新，请由维护者在贡献管理中重新确认设置。',
}

const readinessMessage = (code: string) => READINESS_MESSAGE[code] || '当前提交条件尚未满足，请稍后重试。'

export function ProblemHackPanel({
  problemId,
  accountId,
  acceptedCount,
  languages,
  mode: _mode,
  hackEnabled,
  onConfigureAssets,
}: {
  problemId: string
  accountId: string
  acceptedCount: number
  languages: string[]
  mode: 'acm' | 'oi'
  hackEnabled: boolean
  onConfigureAssets?: (target: ManagementTarget) => void
}) {
  const toast = useToast()
  const [intent, setIntent] = useState<'contribution' | 'hack'>('contribution')
  const [choice, setChoice] = useState<InputChoice>('data')
  const [inputs, setInputs] = useState<Record<string, string>>({})
  const [hackSource, setHackSource] = useState('')
  const [hackLanguage, setHackLanguage] = useState(languages[0] || '')
  const [hackIo, setHackIo] = useState<SubmissionIoValue>({ inputFilename: null, outputFilename: null })
  const [contributionOrganizationId, setContributionOrganizationId] = useState('')
  const [organizationWorkspaces, setOrganizationWorkspaces] = useState<WorkspaceSummary[]>([])
  const [workspaceLoadError, setWorkspaceLoadError] = useState('')

  const [readiness, setReadiness] = useState<ProblemContributionReadiness | null>(null)
  const [checkingReadiness, setCheckingReadiness] = useState(true)
  const [readinessLoadError, setReadinessLoadError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submissionMessage, setSubmissionMessage] = useState('')
  const [unknownSubmission, setUnknownSubmission] = useState(false)
  const [taskRefreshKey, setTaskRefreshKey] = useState(0)

  const inputSnapshot = useRef({ inputs, hackSource })
  inputSnapshot.current = { inputs, hackSource }
  const inputKey = `${intent}:${choice}`
  const candidate = inputs[inputKey] || ''
  const setCandidate = (value: string) => setInputs(current => ({ ...current, [inputKey]: value }))

  const requestSequence = useRef(0)
  const submitLock = useRef(false)
  const originalSubmission = useRef<{ kind: 'contribution' | 'hack'; id: string } | null>(null)
  const invalidateRequestSequence = useCallback(() => { requestSequence.current++ }, [])

  useUnsavedChanges(
    `problem-contribution:${problemId}`,
    Object.values(inputs).some(value => Boolean(value.trim())) || Boolean(hackSource.trim()),
    JSON.stringify([inputs, hackSource, hackLanguage, hackIo]),
  )

  const load = useCallback(async () => {
    const sequence = ++requestSequence.current
    setCheckingReadiness(true)
    setReadinessLoadError('')
    setWorkspaceLoadError('')

    const [readinessResult, workspaceResult] = await Promise.allSettled([
      getProblemContributionReadiness(problemId),
      listWorkspaces(),
    ])
    if (sequence !== requestSequence.current) return
    setCheckingReadiness(false)

    if (
      readinessResult.status === 'rejected'
      && readinessResult.reason instanceof ApiError
      && [401, 403, 404].includes(readinessResult.reason.status)
    ) {
      setReadiness(null)
      setReadinessLoadError('当前身份不能访问该题目的数据贡献功能')
      return
    }

    if (readinessResult.status === 'fulfilled') {
      setReadiness(readinessResult.value)
    } else {
      setReadiness(null)
      setReadinessLoadError(publicErrorMessage(readinessResult.reason, '贡献条件读取失败，请重试'))
    }

    const workspaces = workspaceResult.status === 'fulfilled' ? workspaceResult.value.workspaces : []
    setOrganizationWorkspaces(workspaces.filter(item => item.type === 'organization'))
    if (workspaceResult.status === 'rejected') {
      setWorkspaceLoadError('学校列表暂时无法加载，仍可作为个人贡献提交')
    }
  }, [problemId])

  useEffect(() => {
    void load()
    return invalidateRequestSequence
  }, [load, invalidateRequestSequence])

  const readFile = async (file: File | undefined, target: 'candidate' | 'hack', limit: number) => {
    if (!file) return
    if (file.size > limit) {
      toast.error(`文件不能超过 ${limit >= 16 * 1024 * 1024 ? '16 MiB' : '256 KiB'}`)
      return
    }
    const key = inputKey
    const before = target === 'hack' ? inputSnapshot.current.hackSource : inputSnapshot.current.inputs[key] || ''
    try {
      const text = await file.text()
      const current = target === 'hack' ? inputSnapshot.current.hackSource : inputSnapshot.current.inputs[key] || ''
      if (current !== before) {
        toast.error('读取文件期间输入已修改，当前内容已保留；请重新选择文件')
        return
      }
      if (target === 'hack') setHackSource(text)
      else setInputs(prev => ({ ...prev, [key]: text }))
    } catch {
      toast.error('文件读取失败，当前输入已保留')
    }
  }

  const handleSubmissionFailure = (error: ApiError, kind: 'contribution' | 'hack', id: string) => {
    if (error.kind === 'http' && error.status >= 400 && error.status < 500) {
      setSubmissionMessage(publicErrorMessage(error, '提交未通过，输入已保留'))
    } else {
      originalSubmission.current = { kind, id }
      setUnknownSubmission(true)
      setSubmissionMessage('提交结果尚未确认，输入已保留。请点击「读取原提交结果」，避免重复提交。')
    }
  }

  const recoverSubmission = async () => {
    const original = originalSubmission.current
    if (!original || submitLock.current) return
    setSubmitting(true)
    submitLock.current = true
    try {
      await getMyContributionTask(original.kind === 'hack' ? 'hack' : 'generation', original.id)
      setUnknownSubmission(false)
      originalSubmission.current = null
      setSubmissionMessage('已找到原提交任务，请在下方「我的贡献记录」查看处理状态。')
      setTaskRefreshKey(value => value + 1)
    } catch {
      setSubmissionMessage('暂未查到原提交任务；可能网络请求尚未到达服务器，输入已保留。')
    } finally {
      setSubmitting(false)
      submitLock.current = false
    }
  }

  const submitContribution = async () => {
    if (submitLock.current || unknownSubmission || checkingReadiness || !readiness?.canContribute) return
    if (!candidate.trim()) {
      toast.error('请填写测试输入或生成器代码')
      return
    }
    const requestId = createClientUUID()
    const submitted = candidate
    const key = inputKey
    submitLock.current = true
    setSubmitting(true)
    try {
      const attribution = contributionOrganizationId ? { contributionOrganizationId } : {}
      const result = choice === 'data'
        ? await contributeProblemCandidateData(problemId, {
            requestId,
            name: '用户贡献',
            inputData: submitted,
            ...attribution,
          })
        : await contributeProblemCandidateGenerator(problemId, {
            requestId,
            language: choice,
            source: submitted,
            ...attribution,
            manifest: {
              apiVersion: 'oj.generator/v1',
              protocol: 'oj.generator/v1',
              language: choice,
              entry: choice === 'python3' ? 'main.py' : 'main.cpp',
              parameterSchema: {},
              profiles: [{ id: 'default', label: '默认', params: {} }],
            },
          })
      if (!result.ok) {
        handleSubmissionFailure(result.error, 'contribution', requestId)
        return
      }
      setSubmissionMessage('数据贡献任务已创建；系统将自动执行合法性验证与价值评估，正式采用后自动结算贡献值。')
      setInputs(current => (current[key] === submitted ? { ...current, [key]: '' } : current))
      setTaskRefreshKey(value => value + 1)
    } catch {
      originalSubmission.current = { kind: 'contribution', id: requestId }
      setUnknownSubmission(true)
      setSubmissionMessage('提交结果尚未确认，输入已保留。请点击「读取原提交结果」核对。')
    } finally {
      setSubmitting(false)
      submitLock.current = false
    }
  }

  const submitHack = async () => {
    if (submitLock.current || unknownSubmission || checkingReadiness || !readiness?.canHack) return
    if (!candidate.trim() || !hackSource.trim()) {
      toast.error('请完整提供测试输入和被 Hack 程序源码')
      return
    }
    const requestId = createClientUUID()
    const submitted = candidate
    const source = hackSource
    const key = inputKey
    submitLock.current = true
    setSubmitting(true)
    try {
      const result = await createProblemHackAttempt(problemId, {
        requestId,
        inputMode: choice === 'data' ? 'data' : 'generator',
        inputData: choice === 'data' ? submitted : undefined,
        generatorSource: choice === 'data' ? undefined : submitted,
        generatorLanguage: choice === 'data' ? undefined : choice,
        hackSource: source,
        hackLanguage,
        inputFilename: hackIo.inputFilename || null,
        outputFilename: hackIo.outputFilename || null,
        contributionOrganizationId: contributionOrganizationId || null,
      })
      if (!result.ok) {
        handleSubmissionFailure(result.error, 'hack', requestId)
        return
      }
      setSubmissionMessage('Hack 已加入评测队列；技术有效验证通过后将进入候选质量评估，合入正式评测数据后结算贡献值。')
      setInputs(current => (current[key] === submitted ? { ...current, [key]: '' } : current))
      setHackSource(current => (current === source ? '' : current))
      setTaskRefreshKey(value => value + 1)
    } catch {
      originalSubmission.current = { kind: 'hack', id: requestId }
      setUnknownSubmission(true)
      setSubmissionMessage('提交结果尚未确认，输入已保留。请点击「读取原提交结果」核对。')
    } finally {
      setSubmitting(false)
      submitLock.current = false
    }
  }

  const canSubmitCurrentIntent = readiness
    ? (intent === 'hack' ? readiness.canHack : readiness.canContribute)
    : false

  const disabledReason = readinessLoadError
    || (!readiness && checkingReadiness ? '正在核对题目贡献条件…' : '')
    || (readiness && !canSubmitCurrentIntent && readiness.blockers[0] ? readinessMessage(readiness.blockers[0].code) : '')
    || (!candidate.trim() ? '请先提供测试输入数据' : '')
    || (intent === 'hack' && !hackSource.trim() ? '请提供需要验证的被 Hack 程序源码' : '')

  return (
    <div className={styles.root}>
      <header className={styles.hero}>
        <div className={styles.heroMain}>
          <h2 className={styles.title}>为这道题贡献测试数据</h2>
          <p className={styles.description}>
            提交的数据经校验与评估后才会纳入候选，不会直接修改正式测试集。
          </p>
        </div>
        <div className={styles.heroActions}>
          {hackEnabled && acceptedCount > 0 && (
            <StatusBadge variant="info">累计有效 Hack {acceptedCount}</StatusBadge>
          )}
          {readiness?.canManage && onConfigureAssets && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              icon={<Settings size={14} aria-hidden="true" />}
              onClick={() => onConfigureAssets({ section: 'contributions' })}
            >
              前往本题贡献管理
            </Button>
          )}
        </div>
      </header>

      <div
        role="tablist"
        aria-label="选择贡献方式"
        className={hackEnabled ? styles.entryGrid : `${styles.entryGrid} ${styles.entryGridSingle}`}
      >
        <Button
          type="button"
          role="tab"
          variant="ghost"
          aria-selected={intent === 'contribution'}
          className={intent === 'contribution' ? `${styles.entryCard} ${styles.entryCardActive}` : styles.entryCard}
          onClick={() => setIntent('contribution')}
        >
          <span className={styles.entryHeader}>
            <strong className={styles.entryTitle}>普通数据贡献</strong>
            <StatusBadge variant="info">推荐</StatusBadge>
          </span>
          <span className={styles.entryDesc}>提供新的测试输入，系统自动验证合法性并评估数据价值。</span>
          <span className={styles.entryAudience}>适合：所有具备贡献权限的用户</span>
        </Button>

        {hackEnabled && (
          <Button
            type="button"
            role="tab"
            variant="ghost"
            aria-selected={intent === 'hack'}
            className={intent === 'hack' ? `${styles.entryCard} ${styles.entryCardActive}` : styles.entryCard}
            onClick={() => setIntent('hack')}
          >
            <span className={styles.entryHeader}>
              <strong className={styles.entryTitle}>Hack 反例</strong>
              <StatusBadge variant="neutral">进阶</StatusBadge>
            </span>
            <span className={styles.entryDesc}>提供测试输入和被 Hack 的程序，证明该数据能够发现程序错误。</span>
            <span className={styles.entryAudience}>适合：有一定编程能力的用户</span>
          </Button>
        )}
      </div>

      {(submissionMessage || unknownSubmission) && (
        <div className={styles.statusBanner} role="status">
          <span>{submissionMessage}</span>
          {unknownSubmission && (
            <Button type="button" variant="outline" size="sm" loading={submitting} onClick={() => void recoverSubmission()}>
              读取原提交结果
            </Button>
          )}
        </div>
      )}

      {!readiness && (
        <section
          className={readinessLoadError ? styles.blocked : styles.statusBanner}
          aria-label="题目贡献条件"
          role={readinessLoadError ? 'alert' : 'status'}
        >
          {readinessLoadError ? <XCircle size={20} aria-hidden="true" /> : <Circle size={18} aria-hidden="true" />}
          <div className={styles.blockedBody}>
            <h3 className={styles.blockedTitle}>
              {readinessLoadError ? '题目贡献状态暂时不可用' : '正在核对题目贡献条件…'}
            </h3>
            {readinessLoadError && (
              <>
                <p className={styles.blockedText}>{readinessLoadError}</p>
                <div>
                  <Button size="sm" variant="outline" loading={checkingReadiness} onClick={() => void load()}>
                    重新加载
                  </Button>
                </div>
              </>
            )}
          </div>
        </section>
      )}

      {readiness && !canSubmitCurrentIntent && (
        <section className={styles.blocked} aria-label="当前不可提交原因">
          <XCircle size={20} aria-hidden="true" />
          <div className={styles.blockedBody}>
            <h3 className={styles.blockedTitle}>
              {intent === 'hack' ? '当前暂不能发起 Hack' : '当前暂不能提交数据贡献'}
            </h3>
            {readiness.blockers.map(item => (
              <div key={item.code}>
                <p className={styles.blockedText}>{readinessMessage(item.code)}</p>
                {readiness.canManage && onConfigureAssets && READINESS_TARGET[item.code] && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onConfigureAssets(READINESS_TARGET[item.code])}
                  >
                    前往配置
                  </Button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {readiness && canSubmitCurrentIntent && (
        <div className={styles.formCard}>
          {readiness.warnings.map(item => (
            <div className={styles.notice} key={item.code}>
              <AlertTriangle size={16} aria-hidden="true" />
              <span>{readinessMessage(item.code)}</span>
            </div>
          ))}

          {workspaceLoadError && (
            <div className={styles.notice} role="alert">
              <AlertTriangle size={16} aria-hidden="true" />
              <span>{workspaceLoadError}</span>
            </div>
          )}

          <div className={styles.stepBlock}>
            <div className={styles.stepHeader}>
              <h3 className={styles.stepTitle}>
                {intent === 'hack' ? '第一步：提供测试输入' : '测试输入'}
              </h3>
              <div className={styles.modeBar}>
                <Button
                  type="button"
                  size="sm"
                  variant={choice === 'data' ? 'primary' : 'outline'}
                  aria-pressed={choice === 'data'}
                  onClick={() => setChoice('data')}
                >
                  直接输入数据（默认）
                </Button>
              </div>
            </div>

            <details className={styles.generatorDetails} open={choice !== 'data' ? true : undefined}>
              <summary>使用生成器（高级方式，支持 C++17 / Python3）</summary>
              <div className={styles.generatorChoices} role="radiogroup" aria-label="生成程序语言">
                {([
                  ['cpp17', 'C++17 生成器'],
                  ['python3', 'Python3 生成器'],
                ] as const).map(([value, title]) => (
                  <Button
                    key={value}
                    type="button"
                    size="sm"
                    variant={choice === value ? 'primary' : 'outline'}
                    role="radio"
                    aria-checked={choice === value}
                    onClick={() => setChoice(value)}
                  >
                    {title}
                  </Button>
                ))}
              </div>
              {choice !== 'data' && (
                <p className={styles.generatorHint}>
                  生成器在隔离环境中接收随机种子与参数并输出一份完整测试输入；相同参数重复运行输出必须完全一致。
                </p>
              )}
            </details>

            <div className={styles.field}>
              <div className={styles.labelRow}>
                <label htmlFor={`contribution-input-${problemId}`} className={styles.label}>
                  {choice === 'data' ? '测试输入内容' : `${choice === 'cpp17' ? 'C++17' : 'Python3'} 生成器源码`}
                </label>
                <label className={styles.fileUploadLabel}>
                  <span>{choice === 'data' ? '或上传 .in 文件' : '或上传源码文件'}</span>
                  <Input
                    type="file"
                    aria-label={choice === 'data' ? '上传测试输入文件' : '上传生成器源码文件'}
                    accept={
                      choice === 'data'
                        ? '.in,.txt,text/plain'
                        : choice === 'cpp17'
                          ? '.cpp,.cc,.cxx,text/plain'
                          : '.py,text/plain'
                    }
                    onChange={event => {
                      void readFile(
                        event.target.files?.[0],
                        'candidate',
                        choice === 'data' ? 16 * 1024 * 1024 : 256 * 1024,
                      )
                      event.target.value = ''
                    }}
                  />
                </label>
              </div>
              <Textarea
                id={`contribution-input-${problemId}`}
                className={styles.textarea}
                spellCheck={false}
                value={candidate}
                onChange={event => setCandidate(event.target.value)}
                placeholder={
                  choice === 'data'
                    ? '请输入完整测试输入数据，例如：\n3 5\n1 2 3'
                    : '请输入生成器源码，运行后输出一组完整测试输入…'
                }
              />
            </div>
          </div>

          {intent === 'hack' && hackEnabled && (
            <>
              <div className={styles.stepBlock}>
                <div className={styles.stepHeader}>
                  <h3 className={styles.stepTitle}>第二步：提供被 Hack 程序</h3>
                </div>
                <div className={styles.languageRow}>
                  <div className={styles.field}>
                    <label htmlFor={`hack-language-${problemId}`} className={styles.label}>程序语言</label>
                    <Select
                      id={`hack-language-${problemId}`}
                      value={hackLanguage}
                      disabled={languages.length === 0}
                      onChange={event => setHackLanguage(event.target.value)}
                    >
                      {languages.length === 0 ? (
                        <option value="">题目没有可用的本地评测语言</option>
                      ) : (
                        languages.map(language => (
                          <option key={language} value={language}>{getLanguageLabel(language)}</option>
                        ))
                      )}
                    </Select>
                  </div>
                  <label className={styles.fileUploadLabel}>
                    <span>上传被 Hack 源码</span>
                    <Input
                      type="file"
                      aria-label="上传被 Hack 程序源码"
                      accept=".c,.cc,.cpp,.cxx,.py,text/plain"
                      onChange={event => {
                        void readFile(event.target.files?.[0], 'hack', 256 * 1024)
                        event.target.value = ''
                      }}
                    />
                  </label>
                </div>

                <div className={styles.field}>
                  <span className={styles.label}>程序源码</span>
                  <SubmissionCodeEditor
                    value={hackSource}
                    onChange={setHackSource}
                    language={hackLanguage}
                    draftKey={`${accountId}:hack:${problemId}`}
                    minHeight={280}
                  />
                </div>
              </div>

              <div className={styles.stepBlock}>
                <div className={styles.stepHeader}>
                  <h3 className={styles.stepTitle}>第三步：输入输出设置</h3>
                </div>
                <SubmissionIoFields value={hackIo} onChange={setHackIo} />
              </div>
            </>
          )}

          {organizationWorkspaces.length > 0 && (
            <div className={styles.attribution}>
              <label htmlFor={`contribution-organization-${problemId}`}>
                <strong>贡献归属（可选）</strong>
                <span>默认为个人贡献；选择校园用于贡献归属统计。</span>
              </label>
              <Select
                id={`contribution-organization-${problemId}`}
                value={contributionOrganizationId}
                onChange={event => setContributionOrganizationId(event.target.value)}
              >
                <option value="">个人贡献</option>
                {organizationWorkspaces.map(item => (
                  <option key={item.organizationId} value={item.organizationId}>
                    代表：{item.organizationName || '所属学校'}
                  </option>
                ))}
              </Select>
            </div>
          )}

          <div className={styles.submitArea}>
            <div className={styles.disabledReason}>{disabledReason}</div>
            <div className={styles.submitRow}>
              {intent === 'contribution' ? (
                <Button
                  type="button"
                  variant="primary"
                  loading={submitting}
                  disabled={
                    submitting
                    || checkingReadiness
                    || unknownSubmission
                    || !readiness.canContribute
                    || !candidate.trim()
                  }
                  onClick={() => void submitContribution()}
                >
                  {submitting ? '正在提交…' : '贡献候选数据'}
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="primary"
                  loading={submitting}
                  disabled={
                    submitting
                    || checkingReadiness
                    || unknownSubmission
                    || !readiness.canHack
                    || !candidate.trim()
                    || !hackSource.trim()
                    || !hackLanguage
                    || hackIo.inputFilename === ''
                    || hackIo.outputFilename === ''
                  }
                  onClick={() => void submitHack()}
                >
                  {submitting ? '正在提交…' : '发起 Hack'}
                </Button>
              )}
            </div>
          </div>
        </div>
      )}

      <section className={styles.myHistorySection} aria-label="我的贡献记录">
        <div className={styles.sectionHeader}>
          <h3 className={styles.historyTitle}>我的贡献记录</h3>
        </div>
        <ContributionTasks
          key={accountId}
          active={!checkingReadiness}
          problemId={problemId}
          refreshKey={taskRefreshKey}
          showSummary
        />
      </section>
    </div>
  )
}
