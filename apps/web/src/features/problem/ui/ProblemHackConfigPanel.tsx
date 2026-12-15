'use client'

import { useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import Link from 'next/link'
import { Input, Select } from '@/components/ui/FormControls'
import { Button } from '@/components/ui/Button'
import { useUnsavedChanges } from '@/components/navigation/UnsavedChangesProvider'
import styles from './ProblemHackConfigPanel.module.css'
import { getProblemHackConfig, saveProblemHackConfig } from '../api/problemHackConfigApi'
import { listJudgePrograms } from '../api/judgeProgramApi'
import { problemManagementHref } from '../model/problemManagementRouting'
import type { ProblemHackConfig } from '@oi-manager/contracts'

type VersionChoice = { id: string; kind: string; label: string }
const fingerprint = (config: ProblemHackConfig) => JSON.stringify({ enabled: config.enabled, standardProgramVersionId: config.standardProgramVersionId || null, validatorProgramVersionId: config.validatorProgramVersionId || null, classifierProgramVersionId: config.classifierProgramVersionId || null })

export function ProblemHackConfigPanel({ problemId, judgeMode, problemType, active = true }: { problemId: string; judgeMode: 'acm' | 'oi'; problemType: string; active?: boolean }) {
  const pathname = usePathname()
  const [config, setConfig] = useState<ProblemHackConfig | null>(null)
  const configRef = useRef(config)
  configRef.current = config
  const baseline = useRef('')
  const [versions, setVersions] = useState<VersionChoice[]>([])
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [revision, setRevision] = useState(0)
  const initialized = useRef(false)
  const saveLock = useRef(false)
  const [pendingSnapshot, setPendingSnapshot] = useState<ProblemHackConfig | null>(null)
  const dirty = Boolean(config && fingerprint(config) !== baseline.current)
  useUnsavedChanges(`problem-hack-config:${problemId}`, dirty || Boolean(pendingSnapshot), config ? fingerprint(config) : '')

  useEffect(() => {
    if (!active) return
    let live = true
    setLoading(true)
    Promise.all([getProblemHackConfig(problemId), listJudgePrograms(problemId)]).then(([current, catalog]) => {
      if (!live) return
      const replacing = !initialized.current
      if (replacing) { setConfig(current); baseline.current = fingerprint(current); initialized.current = true }
      setVersions(catalog.flatMap(program => program.versions.filter(version => String(version.id) === program.currentVersionId && version.lifecycleStatus === 'active').map(version => ({ id: String(version.id), kind: program.kind, label: `${program.name} · 第 ${version.versionNumber} 版` }))))
      setError(!replacing && configRef.current && current.revision !== configRef.current.revision ? '反例设置已发生变化，当前输入保留；请核对后重新读取再应用。' : '')
    }).catch(() => { if (live) setError('反例设置或程序版本读取失败，不能应用。请重试。') }).finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [problemId, active, revision, judgeMode])

  const save = async () => {
    if (!config || error || saving || saveLock.current || pendingSnapshot) return
    const snapshot = { ...config }
    saveLock.current = true; setSaving(true)
    setMessage('')
    try {
      const result = await saveProblemHackConfig(problemId, {
        enabled: snapshot.enabled, expectedRevision: snapshot.revision,
        standardSource: snapshot.standardProgramVersionId ? '' : snapshot.standardSource,
        validatorSource: snapshot.validatorProgramVersionId ? '' : snapshot.validatorSource,
        classifierSource: snapshot.classifierProgramVersionId ? '' : snapshot.classifierSource,
        standardProgramVersionId: snapshot.standardProgramVersionId || null,
        validatorProgramVersionId: snapshot.validatorProgramVersionId || null,
        classifierProgramVersionId: snapshot.classifierProgramVersionId || null,
      })
      if (!result.ok) {
        const rejected = result.error.kind === 'http' && result.error.status >= 400 && result.error.status < 500
        if (!rejected) setPendingSnapshot(snapshot)
        setMessage(rejected ? result.error.userMessage || '应用未生效，修改已保留' : '应用结果待确认，修改已保留；请读取原设置，不要重复应用')
        return
      }
      baseline.current = fingerprint(snapshot)
      if (configRef.current && fingerprint(configRef.current) === fingerprint(snapshot)) setConfig(result.data)
      else setConfig(current => current && { ...current, revision: result.data.revision })
      setMessage(snapshot.enabled ? '反例贡献设置已启用' : '反例贡献设置已保存')
    } catch { setPendingSnapshot(snapshot); setMessage('应用结果待确认，修改已保留；请核对当前反例设置') }
    finally { saveLock.current = false; setSaving(false) }
  }
  const readOriginal = async () => {
    const original = pendingSnapshot
    if (!original || saveLock.current) return
    saveLock.current = true; setSaving(true)
    try {
      const current = await getProblemHackConfig(problemId)
      if (current.revision !== original.revision + 1 || fingerprint(current) !== fingerprint(original)) {
        setMessage('当前设置尚不能确认本次更新，输入继续保留；没有重复应用')
        return
      }
      baseline.current = fingerprint(original)
      setConfig(input => input && { ...input, revision: current.revision })
      setPendingSnapshot(null); setError(''); setMessage('本次反例设置已保存，后续新增修改仍保留')
    } catch { setMessage('设置读取失败，输入仍保留；没有重复应用') }
    finally { saveLock.current = false; setSaving(false) }
  }
  const reloadSettings = () => {
    if (saving || pendingSnapshot) return
    if (dirty && !window.confirm('放弃尚未应用的反例设置，并读取当前设置？')) return
    initialized.current = false; setRevision(value => value + 1)
  }
  const hackable = ['default', 'standard'].includes(problemType)
  const workspace = pathname.split('/problems/')[0]
  if (!config) return <div className={styles.intro}>{loading ? '正在读取反例设置…' : error || '反例设置未读取'}{error && <Button variant="outline" onClick={() => setRevision(value => value + 1)}>重新读取</Button>}</div>
  const controls: Array<{ kind: string; title: string; key: 'standardProgramVersionId' | 'validatorProgramVersionId' | 'classifierProgramVersionId'; source: string }> = [
    { kind: 'standard', title: '标准答案程序', key: 'standardProgramVersionId', source: config.standardSource },
    { kind: 'validator', title: '输入检查程序', key: 'validatorProgramVersionId', source: config.validatorSource },
    ...(judgeMode === 'oi' ? [{ kind: 'classifier', title: '子任务判定程序', key: 'classifierProgramVersionId' as const, source: config.classifierSource }] : []),
  ]
  return <section className={styles.panel} aria-label="反例贡献设置">
    <div className={styles.switchRow}><strong>反例贡献</strong><label><Input type="checkbox" checked={config.enabled} disabled={!hackable || Boolean(error)} onChange={event => setConfig(current => current && { ...current, enabled: event.target.checked })} />允许提交反例</label></div>
    {error && <p role="alert">{error}<Button variant="outline" onClick={() => setRevision(value => value + 1)}>重新读取</Button></p>}
    <div className={styles.sourceGrid}>{controls.map(control => <div key={control.kind}><label>{control.title}<Select value={config[control.key] || ''} onChange={event => setConfig(current => current && { ...current, [control.key]: event.target.value || null })}><option value="">{control.source ? '沿用现有只读程序' : '请选择已启用版本'}</option>{versions.filter(version => version.kind === control.kind).map(version => <option key={version.id} value={version.id}>{version.label}</option>)}{config[control.key] && !versions.some(version => version.id === config[control.key]) && <option value={config[control.key]!}>原版本已停用，请重新选择</option>}</Select></label>
      <Link prefetch={false} href={problemManagementHref(workspace, problemId, { section: 'testdata', focus: control.kind })}>编辑{control.title}</Link>
      {!config[control.key] && control.source && <details><summary>查看现有程序（只读）</summary><pre>{control.source}</pre></details>}</div>)}</div>
    {!hackable && <p>该题型不支持反例贡献。</p>}
    <div className={styles.footer}><Button variant="primary" disabled={!dirty || Boolean(error) || saving || Boolean(pendingSnapshot)} onClick={save}>{saving ? '正在应用…' : '应用反例设置'}</Button></div>
    <Button variant="outline" disabled={saving || Boolean(pendingSnapshot)} onClick={reloadSettings}>读取当前设置</Button>
    {message && <p role="status">{message}{pendingSnapshot && <Button variant="outline" disabled={saving} onClick={readOriginal}>核对原设置更新</Button>}</p>}
  </section>
}
