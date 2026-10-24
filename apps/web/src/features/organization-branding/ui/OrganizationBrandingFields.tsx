'use client'

import { useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { BRANDING_IMAGE_LIMITS } from '../model/organizationImage'
import { Input } from '@/components/ui/FormControls'
import { organizationBrandingDraftUrl } from '../api/organizationBrandingApi'
import { OrganizationImageEditor } from './OrganizationImageEditor'
import styles from './OrganizationBrandingFields.module.css'

type Kind = 'avatar' | 'logo' | 'banner'
type Props = {
  avatarFileId: number | null
  logoFileId: number | null
  bannerFileId?: number | null
  onChange: (kind: Kind, fileId: number) => void
  avatarUrl?: string | null
  logoUrl?: string | null
  bannerUrl?: string | null
  enableBanner?: boolean
  saveActionLabel?: '保存品牌' | '提交申请' | '创建学校'
}

export function OrganizationBrandingFields({ avatarFileId, logoFileId, bannerFileId = null, onChange, avatarUrl, logoUrl, bannerUrl, enableBanner = false, saveActionLabel = '保存品牌' }: Props) {
  const avatarInput = useRef<HTMLInputElement>(null)
  const logoInput = useRef<HTMLInputElement>(null)
  const bannerInput = useRef<HTMLInputElement>(null)
  const [fileNames, setFileNames] = useState<{ avatar?: string; logo?: string; banner?: string }>({})
  const [selection, setSelection] = useState<{ kind: Kind; file: File } | null>(null)
  const [error, setError] = useState('')
  const [previews, setPreviews] = useState<{ avatar?: string; logo?: string; banner?: string }>({})
  const choose = async (kind: Kind, file?: File) => {
    if (!file) return
    setError('')
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('请选择 JPG、PNG 或静态 WebP 图片')
      return
    }
    if (file.size > BRANDING_IMAGE_LIMITS.sourceBytes) {
      setError('原图不能超过 20 MB，请压缩后重试')
      return
    }
    try {
      if (file.type === 'image/webp') {
        const header = new Uint8Array(await file.slice(0, 24).arrayBuffer())
        if (header.length >= 21 && String.fromCharCode(...header.slice(12, 16)) === 'VP8X' && (header[20] & 2)) {
          setError('动态 WebP 不能用作组织品牌，请选择静态图片')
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
          if (type === 'acTL') { setError('动态 PNG 不能用作组织品牌，请选择静态图片'); return }
          if (type === 'IDAT') break
          offset += 12 + length
        }
      }
      setSelection({ kind, file })
    } catch { setError('无法读取图片文件，请重新选择') }
  }
  return <fieldset className={styles.fields}>
    <legend>组织品牌</legend>
    <p>选择图片后可调整位置、缩放并预览；确认后上传。头像用正方形，横向 LOGO 可裁切或完整留白。</p>
    <p>支持 JPG、PNG、静态 WebP；原图不超过 20 MB。头像边长至少 128 像素；横向 LOGO 宽度至少 128、高度至少 64 像素；宽、高均不超过 4096 像素。处理后的图片不超过 4 MB。</p>
    <div className={styles.grid}>
      <div className={styles.field}>
        <strong>{avatarUrl ? '更换头像' : '上传头像'}</strong>
        <span>用于工作区和组织卡片；输出为 512×512。</span>
        {(previews.avatar || avatarUrl) && <img className={styles.avatar} src={previews.avatar || avatarUrl || ''} alt="组织头像预览" />}
        <Button type="button" variant="secondary" onClick={() => avatarInput.current?.click()}>选择头像图片</Button>
        <Input ref={avatarInput} hidden aria-label="头像图片文件" type="file" accept="image/jpeg,image/png,image/webp" onChange={event => {
          void choose('avatar', event.currentTarget.files?.[0])
          event.currentTarget.value = ''
        }} />
        <small>{avatarFileId ? `已准备：${fileNames.avatar || '头像'}，点击“${saveActionLabel}”后生效` : avatarUrl ? '当前头像' : '尚未上传'}</small>
      </div>
      <div className={styles.field}>
        <strong>{logoUrl ? '更换横向 LOGO' : '上传横向 LOGO'}</strong>
        <span>用于组织专属入口和导航；默认完整保留原图；画布比例可在 1.8:1～8:1 内自由调整，也可拖动裁切。</span>
        {(previews.logo || logoUrl) && <img className={styles.logo} src={previews.logo || logoUrl || ''} alt="横向 LOGO 预览" />}
        <Button type="button" variant="secondary" onClick={() => logoInput.current?.click()}>选择横向 LOGO 图片</Button>
        <Input ref={logoInput} hidden aria-label="横向 LOGO 图片文件" type="file" accept="image/jpeg,image/png,image/webp" onChange={event => {
          void choose('logo', event.currentTarget.files?.[0])
          event.currentTarget.value = ''
        }} />
        <small>{logoFileId ? `已准备：${fileNames.logo || '横向 LOGO'}，点击“${saveActionLabel}”后生效` : logoUrl ? '当前 LOGO' : '尚未上传'}</small>
      </div>
      {enableBanner && <div className={styles.field}>
        <strong>{bannerUrl ? '更换横向横幅' : '上传横向横幅'}</strong>
        <span>用于组织首页横幅；支持 1.8:1～8:1 比例，超出范围会提示调整。</span>
        {(previews.banner || bannerUrl) && <img className={styles.logo} src={previews.banner || bannerUrl || ''} alt="横向横幅预览" />}
        <Button type="button" variant="secondary" onClick={() => bannerInput.current?.click()}>选择横向横幅图片</Button>
        <Input ref={bannerInput} hidden aria-label="横向横幅图片文件" type="file" accept="image/jpeg,image/png,image/webp" onChange={event => {
          void choose('banner', event.currentTarget.files?.[0])
          event.currentTarget.value = ''
        }} />
        <small>{bannerFileId ? '已准备：' + (fileNames.banner || '横向横幅') + '，点击“' + saveActionLabel + '”后生效' : bannerUrl ? '当前横幅' : '尚未上传'}</small>
      </div>}
    </div>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {selection && <OrganizationImageEditor key={selection.kind + selection.file.name + selection.file.lastModified}
      kind={selection.kind} file={selection.file} saveActionLabel={saveActionLabel} onClose={() => setSelection(null)}
      onUploaded={(kind, id) => {
        onChange(kind, id)
        setFileNames(current => ({ ...current, [kind]: selection.file.name }))
        setPreviews(current => ({ ...current, [kind]: organizationBrandingDraftUrl(id) }))
      }} />}
  </fieldset>
}
