import { GuardianContracts } from '@oi-manager/contracts'
import apiClient from '@/lib/apiClient'

const path = '/api/guardian'
const encode = (value: string | number) => encodeURIComponent(String(value))

export function listGuardianLinks() {
  return apiClient.queryContract(GuardianContracts.links, path + '/links', { accountScoped: true })
}

export function getGuardianOverview(linkId: number) {
  return apiClient.queryContract(GuardianContracts.overview, path + '/links/' + encode(linkId) + '/overview', { accountScoped: true })
}

export function requestGuardianLink(body: { organizationId: number; learnerUsername: string; verificationMethod: 'guardian_request' }) {
  return apiClient.mutateContract(GuardianContracts.request, path + '/links', body, { accountScoped: true })
}

export function decideGuardianLink(linkId: number, body: { status: 'active' | 'revoked'; expectedUpdatedAt?: string; reason?: string }) {
  return apiClient.mutateContract(GuardianContracts.decide, path + '/links/' + encode(linkId), body, { accountScoped: true })
}

export function listOrganizationGuardianLinks(organizationId: string) {
  return apiClient.queryContract(GuardianContracts.managerLinks, path + '/organization-links?organizationId=' + encode(organizationId), { accountScoped: true })
}
