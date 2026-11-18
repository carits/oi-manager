'use client'

import { useState } from 'react'
import {
  ProblemTransferContracts as contracts,
  ProblemTransferBatchContracts,
  type EndpointData,
  type EndpointBody,
  type ProblemTransferIntent,
} from '@oi-manager/contracts'
import { useResource } from '@/hooks/useResource'
import { useAuth } from '@/features/auth'
import { Button } from '@/components/ui/Button'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import { DetailDialog, FormDialog, ConfirmDialog } from '@/components/ui/Dialogs'
import { Table } from '@/components/ui/Table'
import { Pagination } from '@/components/ui/Pagination'
import { ToolbarGroup } from '@/components/ui/Toolbar'
import { requestExportGrant, decideExportGrant } from '../api/problemTransferApi'
import { profileNames, targetNames } from '../model/transferLabels'
import styles from './ProblemTransfer.module.css'

export function ProblemTransferGrantInbox() {
  const { sessionKey } = useAuth()
  const [page, setPage] = useState(1)
  const [problem, setProblem] = useState<number | null>(null)
  const r = useResource<EndpointData<typeof ProblemTransferBatchContracts.grantInbox>>(
    '/api/problem-transfer-batches/grant-inbox?page=' + page,
    { sessionKey, keepPreviousData: false },
  )
  return (
    <>
      <Table
        data={r.data?.items ?? []}
        loading={r.isLoading}
        error={r.error?.userMessage}
        onRetry={r.retry}
        emptyText="暂无待审核的导出授权"
        columns={[
          { key: 'problemId', label: '来源题 ID' },
          { key: 'actorUserId', label: '被授权账户' },
          { key: 'grantedBy', label: '申请人' },
          { key: 'mode', label: '授权用途', render: (g) => g.mode === 'MOVE' ? '迁移' : '复制' },
          { key: 'profile', label: '授权范围', render: (g) => profileNames[g.profile] },
        ]}
        actions={(g) => (
          <Button variant="secondary" onClick={() => setProblem(g.problemId)}>
            核对授权材料
          </Button>
        )}
      />
      {r.data && (
        <Pagination
          currentPage={page}
          pageSize={20}
          total={r.data.total}
          totalPages={Math.ceil(r.data.total / 20)}
          onPageChange={setPage}
        />
      )}
      {problem && (
        <ProblemTransferGrants
          key={problem}
          problemId={problem}
          onClose={() => {
            setProblem(null)
            void r.retry()
          }}
        />
      )}
    </>
  )
}

