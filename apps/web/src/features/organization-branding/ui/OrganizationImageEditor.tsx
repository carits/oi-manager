'use client'

import { useEffect, useState } from 'react'
import Cropper from 'react-easy-crop'
import type { Area, Point } from 'react-easy-crop'
import { FormDialog } from '@/components/ui/Dialogs'
import { Button } from '@/components/ui/Button'
import { uploadOrganizationBrandingDraft } from '../api/organizationBrandingApi'
import styles from './OrganizationBrandingFields.module.css'

type Kind = 'avatar' | 'logo'
const uploadLimit = 4 * 1024 * 1024

async function renderImage(sourceUrl: string, kind: Kind, mode: 'crop' | 'contain', area: Area | null, logoAspect: number): Promise<Blob> {
  const image = new Image()
  image.src = sourceUrl
  try { await image.decode() } catch { throw new Error('图片无法解码，请更换图片') }
  const width = kind === 'avatar' ? 512 : 1600
  const height = kind === 'avatar' ? 512 : Math.round(width / logoAspect)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('浏览器无法处理图片，请换用其他浏览器')
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, width, height)
  if (mode === 'crop') {
    if (!area) throw new Error('请等待裁切区域准备完成')
    context.drawImage(image, area.x, area.y, area.width, area.height, 0, 0, width, height)
  } else {
    const scale = Math.min(width / image.naturalWidth, height / image.naturalHeight)
    const drawWidth = image.naturalWidth * scale
    const drawHeight = image.naturalHeight * scale
    context.drawImage(image, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight)
  }
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', 0.86))
  if (!blob || blob.type !== 'image/webp') throw new Error('浏览器无法导出 WebP 图片，请换用其他浏览器')
  if (blob.size > uploadLimit) throw new Error('处理后的图片仍超过 4 MB，请缩小或更换图片')
  return blob
}

