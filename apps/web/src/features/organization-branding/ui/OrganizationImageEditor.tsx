'use client'

import { useEffect, useState } from 'react'
import Cropper from 'react-easy-crop'
import type { Area, Point } from 'react-easy-crop'
import { FormDialog } from '@/components/ui/Dialogs'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/FormControls'
import { publicErrorMessage } from '@/lib/humanErrors'
import { uploadOrganizationBrandingDraft } from '../api/organizationBrandingApi'
import { BRANDING_IMAGE_LIMITS, brandingImageError, clampLogoAspect, logoCanvasSize } from '../model/organizationImage'
import styles from './OrganizationBrandingFields.module.css'

type Kind = 'avatar' | 'logo' | 'banner'

async function renderImage(sourceUrl: string, kind: Kind, mode: 'crop' | 'contain', area: Area | null, logoAspect: number): Promise<Blob> {
  const image = new Image()
  image.src = sourceUrl
  try { await image.decode() } catch { throw brandingImageError('图片无法解码，请更换图片') }
  const { width, height } = kind === 'avatar' ? { width: 512, height: 512 } : logoCanvasSize(logoAspect)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw brandingImageError('浏览器无法处理图片，请换用其他浏览器')
  context.fillStyle = 'white'
  context.fillRect(0, 0, width, height)
  if (mode === 'crop') {
    if (!area) throw brandingImageError('请等待裁切区域准备完成')
    context.drawImage(image, area.x, area.y, area.width, area.height, 0, 0, width, height)
  } else {
    const scale = Math.min(width / image.naturalWidth, height / image.naturalHeight)
    const drawWidth = image.naturalWidth * scale
    const drawHeight = image.naturalHeight * scale
    context.drawImage(image, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight)
  }
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', 0.86))
  if (!blob || blob.type !== 'image/webp') throw brandingImageError('浏览器无法导出 WebP 图片，请换用其他浏览器')
  if (blob.size > BRANDING_IMAGE_LIMITS.uploadBytes) throw brandingImageError('处理后的图片仍超过 4 MB，请缩小或更换图片')
  return blob
}

