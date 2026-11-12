'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Input } from '@/components/ui/FormControls'
import type { OrganizationBranding } from '@oi-manager/contracts'
import { Button } from '@/components/ui/Button'
import { DetailDialog } from '@/components/ui/Dialogs'
import { copyText } from '@/lib/clipboard'
import { organizationShareUrl } from '../model/organizationShare'
import { useToast } from '@/components/ui/Toast'
import { getOrganizationBranding, updateOrganizationBranding, type OrganizationBrandingScope } from '../api/organizationBrandingApi'
import styles from './OrganizationBrandingSettings.module.css'
import { OrganizationBrandingFields } from './OrganizationBrandingFields'
import { getOrganizationTerms } from '@/lib/organizationTerms'

export function OrganizationBrandingSettings({ organizationId, scope = 'organization' }: { organizationId: number; scope?: OrganizationBrandingScope }) {
  const toast = useToast()
  const [branding, setBranding] = useState<OrganizationBranding | null>(null)
  const [avatarFileId, setAvatarFileId] = useState<number | null>(null)
  const [logoFileId, setLogoFileId] = useState<number | null>(null)
  const [bannerFileId, setBannerFileId] = useState<number | null>(null)
  const [slugDraft, setSlugDraft] = useState('')
  const [shareUrl, setShareUrl] = useState('')
  const [slugError, setSlugError] = useState('')
  const [error, setError] = useState('')
  const terms = getOrganizationTerms(branding?.organizationType)
  const [saving, setSaving] = useState(false)
  const load = useCallback(async () => {
    setError('')
    try { const next = await getOrganizationBranding(organizationId, scope); setBranding(next); setSlugDraft(next.slug) }
    catch { setError('组织品牌加载失败，请重试') }
  }, [organizationId, scope])
  useEffect(() => { void load() }, [load])
  useEffect(() => { setShareUrl('') }, [organizationId, scope, branding?.slug])
  const share = () => {
    if (!branding) return
    try { setShareUrl(organizationShareUrl(window.location.origin, branding.slug)) }
    catch { toast.error('分享链接生成失败，请重新打开当前页面后重试') }
  }
  const copyShare = async () => {
    try { await copyText(shareUrl); toast.success('分享链接已复制') }
    catch { toast.error('未能自动复制，请选中链接后手动复制') }
  }
  const save = async () => {
    if (!branding || (!avatarFileId && !logoFileId && !bannerFileId)) return toast.error('请先选择要更换的图片')
    setSaving(true)
    const result = await updateOrganizationBranding(organizationId, {
      ...(avatarFileId ? { avatarFileId } : {}), ...(logoFileId ? { logoFileId } : {}), ...(bannerFileId ? { bannerFileId } : {}),
      expectedVersion: branding.version,
    }, scope)
    setSaving(false)
    if (!result.ok) return toast.error(result.error.userMessage || '组织品牌更新失败，请刷新后重试')
    setBranding(result.data)
    setAvatarFileId(null)
    setLogoFileId(null)
    setBannerFileId(null)
    toast.success('组织品牌已更新')
  }

  const saveSlug = async () => {
    if (!branding) return
    const slug = slugDraft.trim().toLowerCase()
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length < 3 || slug.length > 48) {
      setSlugError('请输入 3～48 位小写英文字母、数字或连字符；不能以连字符开头或结尾')
      return
    }
    setSlugError('')
    setSaving(true)
    try {
      const result = await updateOrganizationBranding(organizationId, { slug, expectedVersion: branding.version }, scope)
      if (!result.ok) return toast.error(result.error.userMessage || '分享地址更新失败，请刷新后重试')
      setBranding(result.data)
      setSlugDraft(result.data.slug)
      toast.success('分享地址已更新，旧链接已失效')
    } finally { setSaving(false) }
  }
  if (error) return <div role="alert"><p>{error}</p><Button variant="secondary" onClick={() => void load()}>重新加载</Button></div>
  if (!branding) return <p role="status">正在加载组织品牌…</p>
  return <section>
    <h2>{terms.organization}品牌与专属入口</h2>
    <div className={styles.slugEditor}>
      <div className={styles.shareActions}>
        <p className={styles.slugLink}>组织专属入口：<Link href={'/' + branding.slug}>/{branding.slug}</Link></p>
        <Button variant="secondary" onClick={share} disabled={saving}>分享</Button>
      </div>
      <label htmlFor="organization-share-slug">修改{terms.organization}专属入口后缀</label>
      <Input id="organization-share-slug" value={slugDraft} maxLength={48} autoComplete="off"
        aria-describedby="organization-share-slug-help" aria-invalid={Boolean(slugError)}
        onChange={event => { setSlugDraft(event.target.value.toLowerCase()); setSlugError('') }} />
      <p id="organization-share-slug-help">地址直接位于网站根路径；可使用小写英文字母、数字和连字符。修改后旧链接立即失效。</p>
      {slugError && <p role="alert">{slugError}</p>}
      <div><Button variant="secondary" onClick={() => void saveSlug()} loading={saving}
        disabled={slugDraft.trim() === branding.slug || !slugDraft.trim()}>保存分享地址</Button></div>
    </div>
    <DetailDialog isOpen={Boolean(shareUrl)} onClose={() => setShareUrl('')} title="分享组织入口" size="md"
      description="按当前访问地址生成链接；更换域名后，重新点击分享即可。"
      footer={<><Button variant="secondary" onClick={() => setShareUrl('')}>关闭</Button><Button onClick={() => void copyShare()}>复制链接</Button></>}>
      <label htmlFor="organization-entry-share-link">分享链接</label>
      <Input id="organization-entry-share-link" value={shareUrl} readOnly onFocus={event => event.currentTarget.select()} />
    </DetailDialog>
    <OrganizationBrandingFields
      avatarFileId={avatarFileId} logoFileId={logoFileId} bannerFileId={bannerFileId}
      avatarUrl={branding.avatarUrl} logoUrl={branding.logoUrl} bannerUrl={branding.bannerUrl} enableBanner
      onChange={(kind, id) => kind === 'avatar' ? setAvatarFileId(id) : kind === 'logo' ? setLogoFileId(id) : setBannerFileId(id)}
    />
    <Button onClick={() => void save()} loading={saving} disabled={!avatarFileId && !logoFileId && !bannerFileId}>保存品牌</Button>
  </section>
}
