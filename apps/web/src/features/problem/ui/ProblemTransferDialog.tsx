'use client'

import { useEffect, useRef, useState } from 'react'
import { TransferCreateInput } from '@oi-manager/contracts'
import type {
  EndpointData,
  ProblemTransferContracts,
  ProblemTransferCreate,
  ProblemTransferIntent,
} from '@oi-manager/contracts'
import { useAuth } from '@/features/auth'
import { getMyOrganizations } from '@/features/organization-account'
import { Input, Select } from '@/components/ui/FormControls'
import { FormDialog } from '@/components/ui/Dialogs'
import { Button } from '@/components/ui/Button'
import { ApiError } from '@/lib/apiClient'
import { useResource } from '@/hooks/useResource'
import { createClientUUID } from '@/lib/uuid'
import { publicErrorMessage } from '@/lib/humanErrors'
import { createTransfer, previewTransfer, recoverTransfer } from '../api/problemTransferApi'
import { profileNames, targetNames } from '../model/transferLabels'
import styles from './ProblemTransfer.module.css'

type Props = {
  sourceId: number
  canCopyWithinPersonalLibrary?: boolean
  sourceScope: ProblemTransferIntent['targetScope']
  number: string
  title: string
  onClose: () => void
  onCreated: () => void
}
type Preview = EndpointData<typeof ProblemTransferContracts.preview>

function formatBytes(bytes: number) {
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 * 1024)
    return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 }).format(bytes / 1024) + ' KiB'
  return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 }).format(bytes / (1024 * 1024)) + ' MiB'
}

