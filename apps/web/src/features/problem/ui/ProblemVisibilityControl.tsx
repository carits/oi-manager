'use client'

import { useCallback, useEffect, useState } from 'react'
import { ShieldCheck, Trash2 } from 'lucide-react'
import type { ProblemAccessGrantList, ProblemVisibility } from '@oi-manager/contracts'
import { Button } from '@/components/ui/Button'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { Input, Select } from '@/components/ui/FormControls'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { useToast } from '@/components/ui/Toast'
import { publicErrorMessage } from '@/lib/humanErrors'
import {
  grantProblemAccess,
  listProblemAccessGrants,
  revokeProblemAccess,
  updateProblemVisibility,
} from '../api/problemEditorApi'
import { getVisibilityPresentation, normalizeProblemScope, type ProblemScopeLike } from '../model/problemVisibilityPresentation'
import styles from './ProblemVisibilityControl.module.css'

export interface ProblemVisibilityControlProps {
  problemId?: string
  libraryScope: ProblemScopeLike
  status: string
  visibility: ProblemVisibility
  expectedUpdatedAt?: string
  canManageVisibility: boolean
  publicSwitchBlocked?: boolean
  embedded?: boolean
  onVisibilityChanged?: (result: { visibility: ProblemVisibility; updatedAt: string }) => void
}

const SCOPE_VISIBILITY_COPY = {
  platform: {
    publicLabel: '公开',
    privateLabel: '仅授权使用',
    ariaLabel: '切换平台题目可见范围',
    createHint: '新建平台题目默认设为「仅授权使用」，保存创建后可切换为公开。',
    publicConfirmTitle: '确认设为公开？',
    publicConfirmMessage: '设为公开后，已发布的题目将在平台公开题库中展示，符合平台访问政策的用户可以搜索、查看和使用。',
    publicConfirmAction: '确认公开',
    privateConfirmTitle: '确认设为仅授权使用？',
    privateConfirmMessage: '修改后，题目将从平台公开题库中移除，但不会撤回发布，也不会自动取消已有作业、训练和比赛中的题目引用。',
    privateConfirmAction: '确认设为仅授权使用',
  },
  organization: {
    publicLabel: '组织内公开',
    privateLabel: '关闭公开',
    ariaLabel: '切换组织题目可见范围',
    createHint: '新建组织题目默认「关闭公开」，保存创建后可按需开启组织内公开。',
    publicConfirmTitle: '确认开启组织内公开？',
    publicConfirmMessage: '开启后，已发布的题目可被本组织内所有符合权限的教师搜索、查看并用于教学；其他学校和机构无法看到。',
    publicConfirmAction: '确认组织内公开',
    privateConfirmTitle: '确认关闭公开？',
    privateConfirmMessage: '关闭公开后，仅创建者与有管理权限的组织管理员可见和管理，其他普通教师无法在组织题库发现本题；不会撤回发布，也不会影响已有作业、训练和比赛引用。',
    privateConfirmAction: '确认关闭公开',
  },
  personal: {
    publicLabel: '公开',
    privateLabel: '仅自己可见',
    ariaLabel: '切换个人题目可见范围',
    createHint: '新建个人题目默认「仅自己可见」，保存创建后可按需设为公开。',
    publicConfirmTitle: '确认公开这道个人题目？',
    publicConfirmMessage: '公开后，已发布的个人题目可被所有用户搜索、查看、提交及加入题单或训练；题目归属与编辑权限仍仅归您本人，隐藏测试数据与标程保持受保护状态。',
    publicConfirmAction: '确认公开',
    privateConfirmTitle: '确认设为仅自己可见？',
    privateConfirmMessage: '修改后，其他用户将无法搜索或发现本题，但不会撤回发布，也不会影响您本人的历史记录或已有活动引用。',
    privateConfirmAction: '确认仅自己可见',
  },
} as const