export function OrganizationImageEditor({ kind, file, onClose, onUploaded, saveActionLabel, uploadFile }: {
  kind: Kind
  file: File
  onClose: () => void
  onUploaded: (kind: Kind, id: number) => void
  saveActionLabel: string
  uploadFile?: (file: File) => Promise<{ id: number }>
}) {
  const [sourceUrl] = useState(() => URL.createObjectURL(file))
  const [mode, setMode] = useState<'crop' | 'contain'>(kind === 'avatar' ? 'crop' : 'contain')
  const [sourceRatio, setSourceRatio] = useState(4)
  const [aspectInput, setAspectInput] = useState('4')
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
      const limits = BRANDING_IMAGE_LIMITS
      if (image.naturalWidth < limits.sourceMinWidth || image.naturalHeight < (kind === 'avatar' ? 128 : limits.logoMinHeight) ||
        image.naturalWidth > limits.sourceMaxSide || image.naturalHeight > limits.sourceMaxSide) {
        setError(kind === 'avatar' ? '头像原图边长需在 128～4096 像素之间' : '横向 LOGO 原图宽度至少 128 像素、高度至少 64 像素，且均不超过 4096 像素')
      } else {
        if ((kind === 'logo' || kind === 'banner')) {
          const ratio = image.naturalWidth / image.naturalHeight
          setSourceRatio(ratio)
          setAspectInput(String(Number(clampLogoAspect(ratio).toFixed(3))))
        }
        setValid(true)
      }
    }).catch(() => { if (active) setError('图片无法解码，请选择 JPG、PNG 或静态 WebP') })
    return () => { active = false; URL.revokeObjectURL(sourceUrl) }
  }, [kind, sourceUrl])
  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl) }, [previewUrl])

  const aspectValue = Number(aspectInput)
  const aspectValid = kind === 'avatar' || (Number.isFinite(aspectValue) && aspectValue >= BRANDING_IMAGE_LIMITS.logoMinAspect && aspectValue <= BRANDING_IMAGE_LIMITS.logoMaxAspect)
  const logoAspect = clampLogoAspect(aspectValue)
  const output = logoCanvasSize(logoAspect)
  const reset = () => { setCrop({ x: 0, y: 0 }); setZoom(1); setError('') }
  const changeAspect = (value: string) => { setAspectInput(value); reset() }
  const makePreview = async () => {
    setBusy(true); setError('')
    try {
      const blob = await renderImage(sourceUrl, kind, mode, area, logoAspect)
      setPreviewBlob(blob)
      setPreviewUrl(URL.createObjectURL(blob))
    } catch (cause) { setError(publicErrorMessage(cause, '图片处理失败，请重试')) }
    finally { setBusy(false) }
  }
  const upload = async () => {
    if (!previewBlob) return
    setBusy(true); setError('')
    try {
      const outputFile = new File([previewBlob], `organization-${kind}.webp`, { type: 'image/webp' })
      const result = uploadFile
        ? await uploadFile(outputFile)
        : await uploadOrganizationBrandingDraft(kind, outputFile)
      onUploaded(kind, result.id)
      onClose()
    } catch (cause) { setError(publicErrorMessage(cause, '图片上传失败，请重试')) }
    finally { setBusy(false) }
  }
  const isPreview = Boolean(previewBlob)
  return <FormDialog isOpen onClose={onClose} title={kind === 'avatar' ? '调整组织头像' : kind === 'banner' ? '调整横向横幅' : '调整横向 LOGO'}
    description="先调整并预览，确认后才上传；关闭不会更改已保存的图片。"
    size="lg" dirty loading={busy} footer={requestClose => <>
      <Button type="button" variant="secondary" onClick={requestClose} disabled={busy}>取消</Button>
      <Button type="button" onClick={() => void (isPreview ? upload() : makePreview())}
        disabled={!valid || !aspectValid || (!isPreview && mode === 'crop' && !area)} loading={busy}>
        {isPreview ? '确认上传' : '预览结果'}
      </Button>
    </>}>
    <div className={styles.editor}>
      {!isPreview ? <>
        {(kind === 'logo' || kind === 'banner') && <>
          <div className={styles.mode} role="group" aria-label="图片呈现方式">
            <Button type="button" aria-pressed={mode === 'contain'} variant={mode === 'contain' ? 'primary' : 'secondary'} onClick={() => setMode('contain')}>完整保留并留白</Button>
            <Button type="button" aria-pressed={mode === 'crop'} variant={mode === 'crop' ? 'primary' : 'secondary'} onClick={() => { setMode('crop'); reset() }}>拖动裁切</Button>
          </div>
          <label className={styles.aspectLabel}>画布宽高比
            <Input type="number" min={BRANDING_IMAGE_LIMITS.logoMinAspect} max={BRANDING_IMAGE_LIMITS.logoMaxAspect} step="0.001"
              value={aspectInput} onChange={event => changeAspect(event.target.value)} aria-label="画布宽高比" aria-invalid={!aspectValid} />
            <span>: 1</span>
          </label>
          <Input type="range" min={BRANDING_IMAGE_LIMITS.logoMinAspect} max={BRANDING_IMAGE_LIMITS.logoMaxAspect} step="0.01"
            value={logoAspect} onChange={event => changeAspect(event.target.value)} aria-label="拖动调整画布比例" />
          <div className={styles.mode} role="group" aria-label="常用画布比例">
            <Button type="button" variant="secondary" onClick={() => changeAspect(String(Number(clampLogoAspect(sourceRatio).toFixed(3))))}>按原图比例</Button>
            <Button type="button" variant="secondary" onClick={() => changeAspect('4')}>4:1</Button>
            <Button type="button" variant="secondary" onClick={() => changeAspect('6')}>6:1</Button>
          </div>
          <p>可输入或拖动选择 1.8:1～8:1 内的任意比例；常用比例仅为快捷选项。</p>
          {!aspectValid && <p className={styles.error} role="alert">画布宽高比须在 1.8～8 之间。</p>}
        </>}
        {mode === 'crop' ? <>
          <div className={styles.cropViewport} data-kind={kind}>
            <Cropper image={sourceUrl} crop={crop} zoom={zoom} aspect={kind === 'avatar' ? 1 : logoAspect}
              onCropChange={setCrop} onZoomChange={setZoom} onCropAreaChange={(_percent, pixels) => setArea(pixels)}
              cropperProps={{ tabIndex: 0, 'aria-label': '裁切区域，可使用方向键移动图片' }} />
          </div>
          <label className={styles.zoomLabel}>缩放
            <Input type="range" min="1" max="3" step="0.05" value={zoom}
              onChange={event => setZoom(Number(event.target.value))} aria-label="缩放图片" />
          </label>
          <Button type="button" variant="secondary" onClick={reset}>重置位置和缩放</Button>
        </> : <div className={styles.containViewport}>
          <svg className={styles.containCanvas} viewBox={`0 0 ${output.width} ${output.height}`} role="img" aria-label="完整保留的图片预览">
            <rect width={output.width} height={output.height} fill="white" />
            <image href={sourceUrl} width={output.width} height={output.height} preserveAspectRatio="xMidYMid meet" />
          </svg>
        </div>}
        <p>{kind === 'avatar' ? '头像输出为 512×512。' : `当前输出 ${output.width}×${output.height} 像素；原图比例约 ${sourceRatio.toFixed(3)}:1，留白背景为白色。`}</p>
      </> : <>
        <div className={styles.resultPreview} data-kind={kind}><img src={previewUrl} alt="上传前的最终图片预览" /></div>
        <p>确认后上传此图。点击页面上的“{saveActionLabel}”后才会正式生效。</p>
        <Button type="button" variant="secondary" onClick={() => { setPreviewBlob(null); setPreviewUrl('') }}>返回调整</Button>
      </>}
      {error && <p className={styles.error} role="alert">{error}</p>}
    </div>
  </FormDialog>
}