export function OrganizationImageEditor({ kind, file, onClose, onUploaded }: {
  kind: Kind
  file: File
  onClose: () => void
  onUploaded: (kind: Kind, id: number) => void
}) {
  const [sourceUrl] = useState(() => URL.createObjectURL(file))
  const [mode, setMode] = useState<'crop' | 'contain'>('crop')
  const [sourceRatio, setSourceRatio] = useState(4)
  const [logoAspectMode, setLogoAspectMode] = useState<'standard' | 'wide' | 'original'>('standard')
  const [crop, setCrop] = useState<Point>({ x: 0, y: 0 })
  const [zoom, setZoom] = useState(1)
  const [area, setArea] = useState<Area | null>(null)
  const [valid, setValid] = useState(false)
  const [previewBlob, setPreviewBlob] = useState<Blob | null>(null)
  const [previewUrl, setPreviewUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    const image = new Image()
    image.src = sourceUrl
    void image.decode().then(() => {
      if (!active) return
      if (image.naturalWidth < 128 || image.naturalHeight < (kind === 'avatar' ? 128 : 64) ||
        image.naturalWidth > 4096 || image.naturalHeight > 4096) {
        setError(kind === 'avatar' ? '头像原图边长需在 128～4096 像素之间' : '横向 LOGO 原图宽度至少 128 像素、高度至少 64 像素，且均不超过 4096 像素')
      } else {
        if (kind === 'logo') {
          const ratio = image.naturalWidth / image.naturalHeight
          setSourceRatio(ratio)
          if (ratio > 4) setLogoAspectMode('original')
        }
        setValid(true)
      }
    }).catch(() => { if (active) setError('图片无法解码，请选择 JPG、PNG 或静态 WebP') })
    return () => { active = false; URL.revokeObjectURL(sourceUrl) }
  }, [kind, sourceUrl])
  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl) }, [previewUrl])

  const logoAspect = logoAspectMode === 'standard' ? 4 : logoAspectMode === 'wide' ? 6 : Math.min(8, Math.max(1.8, sourceRatio))
  const reset = () => { setCrop({ x: 0, y: 0 }); setZoom(1); setArea(null); setError('') }
  const makePreview = async () => {
    setBusy(true); setError('')
    try {
      const blob = await renderImage(sourceUrl, kind, mode, area, logoAspect)
      setPreviewBlob(blob)
      setPreviewUrl(URL.createObjectURL(blob))
    } catch (cause) { setError(cause instanceof Error ? cause.message : '图片处理失败，请重试') }
    finally { setBusy(false) }
  }
  const upload = async () => {
    if (!previewBlob) return
    setBusy(true); setError('')
    try {
      const result = await uploadOrganizationBrandingDraft(kind,
        new File([previewBlob], `organization-${kind}.webp`, { type: 'image/webp' }))
      onUploaded(kind, result.id)
      onClose()
    } catch (cause) { setError(cause instanceof Error ? cause.message : '图片上传失败，请重试') }
    finally { setBusy(false) }
  }
  const isPreview = Boolean(previewBlob)
  return <FormDialog isOpen onClose={onClose} title={kind === 'avatar' ? '调整学校头像' : '调整横向 LOGO'}
    description="先调整并预览，确认后才上传；关闭不会更改已保存的图片。"
    size="lg" dirty loading={busy} footer={requestClose => <>
      <Button type="button" variant="secondary" onClick={requestClose} disabled={busy}>取消</Button>
      <Button type="button" onClick={() => void (isPreview ? upload() : makePreview())}
        disabled={!valid || (!isPreview && mode === 'crop' && !area)} loading={busy}>
        {isPreview ? '确认上传' : '预览结果'}
      </Button>
    </>}>
    <div className={styles.editor}>
      {!isPreview ? <>
        {kind === 'logo' && <div className={styles.mode} role="group" aria-label="图片呈现方式">
          <Button type="button" variant={mode === 'crop' ? 'primary' : 'secondary'} onClick={() => { setMode('crop'); reset() }}>拖动裁切</Button>
          <Button type="button" variant={mode === 'contain' ? 'primary' : 'secondary'} onClick={() => setMode('contain')}>完整保留并留白</Button>
        </div>}
        {kind === 'logo' && <div className={styles.mode} role="group" aria-label="横向 LOGO 比例">
          <Button type="button" variant={logoAspectMode === 'standard' ? 'primary' : 'secondary'} onClick={() => { setLogoAspectMode('standard'); reset() }}>标准 4:1</Button>
          <Button type="button" variant={logoAspectMode === 'wide' ? 'primary' : 'secondary'} onClick={() => { setLogoAspectMode('wide'); reset() }}>超宽 6:1</Button>
          <Button type="button" variant={logoAspectMode === 'original' ? 'primary' : 'secondary'} onClick={() => { setLogoAspectMode('original'); reset() }}>按原图比例</Button>
        </div>}
        {mode === 'crop' ? <>
          <div className={styles.cropViewport} data-kind={kind}>
            <Cropper image={sourceUrl} crop={crop} zoom={zoom} aspect={kind === 'avatar' ? 1 : logoAspect}
              onCropChange={setCrop} onZoomChange={setZoom} onCropAreaChange={(_percent, pixels) => setArea(pixels)}
              cropperProps={{ tabIndex: 0, 'aria-label': '裁切区域，可使用方向键移动图片' }} />
          </div>
          <label className={styles.zoomLabel}>缩放
            <input type="range" min="1" max="3" step="0.05" value={zoom}
              onChange={event => setZoom(Number(event.target.value))} aria-label="缩放图片" />
          </label>
          <Button type="button" variant="secondary" onClick={reset}>重置位置和缩放</Button>
        </> : <div className={styles.containViewport}><img src={sourceUrl} alt="完整保留的图片预览" /></div>}
        <p>{kind === 'avatar' ? '头像输出为 512×512。' : `横向 LOGO 输出为 1600×${Math.round(1600 / logoAspect)}；原图比例约 ${sourceRatio.toFixed(1)}:1（最多 8:1），留白背景为白色。`}</p>
      </> : <>
        <div className={styles.resultPreview} data-kind={kind}><img src={previewUrl} alt="上传前的最终图片预览" /></div>
        <p>确认后上传此图。学校品牌仍需点击页面上的“保存品牌”才会正式生效。</p>
        <Button type="button" variant="secondary" onClick={() => { setPreviewBlob(null); setPreviewUrl('') }}>返回调整</Button>
      </>}
      {error && <p className={styles.error} role="alert">{error}</p>}
    </div>
  </FormDialog>
}