export function ProblemVisibilityControl({
  problemId,
  libraryScope,
  status,
  visibility,
  expectedUpdatedAt,
  canManageVisibility,
  publicSwitchBlocked = false,
  embedded = false,
  onVisibilityChanged,
}: ProblemVisibilityControlProps) {
  const toast = useToast()
  const scope = normalizeProblemScope(libraryScope)
  const isPlatform = scope === 'platform'
  const copy = SCOPE_VISIBILITY_COPY[scope]
  const effectiveVisibility: ProblemVisibility = visibility === 'public' ? 'public' : 'private'
  const visibilityInfo = getVisibilityPresentation(effectiveVisibility, status, scope)

  const [pendingTarget, setPendingTarget] = useState<ProblemVisibility | null>(null)
  const [visibilitySaving, setVisibilitySaving] = useState(false)
  const [grantsData, setGrantsData] = useState<ProblemAccessGrantList | null>(null)
  const [grantsLoading, setGrantsLoading] = useState(false)
  const [selectedOrgId, setSelectedOrgId] = useState('')
  const [grantNote, setGrantNote] = useState('')
  const [grantBusy, setGrantBusy] = useState(false)

  const canSwitchNow = Boolean(canManageVisibility && problemId)
  const showGrants = Boolean(isPlatform && canSwitchNow && effectiveVisibility === 'private')

  const loadGrants = useCallback(async () => {
    if (!problemId || !showGrants) return
    setGrantsLoading(true)
    try {
      setGrantsData(await listProblemAccessGrants(problemId))
    } catch {
      // 仅平台管理员且存在有效题目时加载，失败时保持静默避免打断编辑
    } finally {
      setGrantsLoading(false)
    }
  }, [problemId, showGrants])

  useEffect(() => {
    if (showGrants) void loadGrants()
  }, [showGrants, loadGrants])

  const confirmVisibilitySwitch = async () => {
    if (!pendingTarget || !problemId || visibilitySaving) return
    if (!expectedUpdatedAt) {
      toast.error('请先刷新页面获取最新题目版本后再修改可见范围')
      return
    }
    setVisibilitySaving(true)
    try {
      const result = await updateProblemVisibility(problemId, {
        visibility: pendingTarget,
        expectedUpdatedAt,
      })
      if (!result.ok) {
        toast.error(result.error.userMessage || '可见范围修改失败')
        return
      }
      const nextVis: ProblemVisibility = result.data.visibility === 'public' ? 'public' : 'private'
      toast.success(`已设为${nextVis === 'public' ? copy.publicLabel : copy.privateLabel}`)
      onVisibilityChanged?.({ visibility: nextVis, updatedAt: result.data.updatedAt })
      setPendingTarget(null)
    } catch (cause) {
      toast.error(publicErrorMessage(cause, '可见范围修改失败'))
    } finally {
      setVisibilitySaving(false)
    }
  }

  const handleGrantOrg = async () => {
    const orgId = Number(selectedOrgId)
    if (!problemId || !Number.isSafeInteger(orgId) || orgId <= 0 || grantBusy) return
    setGrantBusy(true)
    try {
      const result = await grantProblemAccess(problemId, {
        organizationId: orgId,
        note: grantNote.trim() || undefined,
      })
      if (!result.ok) {
        toast.error(result.error.userMessage || '添加组织授权失败')
        return
      }
      setSelectedOrgId('')
      setGrantNote('')
      toast.success(`已授权「${result.data.organizationName}」使用本题`)
      await loadGrants()
    } catch (cause) {
      toast.error(publicErrorMessage(cause, '添加组织授权失败'))
    } finally {
      setGrantBusy(false)
    }
  }

  const handleRevokeOrg = async (organizationId: number, organizationName: string) => {
    if (!problemId || grantBusy) return
    setGrantBusy(true)
    try {
      const result = await revokeProblemAccess(problemId, organizationId)
      if (!result.ok) {
        toast.error(result.error.userMessage || '移除组织授权失败')
        return
      }
      toast.success(`已移除「${organizationName}」的平台题使用授权`)
      await loadGrants()
    } catch (cause) {
      toast.error(publicErrorMessage(cause, '移除组织授权失败'))
    } finally {
      setGrantBusy(false)
    }
  }

  return (
    <div className={embedded ? `${styles.root} ${styles.embedded}` : styles.root}>
      <div className={styles.header}>
        <div className={styles.headingGroup}>
          <div className={styles.titleRow}>
            <h4 className={styles.title}>可见范围</h4>
            <StatusBadge variant={visibilityInfo.variant}>{visibilityInfo.text}</StatusBadge>
          </div>
          <p className={styles.detail}>{visibilityInfo.detail}</p>
        </div>
      </div>

      {!problemId && (
        <p className={styles.muted}>{copy.createHint}</p>
      )}

      {canSwitchNow && (
        <div className={styles.switchRow}>
          <span className={styles.switchLabel}>当前设置</span>
          <div className={styles.segmented} role="group" aria-label={copy.ariaLabel}>
            <Button
              type="button"
              size="sm"
              variant={effectiveVisibility === 'public' ? 'primary' : 'ghost'}
              aria-pressed={effectiveVisibility === 'public'}
              loading={visibilitySaving && pendingTarget === 'public'}
              disabled={visibilitySaving || (isPlatform && effectiveVisibility === 'private' && publicSwitchBlocked)}
              onClick={() => { if (effectiveVisibility !== 'public') setPendingTarget('public') }}
            >
              {copy.publicLabel}
            </Button>
            <Button
              type="button"
              size="sm"
              variant={effectiveVisibility === 'private' ? 'primary' : 'ghost'}
              aria-pressed={effectiveVisibility === 'private'}
              loading={visibilitySaving && pendingTarget === 'private'}
              disabled={visibilitySaving}
              onClick={() => { if (effectiveVisibility !== 'private') setPendingTarget('private') }}
            >
              {copy.privateLabel}
            </Button>
          </div>
        </div>
      )}

      {showGrants && (
        <div className={styles.grantsSection}>
          <div className={styles.grantsHeader}>
            <ShieldCheck size={16} aria-hidden="true" />
            <strong>已授权使用的组织</strong>
            <span className={styles.muted}>
              仅以下组织内具备建题权限的教师可在平台题库搜索和引用本题；普通用户与未授权组织不可见。
            </span>
          </div>
          {grantsLoading && !grantsData ? (
            <p className={styles.muted}>正在加载组织授权列表…</p>
          ) : (
            <>
              {grantsData && grantsData.grants.length > 0 ? (
                <ul className={styles.grantList}>
                  {grantsData.grants.map(grant => (
                    <li key={grant.id} className={styles.grantItem}>
                      <div>
                        <span className={styles.grantOrgName}>{grant.organizationName}</span>
                        {grant.note && <span className={styles.grantNote}> · {grant.note}</span>}
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        icon={<Trash2 size={14} aria-hidden="true" />}
                        disabled={grantBusy}
                        onClick={() => void handleRevokeOrg(grant.organizationId, grant.organizationName)}
                      >
                        移除授权
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={styles.muted}>暂未授权任何外部组织（当前仅平台管理员可见和使用）。</p>
              )}
              {grantsData && grantsData.availableOrganizations.length > 0 && (
                <div className={styles.grantForm}>
                  <Select
                    aria-label="选择要授权的组织"
                    value={selectedOrgId}
                    disabled={grantBusy}
                    onChange={event => setSelectedOrgId(event.target.value)}
                  >
                    <option value="">选择组织添加授权…</option>
                    {grantsData.availableOrganizations.map(org => (
                      <option key={org.id} value={String(org.id)}>{org.name}</option>
                    ))}
                  </Select>
                  <Input
                    aria-label="授权备注"
                    value={grantNote}
                    disabled={grantBusy}
                    maxLength={120}
                    placeholder="备注（可选，例如：联考使用）"
                    onChange={event => setGrantNote(event.target.value)}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    loading={grantBusy}
                    disabled={grantBusy || !selectedOrgId}
                    onClick={() => void handleGrantOrg()}
                  >
                    添加组织授权
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      <ConfirmModal
        isOpen={pendingTarget !== null}
        onClose={() => { if (!visibilitySaving) setPendingTarget(null) }}
        onConfirm={() => void confirmVisibilitySwitch()}
        title={pendingTarget === 'public' ? copy.publicConfirmTitle : copy.privateConfirmTitle}
        message={pendingTarget === 'public' ? copy.publicConfirmMessage : copy.privateConfirmMessage}
        confirmText={pendingTarget === 'public' ? copy.publicConfirmAction : copy.privateConfirmAction}
      />
    </div>
  )
}
