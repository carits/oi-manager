import { OrganizationContracts, type EndpointBody, type OrganizationJoinApplicationStatus, type OrganizationManagedInvitation, type OrganizationManagedJoinApplication } from '@oi-manager/contracts'
import { accountClient, apiClient } from '@/lib/apiClient'

const encoded = (value: string | number) => encodeURIComponent(String(value))
const transferPermissionsPath = (organizationId: string, membershipId: string) =>
  '/api/organizations/' + encoded(organizationId) + '/members/' + encoded(membershipId) + '/transfer-permissions'
export const getMemberTransferPermissions = (organizationId: string, membershipId: string) =>
  apiClient.queryContract(OrganizationContracts.memberTransferPermissions, transferPermissionsPath(organizationId,membershipId))
export const setMemberTransferPermission = (organizationId: string, membershipId: string, body: EndpointBody<typeof OrganizationContracts.updateMemberTransferPermission>) =>
  apiClient.mutateContract(OrganizationContracts.updateMemberTransferPermission, transferPermissionsPath(organizationId,membershipId), body)

export type OrganizationJoinApplication = OrganizationManagedJoinApplication
export type OrganizationInvitation = OrganizationManagedInvitation
export type OrganizationTeacherOption = { membershipId: string; name: string }
export type JoinDecisionBody = EndpointBody<typeof OrganizationContracts.decideJoinApplication>
export type InvitationBody = EndpointBody<typeof OrganizationContracts.createManagedInvitation>

export const getMyOrganizations = () => accountClient.queryContract(OrganizationContracts.mine, '/api/me/organizations')
export const searchOrganizations = (query: string) => accountClient.queryContract(OrganizationContracts.directory, `/api/organizations?q=${encoded(query)}&page=1&pageSize=50`)
export const getMyOrganizationCreationApplications = () => accountClient.queryContract(OrganizationContracts.listMyCreationApplications, '/api/me/organization-creation-applications?page=1&pageSize=20')
export const createOrganizationJoinApplication = (body: EndpointBody<typeof OrganizationContracts.createJoinApplication>) => accountClient.mutateContract(OrganizationContracts.createJoinApplication, '/api/organization-join-applications', body)
export const cancelOrganizationJoinApplication = (id: string | number) => accountClient.mutateContract(OrganizationContracts.cancelJoinApplication, `/api/organization-join-applications/${encoded(id)}/cancel`, {})
export const respondOrganizationInvitation = (id: string | number, action: 'accept' | 'decline') => accountClient.mutateContract(OrganizationContracts.respondInvitation, `/api/organization-invitations/${encoded(id)}/${action}`, {})
export const createOrganizationApplication = (body: EndpointBody<typeof OrganizationContracts.createOrganizationApplication>, idempotencyKey: string) => accountClient.mutateContract(OrganizationContracts.createOrganizationApplication, '/api/organization-creation-applications', body, { headers: { 'Idempotency-Key': idempotencyKey } })
export const cancelOrganizationApplication = (id: string, idempotencyKey: string) => accountClient.mutateContract(OrganizationContracts.cancelOrganizationApplication, `/api/organization-creation-applications/${encoded(id)}/cancel`, {}, { headers: { 'Idempotency-Key': idempotencyKey } })
export const getOrganizationJoinApplications = (organizationId: string, query: { page?: number; pageSize?: number; status?: OrganizationJoinApplicationStatus | 'all'; role?: 'student' | 'teacher'; q?: string } = {}) => {
  const params = new URLSearchParams({ page: String(query.page || 1), pageSize: String(query.pageSize || 20) })
  if (query.status === 'all') {
    // “全部”必须省略状态参数，交给服务端返回全部历史记录。
  } else {
    params.set('status', query.status || 'pending')
  }
  if (query.role) params.set('role', query.role)
  if (query.q) params.set('q', query.q)
  return apiClient.queryContract(OrganizationContracts.managedJoinApplications, '/api/organizations/' + encoded(organizationId) + '/join-applications?' + params.toString())
}
export const decideOrganizationJoinApplication = (organizationId: string, applicationId: string, decision: 'approve' | 'reject', body: JoinDecisionBody) => apiClient.mutateContract(OrganizationContracts.decideJoinApplication, '/api/organizations/' + encoded(organizationId) + '/join-applications/' + encoded(applicationId) + '/' + (decision === 'approve' ? 'approve' : 'reject'), body)
export const createOrganizationInvitation = (organizationId: string, body: InvitationBody) =>
  apiClient.mutateContract(OrganizationContracts.createManagedInvitation, '/api/organizations/' + encoded(organizationId) + '/invitations', body)