type GrantData = EndpointData<typeof contracts.grants>
type Grant = GrantData['items'][number]
type Onward = NonNullable<EndpointBody<typeof contracts.grant>['onward']>
const validId = (value: string) => /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value))
function destinationLabel(scope: Onward['targetScope'], user?: number, organization?: number) {
  if (scope === 'personal') return '个人题库 · 账户 ' + user
  if (scope === 'organization') return '组织题库 · 组织 ' + organization
  return '平台题库'
}
type Decision = { grant: Grant; action: 'review' | 'revoke' }
export function ProblemTransferGrants({ problemId, onClose }: { problemId: number; onClose: () => void }) {
  const { sessionKey, user } = useAuth()
  const url = '/api/problems/' + problemId + '/export-grants'
  const resource = useResource<GrantData>(url, { sessionKey, keepPreviousData: false })
  const [request, setRequest] = useState(false),
    [decision, setDecision] = useState<Decision | null>(null)
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  async function decide() {
    if (!decision || busy) return
    setBusy(true)
    try {
      const { action, grant } = decision
      const res = await decideExportGrant(problemId, grant.id, action)
      if (!res.ok) setError(res.error.userMessage)
      else setError('')
      setDecision(null)
      await resource.retry()
    } finally {
      setBusy(false)
    }
  }
  if (decision)
    return (
      <ConfirmDialog
        isOpen
        loading={busy}
        title={decision.action === 'review' ? '批准授权' : '撤销授权'}
        danger={decision.action === 'revoke'}
        onClose={() => setDecision(null)}
        onConfirm={() => void decide()}
        message={
          decision.action === 'review'
            ? '确认已核对权利材料，并批准向指定题库' + (decision.grant.mode === 'MOVE' ? '迁移' : '复制') + '所列资产？'
            : '撤销后，待执行任务将重新检查授权。'
        }
      />
    )
  if (request && resource.data)
    return (
      <GrantRequest
        problemId={problemId}
        revision={resource.data.assetRevision}
        canGrantOnward={resource.data.canGrantOnward}
        onClose={() => setRequest(false)}
        onDone={() => {
          setRequest(false)
          void resource.retry()
        }}
      />
    )
  return (
    <DetailDialog isOpen title="资产导出授权" onClose={onClose}>
      {error && <p role="alert">{error}</p>}
      {resource.data?.canRequest && <Button onClick={() => setRequest(true)}>申请导出授权</Button>}
      <Table
        data={resource.data?.items ?? []}
        loading={resource.isLoading}
        error={resource.error?.userMessage}
        onRetry={resource.retry}
        emptyText="暂无资产导出授权"
        columns={[
          { key: 'actorUserId', label: '被授权账户' },
          { key: 'mode', label: '授权用途', render: (g) => g.mode === 'MOVE' ? '迁移' : '复制' },
          { key: 'profile', label: '资产范围', render: (g) => profileNames[g.profile] },
          {
            key: 'targetKey',
            label: '授权目的地',
            render: (g) => (
              <>
                <span>
                  {g.targetKey === 'platform'
                    ? '平台题库'
                    : g.targetKey
                        .replace('personal:', '个人题库 · 账户 ')
                        .replace('organization:', '组织题库 · 组织 ')}
                </span>
                {g.parentGrantId && <p>一次再导出授权</p>}
              </>
            ),
          },
          {
            key: 'onward',
            label: '后续导出',
            render: (g) =>
              g.onward ? (
                <details>
                  <summary>允许一次再导出</summary>
                  <p>
                    {destinationLabel(g.onward.targetScope, g.onward.targetUserId, g.onward.targetOrganizationId)}
                  </p>
                  <p>
                    执行账户 {g.onward.actorUserId} · {g.onward.mode === 'COPY' ? '复制' : '迁移'} ·{' '}
                    {profileNames[g.onward.profile]}
                  </p>
                  <p>有效至 {new Date(g.onward.expiresAt).toLocaleString()}</p>
                </details>
              ) : (
                '禁止'
              ),
          },
          {
            key: 'rightsEvidence',
            label: '权利依据',
            render: (g) => (
              <details>
                <summary>{g.rightsBasis === 'original' ? '原创' : '许可材料'}</summary>
                <p>{g.rightsEvidence}</p>
                <p>清单摘要 {g.contentDigest}</p>
              </details>
            ),
          },
          { key: 'expiresAt', label: '有效期', render: (g) => new Date(g.expiresAt).toLocaleDateString() },
          {
            key: 'status',
            label: '状态',
            render: (g) =>
              ({ pending_review: '待独立审核', active: '有效', revoked: '已撤销', expired: '已过期' })[g.status],
          },
        ]}
        actions={(g) => (
          <ToolbarGroup>
            {resource.data?.canReview &&
              g.status === 'pending_review' &&
              g.actorUserId !== user?.userId &&
              g.grantedBy !== user?.userId && (
                <Button onClick={() => setDecision({ grant: g, action: 'review' })}>批准授权</Button>
              )}
            {(resource.data?.canRequest || resource.data?.canReview) &&
              ['active', 'pending_review'].includes(g.status) && (
                <Button variant="secondary" onClick={() => setDecision({ grant: g, action: 'revoke' })}>
                  撤销授权
                </Button>
              )}
          </ToolbarGroup>
        )}
      />
    </DetailDialog>
  )
}

