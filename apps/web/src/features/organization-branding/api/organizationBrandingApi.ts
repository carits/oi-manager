import { OrganizationContracts, type EndpointBody } from '@oi-manager/contracts'
import { brandingImageError } from '../model/organizationImage'
import { accountClient, organizationClient, platformClient } from '@/lib/apiClient'

export const organizationBrandingDraftUrl = (fileId: number) => '/api/organization-branding/drafts/' + fileId

export async function uploadOrganizationBrandingDraft(kind: 'avatar' | 'logo' | 'banner', file: File) {
  const data = new FormData()
  data.append('file', file)
  const response = await accountClient.postFile<unknown>('/api/organization-branding/drafts/' + kind, data)
  if (!response.success) {
    const safeReasons = new Set([
      '原图不能超过 20 MB', '请上传 JPG、PNG 或静态 WebP 图片',
      '图片扩展名与内容不一致', '图片尺寸须在 128～4096 像素之间',
      '组织头像边长须至少 128 像素', '组织头像请使用接近正方形的图片',
      '横向品牌图宽度须至少 128、高度须至少 64 像素',
      '横向 LOGO 的宽高比须为 1.8～8', '横向品牌图的宽高比须为 1.8～8',
      '图片处理后超过 4 MB，请压缩后重试', '图片无法解码或尺寸超出限制',
    ])
    const reason = response.code === 'ORGANIZATION_BRANDING_INVALID' && response.debugMessage && safeReasons.has(response.debugMessage)
      ? response.debugMessage : response.message || '图片上传失败，请重试'
    throw brandingImageError(reason)
  }
  const parsed = OrganizationContracts.brandingUpload.data.safeParse(response.data)
  if (!parsed.success) throw brandingImageError('图片上传响应无效，请重试')
  return parsed.data
}

export type OrganizationBrandingScope = 'organization' | 'platform'

const brandingClient = (organizationId: number, scope: OrganizationBrandingScope) =>
  scope === 'platform' ? platformClient : organizationClient(String(organizationId))

export const getOrganizationBranding = (organizationId: number, scope: OrganizationBrandingScope = 'organization') =>
  brandingClient(organizationId, scope).queryContract(
    OrganizationContracts.brandingGet, '/api/organizations/' + organizationId + '/branding',
  )

export const updateOrganizationBranding = (
  organizationId: number, body: EndpointBody<typeof OrganizationContracts.brandingUpdate>, scope: OrganizationBrandingScope = 'organization',
) => brandingClient(organizationId, scope).mutateContract(
  OrganizationContracts.brandingUpdate, '/api/organizations/' + organizationId + '/branding', body,
)
