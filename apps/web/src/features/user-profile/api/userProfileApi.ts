import { IdentityContracts, OrganizationContracts, PersonalProfileContracts, PersonalLearningContracts, type ProfileUserType } from '@oi-manager/contracts'
import apiClient from '@/lib/apiClient'

export function getPublicUserProfile(userId: string, userType: ProfileUserType, organizationId?: string | null) {
  const normalizedOrgId = organizationId && /^[1-9]\d*$/.test(organizationId) ? organizationId : null
  return apiClient.queryContract(
    IdentityContracts.publicProfile,
    `/api/users/${encodeURIComponent(userId)}/profile?userType=${encodeURIComponent(userType)}`,
    normalizedOrgId
      ? { headers: { 'x-oi-organization-id': normalizedOrgId }, suppressOrganizationUnavailableEvent: true }
      : { accountScoped: true },
  )
}


export function getPersonalProfileOverview(userId: string) {
  return apiClient.queryContract(
    PersonalProfileContracts.overview,
    `/api/users/${encodeURIComponent(userId)}/profile/overview`,
    { anonymous: true },
  )
}

export interface PersonalHomeDashboard {
  invitations: Array<{ id: number; invitedAt: string; team: { id: number; name: string } }>
  contests: Array<{ id: number; title: string; startTime: string; endTime: string; status: string }>
}

export function getPersonalHomeDashboard() {
  return apiClient.query<PersonalHomeDashboard>('/api/me/overview', { accountScoped: true })
}

export function getPersonalLearningTasks() {
  return apiClient.queryContract(PersonalLearningContracts.tasks, '/api/me/learning-tasks', { accountScoped: true })
}

export function getOrganizationLearningTasks() {
  return apiClient.queryContract(OrganizationContracts.learningTasks, '/api/me/organization-learning-tasks')
}
