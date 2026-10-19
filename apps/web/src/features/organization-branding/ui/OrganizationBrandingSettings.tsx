'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import type { OrganizationBranding } from '@oi-manager/contracts'
import { Button } from '@/components/ui/Button'
import { useToast } from '@/components/ui/Toast'
import { getOrganizationBranding, updateOrganizationBranding } from '../api/organizationBrandingApi'
import { OrganizationBrandingFields } from './OrganizationBrandingFields'

export function OrganizationBrandingSettings({ organizationId }: { organizationId: number }) {
  const toast = useToast()
  const [branding, setBranding] = useState<OrganizationBranding | null>(null)
  const [avatarFileId, setAvatarFileId] = useState<number | null>(null)
  const [logoFileId, setLogoFileId] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const load = async () => {
    setError('')
    try { setBranding(await getOrganizationBranding(organizationId)) }
    catch { setError('学校品牌加载失败，请重试') }
  }
  useEffect(() => { void load() }, [organizationId])
  const save = async () => {
    if (!branding || (!avatarFileId && !logoFileId)) return toast.error('请先选择要更换的图片')
    setSaving(true)
    const result = await updateOrganizationBranding(organizationId, {
      ...(avatarFileId ? { avatarFileId } : {}), ...(logoFileId ? { logoFileId } : {}),
      expectedVersion: branding.version,
    })
    setSaving(false)
    if (!result.ok) return toast.error(result.error.userMessage || '学校品牌更新失败，请刷新后重试')
    setBranding(result.data)
    setAvatarFileId(null)
    setLogoFileId(null)
    toast.success('学校品牌已更新')
  }
  if (error) return <div role="alert"><p>{error}</p><Button variant="secondary" onClick={() => void load()}>重新加载</Button></div>
  if (!branding) return <p role="status">正在加载学校品牌…</p>
  return <section>
    <h2>学校品牌与专属入口</h2>
    <p>分享地址：<Link href={'/s/' + branding.slug}>/s/{branding.slug}</Link></p>
    <OrganizationBrandingFields
      avatarFileId={avatarFileId} logoFileId={logoFileId}
      avatarUrl={branding.avatarUrl} logoUrl={branding.logoUrl}
      onChange={(kind, id) => kind === 'avatar' ? setAvatarFileId(id) : setLogoFileId(id)}
    />
    <Button onClick={() => void save()} loading={saving} disabled={!avatarFileId && !logoFileId}>保存品牌</Button>
  </section>
}
