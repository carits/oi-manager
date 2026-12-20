'use client'

import { useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import Link from 'next/link'
import { Switch, Select } from '@/components/ui/FormControls'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { Button } from '@/components/ui/Button'
import { ConfirmDialog } from '@/components/ui/Dialogs'
import { useUnsavedChanges } from '@/components/navigation/UnsavedChangesProvider'
import styles from './ProblemHackConfigPanel.module.css'
import { getProblemHackConfig, saveProblemHackConfig } from '../api/problemHackConfigApi'
import { listJudgePrograms } from '../api/judgeProgramApi'
import { activeProgramChoices, onlyUnboundChoice, type ProgramChoice } from '../model/hackProgramChoices'
import { problemManagementHref } from '../model/problemManagementRouting'
import type { ProblemContributionReadiness, ProblemHackConfig } from '@oi-manager/contracts'

type AssetStatus = 'none' | 'draft' | 'verifying' | 'failed' | 'ready' | 'active'

const ASSET_LABEL: Record<AssetStatus, string> = {
  none: '未配置',
  draft: '草稿',
  verifying: '验证中',
  failed: '验证失败',
  ready: '待启用',
  active: '已启用',
}

type Props = {
  problemId: string
  judgeMode: 'acm' | 'oi'
  problemType: string
  active?: boolean
  readiness?: ProblemContributionReadiness | null
  refreshKey?: number
  onSaved?: () => void
}

const fingerprint = (config: ProblemHackConfig) => JSON.stringify({ enabled: config.enabled, standardProgramVersionId: config.standardProgramVersionId || null, validatorProgramVersionId: config.validatorProgramVersionId || null, classifierProgramVersionId: config.classifierProgramVersionId || null })

function readSettings(problemId: string) {
  return Promise.all([
    getProblemHackConfig(problemId),
    activeProgramChoices((page, id) => listJudgePrograms(problemId, page, id === undefined ? undefined : String(id))),
  ])
}

export function ProblemHackConfigPanel({ problemId, judgeMode, problemType, active = true, readiness, refreshKey, onSaved }: Props) {
  const pathname = usePathname()
  const [config, setConfig] = useState<ProblemHackConfig | null>(null)
  const configRef = useRef(config)
  configRef.current = config
  const baseline = useRef('')
  const [versions, setVersions] = useState<ProgramChoice[]>([])
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [revision, setRevision] = useState(0)
  const saved = useRef<ProblemHackConfig | null>(null)
  const [changing, setChanging] = useState<string | null>(null)
  const saveLock = useRef(false)
  const [pendingSnapshot, setPendingSnapshot] = useState<ProblemHackConfig | null>(null)
  const [confirmReload, setConfirmReload] = useState(false)
  const dirty = Boolean(config && fingerprint(config) !== baseline.current)
  useUnsavedChanges(`problem-hack-config:${problemId}`, dirty || Boolean(pendingSnapshot), config ? fingerprint(config) : '')

  useEffect(() => {
    if (!active || saveLock.current) return
    let live = true
    setLoading(true)
    readSettings(problemId).then(([current, catalog]) => {
      if (!live) return
      const replacing = !configRef.current || fingerprint(configRef.current) === baseline.current
      if (replacing) { setConfig(current); baseline.current = fingerprint(current); saved.current = current; setChanging(null) }
      setVersions(catalog)
      setError(!replacing && configRef.current && current.revision !== configRef.current.revision ? 'Hack 设置已被修改。已保留你的输入，请核对后重新读取。' : '')
    }).catch(() => { if (live) setError('无法读取 Hack 设置或程序列表，请重试。') }).finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [problemId, active, revision, judgeMode, refreshKey])

  const save = async () => {
    if (!config || error || loading || saving || saveLock.current || pendingSnapshot) return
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
        if (result.error.kind === 'http' && result.error.status === 409) setError('设置存在冲突，请核对后重新读取。')
        setMessage(rejected ? result.error.userMessage || '保存失败，修改已保留' : '保存结果待确认，请核对后再操作。')
        return
      }
      saved.current = result.data
      baseline.current = fingerprint(result.data)
      if (configRef.current && fingerprint(configRef.current) === fingerprint(snapshot)) setConfig(result.data)
      else setConfig(current => current && { ...current, revision: result.data.revision })
      setMessage('Hack 设置已保存')
      setChanging(null)
      onSaved?.()
    } catch { setPendingSnapshot(snapshot); setMessage('保存结果待确认，请核对后再操作。') }
    finally { saveLock.current = false; setSaving(false) }
  }
  async function recoverSettings(discard: boolean) {
    if ((!discard && !pendingSnapshot) || saveLock.current || loading) return
    saveLock.current = true
    setSaving(true)
    try {
      let current: ProblemHackConfig
      if (discard) {
        // 读取成功前保留原草稿。核对或放弃均不重发保存请求。
        const [latest, catalog] = await readSettings(problemId)
        current = latest
        setVersions(catalog)
      } else {
        current = await getProblemHackConfig(problemId)
        if (!pendingSnapshot) return
        if (current.revision !== pendingSnapshot.revision + 1 || fingerprint(current) !== fingerprint(pendingSnapshot)) {
          setMessage(current.revision === pendingSnapshot.revision
            ? '尚未读到本次保存。未保存的修改已保留，可稍后查看或载入最新设置。'
            : '服务器上的设置已更新，无法确认本次保存。未保存的修改已保留，请核对后再载入最新设置。')
          return
        }
      }
      saved.current = current
      baseline.current = fingerprint(current)
      setConfig(current)
      setPendingSnapshot(null)
      setError('')
      setMessage(discard ? '已载入最新设置' : 'Hack 设置已保存')
      setChanging(null)
      onSaved?.()
    } catch {
      setMessage('读取失败，未保存的修改已保留，请重试。')
    } finally {
      saveLock.current = false
      setSaving(false)
      setConfirmReload(false)
    }
  }

  function reloadSettings() {
    if (loading || saveLock.current) return
    if (dirty || pendingSnapshot) setConfirmReload(true)
    else setRevision(value => value + 1)
  }

  if (!config) return <div role="status">{loading ? '正在读取 Hack 设置…' : error || '正在准备设置…'}
    {!loading && error && <Button type="button" variant="outline" onClick={reloadSettings}>重试</Button>}
  </div>

  const workspace = pathname.split('/problems/')[0]
  const hackable = ['default', 'standard'].includes(problemType)
  const locked = loading || saving || Boolean(error || pendingSnapshot)
  const controls = [
    { kind: 'standard', title: '标准程序', key: 'standardProgramVersionId', source: config.standardSource },
    { kind: 'validator', title: '输入检查程序', key: 'validatorProgramVersionId', source: config.validatorSource },
    { kind: 'classifier', title: '子任务检查程序', key: 'classifierProgramVersionId', source: config.classifierSource },
  ] as const
  const rows = controls.filter(row => row.kind !== 'classifier' || judgeMode === 'oi')
  const stale = rows.some(row => config[row.key] && !versions.some(v => v.kind === row.kind && v.id === config[row.key]))
  const missing = rows.filter(row => !config[row.key] && !row.source)
  const incomplete = config.enabled && (stale || missing.length > 0)

  function choose(key: typeof controls[number]['key'], id: string) {
    setConfig(current => current && { ...current, [key]: id || null })
    setChanging(null)
    setMessage('')
  }

  return (
    <section className={styles.panel} aria-label="Hack 设置">
      <div className={styles.switchRow}>
        <Switch label="允许 Hack" checked={config.enabled} disabled={!hackable || locked}
          onChange={enabled => {
            setMessage('')
            setConfig(current => {
              if (!current) return current
              const next = { ...current, enabled }
              // 仅为新开启且空白的项目预选唯一候选，保存前不会生效。
              if (enabled) for (const row of rows) {
                const candidate = onlyUnboundChoice(versions, row.kind, next[row.key], row.source)
                if (candidate) next[row.key] = candidate
              }
              return next
            })
          }} />
        {readiness && <StatusBadge variant={readiness.canHack ? 'success' : 'neutral'}>
          {readiness.canHack ? '当前可提交 Hack' : '当前不可提交 Hack'}
        </StatusBadge>}
      </div>
      {!hackable && <p>该题型不支持 Hack。</p>}
      {error && !pendingSnapshot && <div role="alert">{error} <Button type="button" variant="outline" onClick={reloadSettings}>重新读取</Button></div>}
      {rows.map(row => {
        const id = config[row.key]
        const choices = versions.filter(v => v.kind === row.kind)
        const selected = choices.find(v => v.id === id)
        const legacy = !id && Boolean(row.source)
        const code = selected?.source || (legacy ? row.source : '')
        const asset = readiness?.[row.kind]
        const changed = (saved.current?.[row.key] ?? null) !== (id ?? null)
        const status = id && !selected ? '需重新选择' : changed ? '待保存' : legacy ? '只读'
          : !id && choices.length ? '待选择'
          : !id && asset?.status === 'active' ? '未绑定' : asset ? ASSET_LABEL[asset.status] : selected ? '已选择' : '未配置'
        const available = choices.filter(v => v.id !== id)
        const editing = changing === row.kind
        return (
          <div className={styles.row} key={row.kind}>
            <strong>{row.title}</strong>
            {editing ? (
              <Select aria-label={`选择${row.title}`} value={id || ''} disabled={locked}
                onChange={e => choose(row.key, e.target.value)}>
                <option value="" disabled={!row.source}>{row.source ? '原有程序（只读）' : '请选择程序'}</option>
                {id && !selected && <option disabled value={id}>当前程序不可用</option>}
                {choices.map(v => <option key={v.id} value={v.id}>{v.label}</option>)}
              </Select>
            ) : <span>{selected?.label || (legacy ? '原有程序' : id ? '当前程序不可用' : '未选择程序')}</span>}
            <StatusBadge variant={status === '已启用' ? 'success' : changed ? 'info' : id && !selected ? 'warning' : 'neutral'}>
              {status}
            </StatusBadge>
            <div className={styles.actions}>
              {editing ? <Button type="button" size="sm" variant="ghost" onClick={() => setChanging(null)}>取消选择</Button>
                : (available.length > 0 || Boolean(id && row.source)) && (
                  <Button type="button" size="sm" variant="outline" disabled={locked}
                    onClick={() => !id && !legacy && choices.length === 1 ? choose(row.key, choices[0].id) : setChanging(row.kind)}>{id || legacy ? '更换' : '选择程序'}</Button>
                )}
              <Link prefetch={false} href={problemManagementHref(workspace, problemId, { section: 'testdata', focus: row.kind })}>
                {choices.length ? '管理程序' : '去配置'}
              </Link>
            </div>
            {code && <details key={id || 'legacy'} className={styles.source}>
              <summary>查看{row.title}代码</summary><pre>{code}</pre>
            </details>}
          </div>
        )
      })}
      {config.enabled && missing.length > 0 && <span>请先选择或配置{missing.map(row => row.title).join('、')}。</span>}
      {dirty && !pendingSnapshot && (
        <div className={styles.footer}>
          <Button type="button" variant="outline" disabled={saving || loading} onClick={() => {
            setConfig(saved.current)
            setChanging(null)
            setMessage('')
          }}>取消</Button>
          <Button type="button" variant="primary" disabled={locked || incomplete} onClick={save}>
            {saving ? '保存中…' : '保存设置'}
          </Button>
        </div>
      )}
      {message && <div role="status">{message}</div>}
      {pendingSnapshot && (
        <div className={styles.footer}>
          <Button type="button" variant="outline" disabled={saving || loading} onClick={() => void recoverSettings(false)}>
            核对保存结果
          </Button>
          <Button type="button" variant="ghost" disabled={saving || loading} onClick={reloadSettings}>
            放弃未保存的修改并载入最新设置
          </Button>
        </div>
      )}
      <ConfirmDialog
        isOpen={confirmReload}
        title="放弃未保存的修改？"
        message="将用服务器上的最新设置替换未保存的修改。已保存的设置不会被撤销。"
        confirmText="放弃修改并载入"
        danger
        loading={saving}
        onClose={() => setConfirmReload(false)}
        onConfirm={() => void recoverSettings(true)}
      />
    </section>
  )
}
