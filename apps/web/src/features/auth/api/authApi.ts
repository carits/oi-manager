import {
  AuthContracts,
  type ProfileUpdate,
  type EndpointBody,
} from '@oi-manager/contracts'
import { accountClient, ApiError, organizationClient, type ApiClientOptions } from '@/lib/apiClient'

export async function loginAccount(username: string, password: string, captcha?: { challengeId: string; answer: string }) {
  const result = await accountClient.mutateContract(AuthContracts.login, '/api/auth/login', {
    username,
    password,
    ...(captcha ? { captcha } : {}),
  })
  if (!result.ok && result.error.status === 401) {
    return {
      ok: false as const,
      error: new ApiError({
        kind: 'http',
        status: 401,
        code: result.error.code,
        userMessage: '用户名或密码错误',
        requestId: result.error.requestId,
        retryable: false,
      }),
    }
  }
  return result
}

export function requestCaptcha(input: EndpointBody<typeof AuthContracts.captcha>) {
  return accountClient.mutateContract(AuthContracts.captcha, '/api/auth/captcha', input)
}

export function registerAccount(input: EndpointBody<typeof AuthContracts.register>) {
  return accountClient.mutateContract(AuthContracts.register, '/api/auth/register', input)
}

export function recoverAccount(input: EndpointBody<typeof AuthContracts.recovery>) {
  return accountClient.mutateContract(AuthContracts.recovery, '/api/auth/recovery', input)
}

export function loadCurrentAccount(
  organizationId?: string | number,
  options: Pick<ApiClientOptions, 'suppressOrganizationUnavailableEvent'> = {},
) {
  const client = organizationId ? organizationClient(String(organizationId)) : accountClient
  return client.queryContract(AuthContracts.me, '/api/auth/me', { retry: false, ...options })
}

export function logoutAccount() {
  return accountClient.mutateContract(AuthContracts.logout, '/api/auth/logout', {})
}

export function updateAccountProfile(input: ProfileUpdate) {
  return accountClient.mutateContract(AuthContracts.updateProfile, '/api/auth/profile', input)
}

export async function uploadAccountAvatar(file: File) {
  const formData = new FormData()
  formData.append('avatar', file)
  const response = await accountClient.postFile<unknown>('/api/auth/avatar', formData)
  if (!response.success) return response
  const parsed = AuthContracts.uploadAvatar.data.safeParse(response.data)
  if (!parsed.success) return {
    success: false as const,
    status: response.status,
    message: '服务器返回的头像信息无效',
    errorKind: 'invalid_response' as const,
    requestId: response.requestId,
  }
  return { ...response, data: parsed.data }
}

export function changeAccountPassword(currentPassword: string, newPassword: string) {
  return accountClient.mutateContract(AuthContracts.changePassword, '/api/auth/password', {
    currentPassword,
    newPassword,
  })
}

export function revokeOtherSessions() {
  return accountClient.mutateContract(AuthContracts.revokeSessions, '/api/auth/sessions/revoke', {})
}

export function loadProfilePrivacy() {
  return accountClient.queryContract(AuthContracts.profilePrivacy, '/api/auth/profile/privacy', { retry: false })
}

export function updateProfilePrivacy(input: EndpointBody<typeof AuthContracts.profilePrivacy>) {
  return accountClient.mutateContract(AuthContracts.profilePrivacy, '/api/auth/profile/privacy', input)
}
