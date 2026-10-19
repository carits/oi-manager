'use client'

import { useState } from 'react'
import { Input } from '@/components/ui/FormControls'
import { organizationBrandingDraftUrl } from '../api/organizationBrandingApi'
import { OrganizationImageEditor } from './OrganizationImageEditor'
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
  const [selection, setSelection] = useState<{ kind: Kind; file: File } | null>(null)
  const [error, setError] = useState('')
  const [previews, setPreviews] = useState<{ avatar?: string; logo?: string }>({})
  const choose = async (kind: Kind, file?: File) => {
    if (!file) return
    setError('')
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('请选择 JPG、PNG 或静态 WebP 图片')
      return
    }
    if (file.size > 20 * 1024 * 1024) {
      setError('原图不能超过 20 MB，请压缩后重试')
      return
    }
    try {
      if (file.type === 'image/webp') {
        const header = new Uint8Array(await file.slice(0, 24).arrayBuffer())
        if (header.length >= 21 && String.fromCharCode(...header.slice(12, 16)) === 'VP8X' && (header[20] & 2)) {
          setError('动态 WebP 不能用作学校品牌，请选择静态图片')
          return
        }
      }
      if (file.type === 'image/png') {
        const bytes = new DataView(await file.arrayBuffer())
        let offset = 8
        while (offset + 12 <= bytes.byteLength) {
          const length = bytes.getUint32(offset)
          if (length > bytes.byteLength - offset - 12) break
          const type = String.fromCharCode(...new Uint8Array(bytes.buffer, offset + 4, 4))
          if (type === 'acTL') { setError('动态 PNG 不能用作学校品牌，请选择静态图片'); return }
          if (type === 'IDAT') break
          offset += 12 + length
        }
      }
      setSelection({ kind, file })
    } catch { setError('无法读取图片文件，请重新选择') }
  }
  return <fieldset className={styles.fields}>
    <legend>学校品牌</legend>
    <p>选择图片后可调整位置、缩放并预览；确认后上传。头像用正方形，横向 LOGO 可裁切或完整留白。</p>
    <p>支持 JPG、PNG、静态 WebP；原图不超过 20 MB。头像边长至少 128 像素；横向 LOGO 宽度至少 128、高度至少 64 像素。处理后的图片不超过 4 MB。</p>
    <div className={styles.grid}>
      <label className={styles.field}>
        <strong>{avatarUrl ? '更换头像' : '上传头像'}</strong>
        <span>用于工作区和学校卡片；输出为 512×512。</span>
        {(previews.avatar || avatarUrl) && <img className={styles.avatar} src={previews.avatar || avatarUrl || ''} alt="组织头像预览" />}
        <Input type="file" accept="image/jpeg,image/png,image/webp" onChange={event => {
          void choose('avatar', event.currentTarget.files?.[0])
          event.currentTarget.value = ''
        }} />
        <small>{avatarFileId ? '新头像已上传，等待保存' : avatarUrl ? '当前头像' : '尚未上传'}</small>
      </label>
      <label className={styles.field}>
        <strong>{logoUrl ? '更换横向 LOGO' : '上传横向 LOGO'}</strong>
        <span>用于学校专属入口和导航；可选标准 4:1、超宽 6:1 或按原图比例，最长 8:1。</span>
        {(previews.logo || logoUrl) && <img className={styles.logo} src={previews.logo || logoUrl || ''} alt="横向 LOGO 预览" />}
        <Input type="file" accept="image/jpeg,image/png,image/webp" onChange={event => {
          void choose('logo', event.currentTarget.files?.[0])
          event.currentTarget.value = ''
        }} />
        <small>{logoFileId ? '新 LOGO 已上传，等待保存' : logoUrl ? '当前 LOGO' : '尚未上传'}</small>
      </label>
    </div>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {selection && <OrganizationImageEditor key={selection.kind + selection.file.name + selection.file.lastModified}
      kind={selection.kind} file={selection.file} onClose={() => setSelection(null)}
      onUploaded={(kind, id) => {
        onChange(kind, id)
        setPreviews(current => ({ ...current, [kind]: organizationBrandingDraftUrl(id) }))
      }} />}
  </fieldset>
}