function GrantRequest({
  problemId,
  revision,
  canGrantOnward,
  onClose,
  onDone,
}: {
  problemId: number
  revision: number
  canGrantOnward: boolean
  onClose: () => void
  onDone: () => void
}) {
  const { user } = useAuth()
  const [actor, setActor] = useState(String(user?.userId ?? '')),
    [target, setTarget] = useState<ProblemTransferIntent['targetScope']>('platform')
  const [recipient, setRecipient] = useState('')
  const [mode, setMode] = useState<ProblemTransferIntent['mode']>('COPY')
  const [org, setOrg] = useState(''),
    [profile, setProfile] = useState<ProblemTransferIntent['profile']>('CONTENT_ONLY')
  const [basis, setBasis] = useState<'original' | 'licensed'>('original'),
    [evidence, setEvidence] = useState(''),
    [expires, setExpires] = useState('')
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const [allowOnward, setAllowOnward] = useState(false)
  const [onwardActor, setOnwardActor] = useState('')
  const [onwardScope, setOnwardScope] = useState<Onward['targetScope']>('platform')
  const [onwardReceiver, setOnwardReceiver] = useState('')
  const [onwardProfile, setOnwardProfile] = useState<Onward['profile']>('CONTENT_ONLY')
  const [onwardMode, setOnwardMode] = useState<Onward['mode']>('COPY')
  const [onwardExpires, setOnwardExpires] = useState('')
  const profiles = ['CONTENT_ONLY', 'EVALUATABLE', 'AUTHORING_FULL'] as const
  const onwardValid =
    !allowOnward ||
    (validId(onwardActor) &&
      (onwardScope === 'platform' || validId(onwardReceiver)) &&
      Boolean(onwardExpires) &&
      new Date(onwardExpires) > new Date() &&
      onwardExpires <= expires &&
      profiles.indexOf(onwardProfile) <= profiles.indexOf(profile) &&
      (onwardMode === 'COPY' || onwardProfile === 'AUTHORING_FULL') &&
      !(
        target === onwardScope &&
        (target === 'platform' || onwardReceiver === (target === 'personal' ? recipient || actor : org))
      ))
  async function submit() {
    if (busy) return
    setBusy(true)
    try {
      const res = await requestExportGrant(problemId, {
        actorUserId: Number(actor),
        targetScope: target,
        mode,
        ...(target === 'personal' && recipient ? { targetUserId: Number(recipient) } : {}),
        ...(target === 'organization' ? { targetOrganizationId: Number(org) } : {}),
        profile,
        ...(allowOnward
          ? {
              onward: {
                actorUserId: Number(onwardActor),
                targetScope: onwardScope,
                ...(onwardScope === 'personal' ? { targetUserId: Number(onwardReceiver) } : {}),
                ...(onwardScope === 'organization' ? { targetOrganizationId: Number(onwardReceiver) } : {}),
                profile: onwardProfile,
                mode: onwardMode,
                expiresAt: new Date(onwardExpires).toISOString(),
              },
            }
          : {}),
        expectedAssetRevision: revision,
        rightsBasis: basis,
        rightsEvidence: evidence.trim(),
        expiresAt: new Date(expires).toISOString(),
      })
      if (res.ok) onDone()
      else setError(res.error.userMessage)
    } finally {
      setBusy(false)
    }
  }
  return (
    <FormDialog
      isOpen
      title="申请资产导出授权"
      onClose={onClose}
      onSubmit={() => void submit()}
      loading={busy}
      submitText="提交独立审核"
      submitDisabled={
        !validId(actor) ||
        !onwardValid ||
        !expires ||
        new Date(expires) <= new Date() ||
        evidence.trim().length < 12 ||
        (target === 'organization' && !validId(org)) ||
        (target === 'personal' && !!recipient && !validId(recipient))
      }
    >
      <div className={styles.form}>
        <label>
          被授权账户 ID
          <Input inputMode="numeric" value={actor} onChange={(e) => setActor(e.target.value)} />
        </label>
        <label>
          授权目的地
          <Select value={target} onChange={(e) => setTarget(e.target.value as typeof target)}>
            {Object.entries(targetNames).map(([v, n]) => (
              <option key={v} value={v}>
                {n}
              </option>
            ))}
          </Select>
        </label>
        {target === 'personal' && (
          <label>
            目标账户 ID（留空则为被授权账户）
            <Input value={recipient} inputMode="numeric" onChange={(e) => setRecipient(e.target.value)} />
          </label>
        )}
        {target === 'personal' && recipient && <p>此授权仅对指定目标和资产版本有效。</p>}
        {target === 'organization' && (
          <label>
            目标组织 ID
            <Input inputMode="numeric" value={org} onChange={(e) => setOrg(e.target.value)} />
          </label>
        )}
        <label>
          授权用途
          <Select value={mode} onChange={(e) => {
            const next = e.target.value === 'MOVE' ? 'MOVE' : 'COPY'
            setMode(next)
            if (next === 'MOVE') setProfile('AUTHORING_FULL')
          }}>
            <option value="COPY">复制，保留来源题</option>
            <option value="MOVE">迁移，归档来源题</option>
          </Select>
        </label>
        <label>
          资产范围
          <Select
            value={profile}
            disabled={mode === 'MOVE'}
            onChange={(e) => {
              const next = e.target.value as typeof profile
              setProfile(next)
              if (profiles.indexOf(next) < profiles.indexOf(onwardProfile)) setOnwardProfile(next)
              if (next !== 'AUTHORING_FULL') setOnwardMode('COPY')
            }}
          >
            {Object.entries(profileNames).map(([v, n]) => (
              <option key={v} value={v}>
                {n}
              </option>
            ))}
          </Select>
        </label>
        <label>
          到期时间
          <Input type="datetime-local" value={expires} onChange={(e) => setExpires(e.target.value)} />
        </label>
        <label>
          权利依据
          <Select
            value={basis}
            onChange={(e) => setBasis(e.target.value === 'original' ? 'original' : 'licensed')}
          >
            <option value="original">原创</option>
            <option value="licensed">已取得许可</option>
          </Select>
        </label>
        <label>
          授权材料
          <Textarea
            value={evidence}
            onChange={(e) => setEvidence(e.target.value)}
            maxLength={1500}
            placeholder="写明权利人、授权范围和可核对的依据（至少 12 字）"
          />
        </label>
        {canGrantOnward && (
          <label className={styles.inlineCheck}>
            <input type="checkbox" checked={allowOnward} onChange={(e) => setAllowOnward(e.target.checked)} />
            允许接收方再导出一次
          </label>
        )}
        {allowOnward && (
          <fieldset className={styles.scopeFields}>
            <legend>再导出授权范围</legend>
            <label>
              再导出执行账户 ID
              <Input value={onwardActor} inputMode="numeric" onChange={(e) => setOnwardActor(e.target.value)} />
            </label>
            <label>
              最终目标题库
              <Select
                value={onwardScope}
                onChange={(e) => {
                  setOnwardScope(e.target.value as typeof onwardScope)
                  setOnwardReceiver('')
                }}
              >
                {Object.entries(targetNames).map(([key, name]) => (
                  <option key={key} value={key}>
                    {name}
                  </option>
                ))}
              </Select>
            </label>
            {onwardScope !== 'platform' && (
              <label>
                {onwardScope === 'personal' ? '最终接收账户 ID' : '最终接收组织 ID'}
                <Input
                  inputMode="numeric"
                  value={onwardReceiver}
                  onChange={(e) => setOnwardReceiver(e.target.value)}
                />
              </label>
            )}
            <label>
              再导出操作
              <Select
                value={onwardMode}
                onChange={(e) => {
                  const next = e.target.value === 'MOVE' ? 'MOVE' : 'COPY'
                  setOnwardMode(next)
                  if (next === 'MOVE') setOnwardProfile('AUTHORING_FULL')
                }}
              >
                <option value="COPY">复制</option>
                <option value="MOVE" disabled={profile !== 'AUTHORING_FULL'}>
                  迁移
                </option>
              </Select>
            </label>
            <label>
              再导出资产范围
              <Select
                value={onwardProfile}
                disabled={onwardMode === 'MOVE'}
                onChange={(e) => setOnwardProfile(e.target.value as typeof onwardProfile)}
              >
                {profiles.map((key, i) => (
                  <option key={key} value={key} disabled={i > profiles.indexOf(profile)}>
                    {profileNames[key]}
                  </option>
                ))}
              </Select>
            </label>
            <label>
              再导出到期时间
              <Input
                type="datetime-local"
                max={expires}
                value={onwardExpires}
                onChange={(e) => setOnwardExpires(e.target.value)}
              />
            </label>
          </fieldset>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </FormDialog>
  )
}