export const getOrganizationInvitations = (organizationId: string, query: { page?: number; pageSize?: number; status?: string } = {}) => {
  const params = new URLSearchParams({ page: String(query.page || 1), pageSize: String(query.pageSize || 20) })
  if (query.status) params.set('status', query.status)
  return apiClient.queryContract(OrganizationContracts.managedInvitations, '/api/organizations/' + encoded(organizationId) + '/invitations?' + params.toString())
}
export const revokeOrganizationInvitation = (organizationId: string, invitationId: string) => apiClient.mutateContract(OrganizationContracts.revokeManagedInvitation, `/api/organizations/${encoded(organizationId)}/invitations/${encoded(invitationId)}/revoke`, {})
export const createRegistrationInvitations = (organizationId: string, body: EndpointBody<typeof OrganizationContracts.createRegistrationInvitations>) =>
  apiClient.mutateContract(OrganizationContracts.createRegistrationInvitations, `/api/organizations/${encoded(organizationId)}/registration-invitations`, body)
export const listRegistrationInvitations = (organizationId: string, query: { page?: number; pageSize?: number } = {}) => {
  const params = new URLSearchParams({ page: String(query.page || 1), pageSize: String(query.pageSize || 20) })
  return apiClient.queryContract(OrganizationContracts.listRegistrationInvitations, '/api/organizations/' + encoded(organizationId) + '/registration-invitations?' + params.toString())
}
export const revokeRegistrationInvitation = (organizationId: string, invitationId: number) =>
  apiClient.mutateContract(OrganizationContracts.revokeRegistrationInvitation, `/api/organizations/${encoded(organizationId)}/registration-invitations/${encoded(invitationId)}/revoke`, {})
export const redeemRegistrationInvitation = (slug: string, invitationCode: string) =>
  accountClient.mutateContract(OrganizationContracts.redeemRegistrationInvitation, `/api/organization-entries/${encoded(slug)}/redeem-invitation`, { invitationCode })
export const getOrganizationCampus = (organizationId: string) => apiClient.queryContract(OrganizationContracts.campusSummary, `/api/organizations/${encoded(organizationId)}/members/campus`)
export const getOrganizationInbox = (organizationId: string) => apiClient.queryContract(OrganizationContracts.organizationInbox, '/api/organizations/' + encoded(organizationId) + '/members/inbox')
export const updateOrganizationCampus = (organizationId: string, body: EndpointBody<typeof OrganizationContracts.updateCampus>) => apiClient.mutateContract(OrganizationContracts.updateCampus, `/api/organizations/${encoded(organizationId)}/members/campus`, body)
export const updateOrganizationCampusAnnouncement = (organizationId: string, announcement: string) => apiClient.mutateContract(OrganizationContracts.updateCampusAnnouncement, `/api/organizations/${encoded(organizationId)}/members/campus/announcement`, { announcement })
export const getOrganizationTeacherOptions = (organizationId: string, query: { page?: number; pageSize?: number; q?: string; status?: string; role?: string } = {}) => {
  const params = new URLSearchParams({ page: String(query.page ?? 1), pageSize: String(query.pageSize ?? 100) })
  if (query.q) params.set('q', query.q)
  if (query.status) params.set('status', query.status)
  if (query.role) params.set('role', query.role)
  return apiClient.queryContract(OrganizationContracts.teacherOptions, `/api/organizations/${encoded(organizationId)}/members/teachers?${params}`)
}
export const createOrganizationTeacher = (organizationId: string, body: EndpointBody<typeof OrganizationContracts.createTeacher>) => apiClient.mutateContract(OrganizationContracts.createTeacher, `/api/organizations/${encoded(organizationId)}/members/teachers`, body)
export const updateOrganizationTeacher = (organizationId: string, profileId: string, body: EndpointBody<typeof OrganizationContracts.updateTeacher>) => apiClient.mutateContract(OrganizationContracts.updateTeacher, `/api/organizations/${encoded(organizationId)}/members/teachers/${encoded(profileId)}`, body)
export const updateOrganizationTeacherStatus = (organizationId: string, profileId: string, status: 'active' | 'disabled') => apiClient.mutateContract(OrganizationContracts.updateTeacherStatus, `/api/organizations/${encoded(organizationId)}/members/teachers/${encoded(profileId)}/status`, { status })
export const archiveOrganizationTeacher = (organizationId: string, profileId: string) => apiClient.mutateContract(OrganizationContracts.archiveTeacher, `/api/organizations/${encoded(organizationId)}/members/teachers/${encoded(profileId)}`, undefined)
export const transferOrganizationPrincipal = (organizationId: string, newPrincipalMembershipId: string) => apiClient.mutateContract(OrganizationContracts.transferPrincipal, `/api/organizations/${encoded(organizationId)}/members/principal-transfer`, { newPrincipalMembershipId })
export const getPendingOrganizationPrincipalTransfers = (organizationId: string) =>
  apiClient.queryContract(OrganizationContracts.pendingPrincipalTransfers, '/api/organizations/' + encoded(organizationId) + '/members/principal-transfer/pending')
export const acceptOrganizationPrincipalTransfer = (organizationId: string, transferId: number) =>
  apiClient.mutateContract(OrganizationContracts.acceptPrincipalTransfer, '/api/organizations/' + encoded(organizationId) + '/members/principal-transfer/' + encoded(transferId) + '/accept', {})
