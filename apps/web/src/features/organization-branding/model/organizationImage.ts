export const BRANDING_IMAGE_LIMITS = {
  sourceBytes: 20 * 1024 * 1024,
  uploadBytes: 4 * 1024 * 1024,
  sourceMaxSide: 4096,
  sourceMinWidth: 128,
  logoMinHeight: 64,
  logoMinAspect: 1.8,
  logoMaxAspect: 8,
  logoOutputWidth: 1600,
} as const

export function clampLogoAspect(value: number) {
  return Math.min(BRANDING_IMAGE_LIMITS.logoMaxAspect, Math.max(BRANDING_IMAGE_LIMITS.logoMinAspect, Number.isFinite(value) ? value : 4))
}

export function logoCanvasSize(aspect: number) {
  const { logoOutputWidth: width, logoMinAspect, logoMaxAspect } = BRANDING_IMAGE_LIMITS
  // 四舍五入不能把边界比例推出服务端允许范围。
  const height = Math.min(Math.floor(width / logoMinAspect), Math.max(Math.ceil(width / logoMaxAspect), Math.round(width / clampLogoAspect(aspect))))
  return { width, height }
}

export function brandingImageError(message: string) {
  return Object.assign(new Error(message), { userMessage: message })
}
