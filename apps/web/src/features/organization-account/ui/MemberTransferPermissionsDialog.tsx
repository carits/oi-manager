'use client'

import { useEffect, useState } from 'react'
import { FormDialog } from '@/components/ui/Dialogs'
import { Checkbox } from '@/components/ui/FormControls'
import { LoadError } from '@/components/ui/LoadError'
import { getMemberTransferPermissions, setMemberTransferPermission } from '../api/organizationAccountApi'

export function MemberTransferPermissionsDialog({ organizationId, membershipId, name, onClose }: {
  organizationId: string; membershipId: string; name: string; onClose: () => void
}) {
  const [value, setValue] = useState<Awaited<ReturnType<typeof getMemberTransferPermissions>> | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [saved, setSaved] = useState(false)
  useEffect(() => {
    let current = true
    setValue(null)
    setError('')
    setSaved(false)
    void getMemberTransferPermissions(organizationId, membershipId)
      .then(result => { if (current) setValue(result) })
      .catch(() => { if (current) setError('权限暂时无法读取') })
    return () => { current = false }
  }, [organizationId, membershipId, attempt])

  async function update(capability: 'receive' | 'moveOut', enabled: boolean) {
    setSaving(true)
    setSaved(false)
    setError('')
    try {
      const result = await setMemberTransferPermission(organizationId, membershipId, {capability, enabled})
      if (!result.ok) { setError(result.error.userMessage); return }
      setValue(result.data)
      setSaved(true)
    } catch { setError('权限更新未确认，请重新读取') }
    finally { setSaving(false) }
  }

  return <FormDialog isOpen onClose={onClose} loading={saving} title={name + '的题库转移权限'}>
    {error && <LoadError message={error} onRetry={() => setAttempt(a => a + 1)} />}
    {value ? <>
      <Checkbox label="接收题目到组织题库" checked={value.receive} disabled={saving || value.inherited || Boolean(error)} onChange={e => void update('receive', e.target.checked)} />
      <Checkbox label="授权导出或迁出组织题目" checked={value.moveOut} disabled={saving || value.inherited || Boolean(error)} onChange={e => void update('moveOut', e.target.checked)} />
      {value.inherited && <p>这两项权限随负责人岗位生效。</p>}
      {saved && <p role="status">已保存</p>}
    </> : !error && <p role="status">正在读取权限…</p>}
  </FormDialog>
}