export const declineOrganizationPrincipalTransfer = (organizationId: string, transferId: number) =>
  apiClient.mutateContract(OrganizationContracts.declinePrincipalTransfer, '/api/organizations/' + encoded(organizationId) + '/members/principal-transfer/' + encoded(transferId) + '/decline', {})

export const getLearnerCoachAssignments = (organizationId: string, learnerMembershipId: string | number) =>
  apiClient.queryContract(OrganizationContracts.learnerCoachAssignments, `/api/organizations/${encoded(organizationId)}/members/learners/${encoded(learnerMembershipId)}/coaches?learnerMembershipId=${encoded(learnerMembershipId)}`)
export const assignLearnerCoach = (organizationId: string, learnerMembershipId: string | number, body: EndpointBody<typeof OrganizationContracts.assignLearnerCoach>) =>
  apiClient.mutateContract(OrganizationContracts.assignLearnerCoach, `/api/organizations/${encoded(organizationId)}/members/learners/${encoded(learnerMembershipId)}/coaches`, body)
export const endLearnerCoachAssignment = (organizationId: string, learnerMembershipId: string | number, assignmentId: string | number, body: EndpointBody<typeof OrganizationContracts.endLearnerCoach>) =>
  apiClient.mutateContract(OrganizationContracts.endLearnerCoach, `/api/organizations/${encoded(organizationId)}/members/learners/${encoded(learnerMembershipId)}/coaches/${encoded(assignmentId)}`, body)
export const getOrganizationLearnerDetail = (organizationId: string, profileId: string) => apiClient.queryContract(OrganizationContracts.learnerDetail, `/api/organizations/${encoded(organizationId)}/members/students/${encoded(profileId)}/detail`)
export const getOrganizationLearnerDetailByMembership = (organizationId: string, membershipId: string | number) => apiClient.queryContract(OrganizationContracts.learnerDetail, '/api/organizations/' + encoded(organizationId) + '/members/learners/' + encoded(membershipId) + '/detail')
export const getOrganizationStudentOptions = (organizationId: string, query: { page: number; pageSize: number; q?: string; grade?: string; teamId?: string; status?: string; coach?: 'unassigned'; headTeacherMembershipId?: string }) => {
  const params = new URLSearchParams({ page: String(query.page), pageSize: String(query.pageSize) })
  if (query.q) params.set('q', query.q)
  if (query.grade) params.set('grade', query.grade)
  if (query.teamId) params.set('teamId', query.teamId)
  if (query.status) params.set('status', query.status)
  if (query.coach) params.set('coach', query.coach)
  if (query.headTeacherMembershipId) params.set('headTeacherMembershipId', query.headTeacherMembershipId)
  return apiClient.queryContract(OrganizationContracts.studentOptions, `/api/organizations/${encoded(organizationId)}/members/students?${params}`)
}
export const previewOrganizationLearnerImport = (organizationId: string, body: EndpointBody<typeof OrganizationContracts.learnerImportPreview>) =>
  apiClient.mutateContract(OrganizationContracts.learnerImportPreview, `/api/organizations/${encoded(organizationId)}/members/students/import/preview`, body)
export const confirmOrganizationLearnerImport = (organizationId: string, body: EndpointBody<typeof OrganizationContracts.learnerImportConfirm>) =>
  apiClient.mutateContract(OrganizationContracts.learnerImportConfirm, `/api/organizations/${encoded(organizationId)}/members/students/import/confirm`, body)
export const createOrganizationStudent = (organizationId: string, body: EndpointBody<typeof OrganizationContracts.createStudent>) => apiClient.mutateContract(OrganizationContracts.createStudent, `/api/organizations/${encoded(organizationId)}/members/students`, body)
export const updateOrganizationStudent = (organizationId: string, profileId: string, body: EndpointBody<typeof OrganizationContracts.updateStudent>) => apiClient.mutateContract(OrganizationContracts.updateStudent, `/api/organizations/${encoded(organizationId)}/members/students/${encoded(profileId)}`, body)
export const updateOrganizationStudentStatus = (organizationId: string, profileId: string, status: 'active' | 'disabled') => apiClient.mutateContract(OrganizationContracts.updateStudentStatus, `/api/organizations/${encoded(organizationId)}/members/students/${encoded(profileId)}/status`, { status })
export const archiveOrganizationStudent = (organizationId: string, profileId: string) => apiClient.mutateContract(OrganizationContracts.archiveStudent, `/api/organizations/${encoded(organizationId)}/members/students/${encoded(profileId)}`, undefined)
export const restoreOrganizationStudent = (organizationId: string, profileId: string) => apiClient.mutateContract(OrganizationContracts.restoreStudent, `/api/organizations/${encoded(organizationId)}/members/students/${encoded(profileId)}/restore`, undefined)
export const updateOrganizationJoinPolicy = (organizationId: string, joinPolicy: EndpointBody<typeof OrganizationContracts.updateJoinPolicy>['joinPolicy']) => apiClient.mutateContract(OrganizationContracts.updateJoinPolicy, `/api/organizations/${encoded(organizationId)}/join-policy`, { joinPolicy })
