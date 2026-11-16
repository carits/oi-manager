'use client'

import { useState } from 'react'
import { CheckCircle2, Clock3, KeyRound, RefreshCw, ServerCog, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/FormControls'
import { PageFrame } from '@/components/ui/PageFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import { AsyncRegion } from '@/components/ui/AsyncRegion'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { useAuth } from '@/features/auth'
import { useResource } from '@/hooks/useResource'
import { publicErrorMessage } from '@/lib/humanErrors'
import { rotateOpsReportingToken, updateOpsReportingEndpoint } from '../api/opsReportingApi'
import type { OpsReportingTarget } from '@oi-manager/contracts'
import styles from './OpsReportingPage.module.css'

function formatTime(value: string | Date | null) {
  if (!value) return '暂无'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '暂无' : date.toLocaleString('zh-CN', { hour12: false })
}

function statusMeta(status: OpsReportingTarget['applyStatus']) {
  if (status === 'applied') return { label: '已应用', variant: 'success' as const, icon: CheckCircle2 }
  if (status === 'apply_failed') return { label: '应用失败', variant: 'error' as const, icon: TriangleAlert }
  if (status === 'agent_offline') return { label: 'Agent 离线', variant: 'warning' as const, icon: TriangleAlert }
  return { label: '待同步', variant: 'pending' as const, icon: Clock3 }
}

export default function OpsReportingPage() {
  const { sessionKey } = useAuth()
  const resource = useResource<OpsReportingTarget[]>('/api/admin/ops-reporting-targets', { sessionKey, isEmpty: data => data.length === 0, refreshInterval: 15000 })
  const [editing, setEditing] = useState<string | null>(null)
  const [endpointDraft, setEndpointDraft] = useState('')
  const [tokenDraft, setTokenDraft] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const beginEdit = (target: OpsReportingTarget) => {
    setEditing(`${target.environment}:${target.nodeId}`)
    setEndpointDraft(target.endpoint)
    setTokenDraft('')
    setMessage(null)
  }

  const saveEndpoint = async (target: OpsReportingTarget) => {
    setBusy(`${target.environment}:${target.nodeId}:endpoint`)
    setMessage(null)
    const result = await updateOpsReportingEndpoint(target, endpointDraft)
    if (result.ok) {
      await resource.mutate()
      setEditing(null)
      setMessage('上报地址已保存，正在等待 Agent 应用。')
    } else setMessage(publicErrorMessage(result.error, '上报地址保存失败'))
    setBusy(null)
  }

  const saveToken = async (target: OpsReportingTarget) => {
    if (!tokenDraft.trim()) {
      setMessage('请输入新的 Token。')
      return
    }
    setBusy(`${target.environment}:${target.nodeId}:token`)
    setMessage(null)
    const result = await rotateOpsReportingToken(target, tokenDraft)
    if (result.ok) {
      setTokenDraft('')
      await resource.mutate()
      setMessage('Token 已轮换，正在等待 Agent 应用。')
    } else setMessage(publicErrorMessage(result.error, 'Token 轮换失败'))
    setBusy(null)
  }

  return (
    <PageFrame>
      <PageHeader
        title="运维上报"
        description="配置各环境节点向运维平台上报运行状态的地址和认证 Token。配置由 BOE 主机同步器原子应用。"
      />
      {message && <div className={styles.notice} role="status">{message}</div>}
      <AsyncRegion
        state={resource.state}
        onRetry={() => void resource.retry()}
        skeletonRows={4}
        empty={<div className={styles.empty}><ServerCog size={28} aria-hidden="true" /><strong>还没有注册运维节点</strong><p>部署同步器后，现有 Agent 会自动注册并显示在这里。</p></div>}
      >
        {targets => <div className={styles.list}>
          {targets.map(target => {
            const key = `${target.environment}:${target.nodeId}`
            const isEditing = editing === key
            const meta = statusMeta(target.applyStatus)
            const Icon = meta.icon
            return <section key={key} className={styles.card}>
              <div className={styles.cardHeader}>
                <div>
                  <div className={styles.identity}><span>{target.environment}</span><span className={styles.separator}>/</span><strong>{target.nodeId}</strong></div>
                  <p className={styles.subtle}>期望版本 v{target.revision} · 已应用 {target.appliedRevision == null ? '暂无' : `v${target.appliedRevision}`}</p>
                </div>
                <StatusBadge variant={meta.variant} dot><Icon size={14} aria-hidden="true" />{meta.label}</StatusBadge>
              </div>
              <div className={styles.details}>
                <div className={styles.detail}><span>上报地址</span><code>{target.endpoint}</code></div>
                <div className={styles.detail}><span>Token</span><span>{target.tokenConfigured ? '已配置（不回显）' : '未配置'}</span></div>
                <div className={styles.detail}><span>最近应用</span><span>{formatTime(target.lastAppliedAt)}</span></div>
                <div className={styles.detail}><span>最近观察</span><span>{formatTime(target.lastAgentObservedAt)}</span></div>
              </div>
              {target.lastApplyError && <div className={styles.error}>{target.lastApplyError}</div>}
              {isEditing ? <div className={styles.editor}>
                <label>上报地址<Input value={endpointDraft} onChange={event => setEndpointDraft(event.target.value)} autoComplete="url" /></label>
                <div className={styles.actions}>
                  <Button variant="secondary" onClick={() => setEditing(null)}>取消</Button>
                  <Button loading={busy === `${key}:endpoint`} onClick={() => void saveEndpoint(target)}>保存地址</Button>
                </div>
                <label>轮换 Token<Input type="password" value={tokenDraft} onChange={event => setTokenDraft(event.target.value)} autoComplete="new-password" placeholder="输入新 Token，不会回显旧值" /></label>
                <div className={styles.actions}><Button variant="outline" loading={busy === `${key}:token`} onClick={() => void saveToken(target)} icon={<KeyRound size={16} />}>保存新 Token</Button></div>
              </div> : <div className={styles.footer}><span className={styles.syncHint}><RefreshCw size={14} aria-hidden="true" />状态每 15 秒自动刷新</span><Button variant="outline" onClick={() => beginEdit(target)}>编辑配置</Button></div>}
            </section>
          })}
        </div>}
      </AsyncRegion>
    </PageFrame>
  )
}
