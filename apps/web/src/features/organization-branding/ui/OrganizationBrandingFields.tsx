'use client'

import { useState } from 'react'
import { Input } from '@/components/ui/FormControls'
import { publicErrorMessage } from '@/lib/humanErrors'
import { organizationBrandingDraftUrl, uploadOrganizationBrandingDraft } from '../api/organizationBrandingApi'
import styles from './OrganizationBrandingFields.module.css'

type Kind = 'avatar' | 'logo'
type Props = {
  avatarFileId: number | null
  logoFileId: number | null
  onChange: (kind: Kind, fileId: number) => void
  avatarUrl?: string | null
  logoUrl?: string | null
}

export function OrganizationBrandingFields({ avatarFileId, logoFileId, onChange, avatarUrl, logoUrl }: Props) {
  const [uploading, setUploading] = useState<Kind | null>(null)
  const [error, setError] = useState('')
  const [previews, setPreviews] = useState<{ avatar?: string; logo?: string }>({})
  const upload = async (kind: Kind, file?: File) => {
    if (!file) return
    setUploading(kind)
    setError('')
    try {
      const result = await uploadOrganizationBrandingDraft(kind, file)
      setPreviews(current => ({ ...current, [kind]: organizationBrandingDraftUrl(result.id) }))
      onChange(kind, result.id)
    } catch (cause) {
      setError(publicErrorMessage(cause, '图片上传失败'))
    } finally {
      setUploading(null)
    }
  }
  return <fieldset className={styles.fields}>
    <legend>学校品牌</legend>
    <p>创建学校必须分别上传头像和一张横向 LOGO；旧学校可以在设置中补充。</p>
    <div className={styles.grid}>
      <label className={styles.field}>
        <strong>组织头像 *</strong>
        <span>接近正方形，用于工作区和学校卡片。</span>
        {(previews.avatar || avatarUrl) && <img className={styles.avatar} src={previews.avatar || avatarUrl || ''} alt="组织头像预览" />}
        <Input type="file" accept="image/jpeg,image/png,image/webp" disabled={uploading !== null} onChange={event => void upload('avatar', event.currentTarget.files?.[0])} />
        <small>{uploading === 'avatar' ? '上传中…' : avatarFileId ? '已上传' : '尚未上传'}</small>
      </label>
      <label className={styles.field}>
        <strong>横向 LOGO *</strong>
        <span>推荐宽高比约 4:1，用于专属入口和顶部导航。</span>
        {(previews.logo || logoUrl) && <img className={styles.logo} src={previews.logo || logoUrl || ''} alt="横向 LOGO 预览" />}
        <Input type="file" accept="image/jpeg,image/png,image/webp" disabled={uploading !== null} onChange={event => void upload('logo', event.currentTarget.files?.[0])} />
        <small>{uploading === 'logo' ? '上传中…' : logoFileId ? '已上传' : '尚未上传'}</small>
      </label>
    </div>
    {error && <p className={styles.error} role="alert">{error}</p>}
  </fieldset>
}