export function ProblemTransferDialog({
  sourceId,
  sourceScope,
  canCopyWithinPersonalLibrary = false,
  number,
  title,
  onClose,
  onCreated,
}: Props) {
  const { sessionKey, user } = useAuth()
  const storageKey = `problem-transfer:${sessionKey}:${sourceId}`
  const [scope, setScope] = useState<ProblemTransferIntent['targetScope']>(
    sourceScope === 'personal' && !canCopyWithinPersonalLibrary ? 'organization' : 'personal',
  )
  const [chooseSelf, setChooseSelf] = useState(canCopyWithinPersonalLibrary)
  const [mode, setMode] = useState<ProblemTransferIntent['mode']>('COPY')
  const [profile, setProfile] = useState<ProblemTransferIntent['profile']>('EVALUATABLE')
  const [recipient, setRecipient] = useState('')
  const [org, setOrg] = useState('')
  const [orgs, setOrgs] = useState<Array<{ id: number; name: string }>>([])
  const [orgError, setOrgError] = useState('')
  const [orgReload, setOrgReload] = useState(0)
  const [confirmation, setConfirmation] = useState('')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [pending, setPending] = useState<ProblemTransferCreate | null>(null)
  const mounted = useRef(false)
  const submitting = useRef(false)
  useEffect(() => {
    mounted.current = true
    const raw = sessionStorage.getItem(storageKey)
    if (raw) {
      try {
        const parsed = TransferCreateInput.safeParse(JSON.parse(raw))
        if (parsed.success && parsed.data.sourceProblemId === sourceId) setPending(parsed.data)
        else sessionStorage.removeItem(storageKey)
      } catch {
        sessionStorage.removeItem(storageKey)
      }
    }
    return () => {
      mounted.current = false
    }
  }, [storageKey, sourceId])
  useEffect(() => {
    if (scope !== 'organization') return
    let active = true
    setOrgError('')
    void getMyOrganizations()
      .then((result) => {
        if (active)
          setOrgs(result.memberships.filter((row) => row.status === 'active').map((row) => row.Organization))
      })
      .catch((err) => {
        if (active) setOrgError(publicErrorMessage(err, '无法读取可选组织'))
      })
    return () => {
      active = false
    }
  }, [scope, orgReload])
  const [chooseGrant, setChooseGrant] = useState(false)
  const [grantId, setGrantId] = useState('')
  const grants = useResource<EndpointData<typeof ProblemTransferContracts.grants>>(
    chooseGrant ? '/api/problems/' + sourceId + '/export-grants' : null,
    { sessionKey, keepPreviousData: false },
  )
  const targetKey =
    scope === 'platform' ? 'platform' : scope + ':' + (scope === 'organization' ? org : recipient || user?.userId)
  const eligible = (grants.data?.items ?? []).filter(
    (g) =>
      g.status === 'active' &&
      g.assetRevision === grants.data?.assetRevision &&
      g.actorUserId === Number(user?.userId) &&
      g.targetKey === targetKey &&
      g.profile === profile,
  )
  useEffect(() => setGrantId(''), [targetKey, profile, mode])
  const intent: ProblemTransferIntent = {
    sourceProblemId: sourceId,
    targetScope: scope,
    mode,
    profile,
    ...(chooseGrant && grantId ? { exportGrantId: grantId } : {}),
    ...(scope === 'personal' && recipient ? { targetUserId: Number(recipient) } : {}),
    ...(scope === 'organization' ? { targetOrganizationId: Number(org) } : {}),
  }
  const samePersonalLibrary =
    canCopyWithinPersonalLibrary && scope === 'personal' && (chooseSelf || String(user?.userId) === recipient)
  const ready =
    !(samePersonalLibrary && mode === 'MOVE') &&
    !(canCopyWithinPersonalLibrary && scope === 'personal' && !chooseSelf && !recipient) &&
    (!chooseGrant || eligible.some((g) => g.id === grantId)) &&
    (scope !== 'organization' || org !== '') &&
    (scope !== 'personal' ||
      !recipient ||
      (/^[1-9]\d*$/.test(recipient) && Number.isSafeInteger(Number(recipient))))
  async function handleSubmit() {
    if (submitting.current) return
    submitting.current = true
    setBusy(true)
    setError('')
    try {
      if (!pending && !preview) {
        const response = await previewTransfer(intent)
        if (!mounted.current) return
        if (response.ok) setPreview(response.data)
        else setError(response.error.userMessage)
        return
      }
      let payload: ProblemTransferCreate
      if (pending) {
        // 先找回原任务。若最初的写请求未到达，服务端按同一幂等键重试。
        try {
          await recoverTransfer(pending.clientRequestId)
          sessionStorage.removeItem(storageKey)
          if (mounted.current) onCreated()
          return
        } catch (err) {
          if (!(err instanceof ApiError && err.status === 404)) throw err
        }
        payload = pending
      } else {
        if (!preview?.allowed || (mode === 'MOVE' && confirmation.trim() !== number)) return
        payload = { ...intent, clientRequestId: createClientUUID(), manifestHash: preview.manifestHash }
        sessionStorage.setItem(storageKey, JSON.stringify(payload))
        setPending(payload)
      }
      const result = await createTransfer(payload)
      if (result.ok) {
        sessionStorage.removeItem(storageKey)
        if (mounted.current) onCreated()
      } else if (mounted.current) {
        if (
          result.error.kind === 'http' &&
          result.error.status >= 400 &&
          result.error.status < 500 &&
          result.error.status !== 408
        ) {
          sessionStorage.removeItem(storageKey)
          setPending(null)
          setPreview(null)
        }
        setError(result.error.userMessage)
      }
    } catch (err) {
      if (mounted.current) setError(publicErrorMessage(err, '暂时无法核对操作结果，请重试'))
    } finally {
      submitting.current = false
      if (mounted.current) setBusy(false)
    }
  }
  return (
    <FormDialog
      isOpen
      onClose={onClose}
      title="复制或迁移题目"
      loading={busy}
      onSubmit={() => void handleSubmit()}
      submitText={pending ? '核对原操作' : preview ? '提交申请' : '检查转移条件'}
      submitDisabled={
        !pending &&
        (!ready || (!!preview && (!preview.allowed || (mode === 'MOVE' && confirmation.trim() !== number))))
      }
    >
      <div className={styles.form}>
        <strong>{title}</strong>
        {pending ? (
          <p>正在核对原操作结果，不会再次创建副本。</p>
        ) : (
          <>
            <label>
              操作
              <Select
                value={mode}
                disabled={!!preview || busy}
                onChange={(e) => {
                  const next = e.target.value === 'MOVE' ? 'MOVE' : 'COPY'
                  setMode(next)
                  setProfile(next === 'MOVE' ? 'AUTHORING_FULL' : 'EVALUATABLE')
                }}
              >
                <option value="COPY">复制</option>
                <option value="MOVE">迁移</option>
              </Select>
            </label>
            <label>
              目标
              <Select
                value={canCopyWithinPersonalLibrary && scope === 'personal' && chooseSelf ? 'self' : scope}
                disabled={!!preview || busy}
                onChange={(e) => {
                  const self = e.target.value === 'self'
                  setChooseSelf(self)
                  setRecipient('')
                  setScope(self ? 'personal' : (e.target.value as typeof scope))
                }}
              >
                {canCopyWithinPersonalLibrary && <option value="self">本人的个人题库</option>}
                {Object.entries(targetNames).map(([value, name]) => (
                  <option key={value} value={value}>
                    {value === 'personal' && canCopyWithinPersonalLibrary ? '其他人的个人题库' : name}
                  </option>
                ))}
              </Select>
            </label>
            {samePersonalLibrary && (
              <p>
                {mode === 'COPY'
                  ? '在本人题库中复制将分配新的 Carits 题号，保留原题来源。'
                  : '迁移需要选择不同的目标题库。'}
              </p>
            )}
            {scope === 'personal' && !chooseSelf && (
              <label>
                {canCopyWithinPersonalLibrary ? '接收账户 ID' : '接收账户 ID（留空则为本人）'}
                <Input
                  value={recipient}
                  inputMode="numeric"
                  onChange={(e) => setRecipient(e.target.value)}
                  disabled={!!preview || busy}
                />
              </label>
            )}
            {scope === 'personal' && recipient && !samePersonalLibrary && (
              <p>其他接收人须在自己的转移记录中确认接收。</p>
            )}
            {scope === 'organization' && (
              <label>
                接收组织
                <Select value={org} disabled={!!preview || busy} onChange={(e) => setOrg(e.target.value)}>
                  <option value="">选择已加入的组织</option>
                  {orgs.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </Select>
              </label>
            )}
            {scope === 'organization' && orgError && (
              <p role="alert">
                {orgError}{' '}
                <Button variant="ghost" onClick={() => setOrgReload((n) => n + 1)}>
                  重新读取
                </Button>
              </p>
            )}
            <label>
              资产范围
              <Select
                value={profile}
                disabled={mode === 'MOVE' || !!preview || busy}
                onChange={(e) => setProfile(e.target.value as typeof profile)}
              >
                {Object.entries(profileNames).map(([key, name]) => (
                  <option key={key} value={key}>
                    {name}
                  </option>
                ))}
              </Select>
            </label>
            {!preview && (
              <label className={styles.inlineCheck}>
                <input
                  type="checkbox"
                  checked={chooseGrant}
                  onChange={(e) => {
                    setChooseGrant(e.target.checked)
                    setGrantId('')
                  }}
                />
                指定导出授权
              </label>
            )}
            {chooseGrant && (
              <label>
                本次导出授权
                <Select value={grantId} onChange={(e) => setGrantId(e.target.value)} disabled={!!preview || busy}>
                  <option value="">
                    {grants.isLoading
                      ? '正在读取授权'
                      : eligible.length
                        ? '选择授权'
                        : '当前目的地和资产范围没有可选授权'}
                  </option>
                  {eligible.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.onward ? '允许一次再导出' : '仅本次交付'} · {g.id} ·{' '}
                      {new Date(g.expiresAt).toLocaleDateString()} 到期
                    </option>
                  ))}
                </Select>
              </label>
            )}
            {preview && (
              <>
                {preview.space && (
                  <p>
                    预计目标占用 {formatBytes(preview.space.targetBytes)}，临时空间{' '}
                    {formatBytes(preview.space.stagingBytes)}。
                  </p>
                )}
                {preview.blockers.map((reason) => (
                  <p role="status" key={reason}>
                    {reason}
                  </p>
                ))}
                {preview.allowed && (
                  <p>
                    {mode === 'COPY'
                      ? '目标会生成独立副本，后续修改各自保存。'
                      : '目标题交付后，原题将归档，历史提交和成绩保留。'}
                  </p>
                )}
                {profile === 'CONTENT_ONLY' && <p>仅复制获准内容，不包含完整评测数据。</p>}
                {preview.allowed && mode === 'MOVE' && (
                  <label>
                    输入题号 {number} 确认迁移
                    <Input value={confirmation} onChange={(e) => setConfirmation(e.target.value)} />
                  </label>
                )}
                <Button
                  variant="ghost"
                  onClick={() => {
                    setPreview(null)
                    setConfirmation('')
                    setError('')
                  }}
                >
                  修改选择
                </Button>
              </>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </FormDialog>
  )
}
