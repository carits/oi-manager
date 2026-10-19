import { OrganizationContracts, type EndpointBody } from '@oi-manager/contracts'
import { accountClient, organizationClient } from '@/lib/apiClient'

export const organizationBrandingDraftUrl = (fileId: number) => '/api/organization-branding/drafts/' + fileId

export async function uploadOrganizationBrandingDraft(kind: 'avatar' | 'logo', file: File) {
  const data = new FormData()
  data.append('file', file)
  const response = await accountClient.postFile<unknown>('/api/organization-branding/drafts/' + kind, data)
  if (!response.success) throw new Error(response.message || '图片上传失败')
  const parsed = OrganizationContracts.brandingUpload.data.safeParse(response.data)
  if (!parsed.success) throw new Error('图片上传响应无效')
  return parsed.data
}

export const getOrganizationBranding = (organizationId: number) =>
  organizationClient(String(organizationId)).queryContract(
    OrganizationContracts.brandingGet, '/api/organizations/' + organizationId + '/branding',
  )

export const updateOrganizationBranding = (
  organizationId: number, body: EndpointBody<typeof OrganizationContracts.brandingUpdate>,
) => organizationClient(String(organizationId)).mutateContract(
  OrganizationContracts.brandingUpdate, '/api/organizations/' + organizationId + '/branding', body,
)
