import { Router, Request, Response } from 'express'
import jwt from 'jsonwebtoken'
import type { JwtPayload, SessionJwtPayload } from '@oi-manager/shared'
import {
  AuthContracts,
  LoginRequestSchema,
  CaptchaRequestSchema,
  RecoveryRequestSchema,
  LoginResponseDataSchema,
  RegisterResponseDataSchema,
  PasswordChangeSchema,
  ProfileUpdateSchema,
  RegisterRequestSchema,
  PersonalProfilePrivacySchema,
} from '@oi-manager/contracts'
import { authenticate } from '../middleware/auth'
import { getOrganizationBrandingContext } from '../modules/organization/application/organization-branding.service'
import { validateUsername, validatePassword, validatePhone, validateEmail } from '../utils/validation'
import { getJwtSecret } from '../lib/jwtSecret'
import { clearSessionCookie, setSessionCookie } from '../lib/sessionCookie'
import { loginAccountLimiter, loginIpLimiter, passwordLimiter } from '../middleware/rateLimiter'
import logger from '../lib/logger'
import { updateRequestContext } from '../middleware/requestLogger'
import {
  changeAccountPassword,
  loadCurrentAccount,
  loginAccount,
  revokeOtherAccountSessions,
  resolveWorkspaceSwitch,
  updateAccountProfile,
  uploadAccountAvatar,
  type WorkspaceMode,
} from '../modules/auth/auth-account.service'
import {
  avatarUpload,
  cleanupAvatarTemporaryFile,
} from '../modules/auth/auth-avatar-upload'
import { sendContractData, sendContractError } from '../lib/api-contract'
import { AuthSecurityError, authBucketCount, clientNetwork, consumeCaptcha, enforceAuthRate, incrementAuthBucket, issueCaptcha, recoverAccountPassword } from '../modules/auth/auth-security.service'
import { OrganizationRegistrationError, registerAccount, registrationOrganization } from '../modules/organization-join/organization-registration.service'
import { getPersonalProfilePrivacy, updatePersonalProfilePrivacy } from '../modules/user/application/personal-profile.service'

export const authRouter = Router()

function clientIp(req: Request) {
  return req.ip || req.socket?.remoteAddress || 'unknown'
}

function renewablePayload(payload: SessionJwtPayload): SessionJwtPayload {
  return {
    userId: payload.userId,
    sessionVersion: payload.sessionVersion,
    accountRole: payload.accountRole,
    username: payload.username,
    workspaceMode: payload.workspaceMode === 'personal' ? 'personal' : 'work',
  }
}

function issueToken(res: Response, payload: SessionJwtPayload) {
  const claims = renewablePayload(payload)
  const token = jwt.sign(claims, getJwtSecret(), { expiresIn: '7d' })
  setSessionCookie(res, token)
  return token
}

authRouter.post('/captcha', async (req, res) => {
  try {
    const parsed = CaptchaRequestSchema.safeParse(req.body || {})
    if (!parsed.success) {
      return res.status(422).json({ success: false, code: 'INVALID_CAPTCHA_REQUEST', message: '验证码请求参数无效' })
    }
    const input = parsed.data
    await enforceAuthRate('captcha-network', clientNetwork(req), 100, 10 * 60_000)
    const organizationId = input.slug ? (await registrationOrganization(input.slug)).id : null
    res.setHeader('Cache-Control', 'no-store')
    sendContractData(res, AuthContracts.captcha, await issueCaptcha(req, res, {
      purpose: input.purpose, organizationId, accessible: input.accessible,
    }))
  } catch (error) {
    if (sendContractError(error, res)) return
    if (error instanceof AuthSecurityError || error instanceof OrganizationRegistrationError) {
      return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message })
    }
    logger.error('captcha_error', error)
    res.status(503).json({ success: false, code: 'AUTH_SERVICE_UNAVAILABLE', message: '验证服务暂时不可用' })
  }
})

authRouter.post('/login', loginIpLimiter, loginAccountLimiter, async (req, res) => {
  try {
    const rawInput = req.body && typeof req.body === 'object' ? req.body : {}
    if (typeof rawInput.username !== 'string' || !rawInput.username.trim()
      || typeof rawInput.password !== 'string' || !rawInput.password) {
      return res.status(400).json({ success: false, message: '请输入用户名和密码' })
    }
    const input = LoginRequestSchema.safeParse(rawInput)
    if (!input.success) {
      return res.status(400).json({ success: false, message: '用户名或密码格式无效' })
    }
    const { username, password } = input.data
    await enforceAuthRate('login-network', clientNetwork(req), 300, 60_000)
    const normalizedUsername = username.normalize('NFKC').trim().toLowerCase()
    const failedCount = await authBucketCount('login-failed', normalizedUsername, 5 * 60_000)
    if (failedCount >= 10) return res.status(429).json({ success: false, code: 'LOGIN_ACCOUNT_RATE_LIMITED', message: '该账号登录失败次数过多，请稍后再试' })
    if (failedCount >= 3) {
      if (!input.data.captcha) return res.status(403).json({ success: false, code: 'CAPTCHA_REQUIRED', message: '请完成验证码后重试' })
      await consumeCaptcha(req, { ...input.data.captcha, purpose: 'login' })
    }
    const requestedMode: WorkspaceMode = input.data.workspaceMode || 'work'
    const result = await loginAccount({
      username, password, workspaceMode: requestedMode,
      ipAddress: clientIp(req), userAgent: req.headers['user-agent'] || 'unknown',
    })
    if (!result.ok) {
      await incrementAuthBucket('login-failed', normalizedUsername, 5 * 60_000)
      logger.security('login_failed' , { action: 'login', target: username, metadata: { ip: clientIp(req) } })
      return res.status(401).json({ success: false, message: result.message })
    }
    issueToken(res, {
      userId: result.user.id,
      sessionVersion: result.user.sessionVersion,
      accountRole: result.accountRole,
      username: result.user.username,
      workspaceMode: result.workspaceMode,
    })
    updateRequestContext(req, String(result.user.id), result.user.role)
    logger.audit('login_success', {
      userId: String(result.user.id), action: 'login', target: username,
      metadata: { accountRole: result.accountRole, ip: clientIp(req) },
    })
    const responseData = LoginResponseDataSchema.parse({
      userId: result.user.id,
      accountRole: result.accountRole,
      username: result.user.username,
      workspaceMode: result.workspaceMode,
      avatar: result.user.avatar,
      next: result.isGlobalAdmin ? (result.accountRole === 'super_admin' ? '/admin' : '/platform-admin') : '/identity',
    })
    sendContractData(res, AuthContracts.login, responseData)
  } catch (error) {
    if (sendContractError(error, res)) return
    if (error instanceof AuthSecurityError) return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message })
    logger.error('login_error' , error)
    res.status(500).json({ success: false, message: '服务器错误' })
  }
})

authRouter.post('/register', async (req, res) => {
  try {
    const input = RegisterRequestSchema.safeParse(req.body || {})
    if (!input.success) return res.status(422).json({ success: false, code: 'REGISTER_INPUT_INVALID', message: '请填写完整注册信息和验证码' })
    const { username, password, captcha, context } = input.data
    const usernameCheck = validateUsername(username)
    if (!usernameCheck.valid) return res.status(422).json({ success: false, message: usernameCheck.message })
    const passwordCheck = validatePassword(password)
    if (!passwordCheck.valid) return res.status(422).json({ success: false, message: passwordCheck.message })
    await enforceAuthRate('register-network', clientNetwork(req), 100, 60 * 60_000)
    await enforceAuthRate('register-username', username.normalize('NFKC').toLowerCase(), 10, 60 * 60_000)
    const organizationId = context.kind === 'organization' ? (await registrationOrganization(context.slug)).id : null
    if (context.kind === 'organization' && context.join.mode === 'invite') {
      await enforceAuthRate('invitation-register-code', context.join.invitationCode.trim().toUpperCase(), 10, 60 * 60_000)
    }
    await consumeCaptcha(req, { ...captcha, purpose: 'register', organizationId })
    const result = await registerAccount(input.data)
    issueToken(res, {
      userId: result.user.id, sessionVersion: result.user.sessionVersion,
      accountRole: 'user', username: result.user.username, workspaceMode: 'personal',
    })
    res.setHeader('Cache-Control', 'no-store')
    sendContractData(res, AuthContracts.register, RegisterResponseDataSchema.parse({
      userId: result.user.id, accountRole: 'user', username: result.user.username,
      workspaceMode: 'personal', next: result.next, avatar: result.user.avatar,
      recoveryCodes: result.recoveryCodes,
    }))
  } catch (error) {
    if (sendContractError(error, res)) return
    if (error instanceof AuthSecurityError || error instanceof OrganizationRegistrationError) {
      return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message })
    }
    logger.error('register_error', error)
    res.status(503).json({ success: false, code: 'AUTH_SERVICE_UNAVAILABLE', message: '注册服务暂时不可用' })
  }
})

authRouter.post('/recovery', async (req, res) => {
  try {
    const input = RecoveryRequestSchema.safeParse(req.body || {})
    if (!input.success) return res.status(422).json({ success: false, code: 'RECOVERY_INPUT_INVALID', message: '请填写账号、恢复码、新密码及验证码' })
    const check = validatePassword(input.data.newPassword)
    if (!check.valid) return res.status(422).json({ success: false, message: check.message })
    await enforceAuthRate('recovery-network', clientNetwork(req), 60, 60 * 60_000)
    await enforceAuthRate('recovery-account', input.data.username.normalize('NFKC').toLowerCase(), 10, 60 * 60_000)
    await consumeCaptcha(req, { ...input.data.captcha, purpose: 'recovery' })
    const changed = await recoverAccountPassword(
      input.data.username, input.data.recoveryCode, input.data.newPassword,
    )
    if (!changed) return res.status(403).json({ success: false, code: 'RECOVERY_CODE_INVALID', message: '账号或恢复码无效' })
    res.setHeader('Cache-Control', 'no-store')
    sendContractData(res, AuthContracts.recovery, {})
  } catch (error) {
    if (sendContractError(error, res)) return
    if (error instanceof AuthSecurityError) return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message })
    logger.error('recovery_error', error)
    res.status(503).json({ success: false, code: 'AUTH_SERVICE_UNAVAILABLE', message: '恢复服务暂时不可用' })
  }
})

authRouter.get('/me', authenticate, async (req, res) => {
  try {
    const payload = (req as any).user as JwtPayload
    const result = await loadCurrentAccount(payload.userId, payload.organizationId, (req as any).authContext)
    if (result.status === 'missing') return res.status(404).json({ success: false, message: '用户不存在' })
    if (result.status === 'disabled') return res.status(401).json({ success: false, message: '该账号已被禁用' })
    const { user, membership } = result
    const branding = await getOrganizationBrandingContext(result.organizationId)
    sendContractData(res, AuthContracts.me, {
        userId: user.id,
        username: user.username,
        accountRole: user.role,
        avatar: user.avatar,
        phone: user.phone,
        email: user.email,
        bio: user.bio,
        organizationId: result.organizationId || undefined,
        organizationName: result.organizationName || undefined,
        organizationType: result.organizationType as 'school' | 'training_institution' | 'coach_studio' | undefined,
        organizationAvatarUrl: branding.organizationAvatarUrl,
        organizationLogoUrl: branding.organizationLogoUrl,
        organizationEntrySlug: branding.organizationEntrySlug,
        organizationMembershipId: membership?.id,
        organizationRole: result.organizationRole || undefined,
        organizationCapabilities: result.organizationCapabilities,
        workspaceMode: result.isGlobalAdmin ? 'work' : (payload.workspaceMode === 'personal' ? 'personal' : 'work'),
        profile: result.profile,
    })
  } catch (error) {
    if (sendContractError(error, res)) return
    logger.error('load_current_account_error', error, { userId: (req as any).user?.userId, action: 'auth_me' })
    res.status(503).json({ success: false, code: 'AUTH_SERVICE_UNAVAILABLE', message: '账号服务暂时不可用，请稍后重试' })
  }
})

authRouter.post('/switch-workspace', authenticate, async (req, res) => {
  const requestedMode = req.body?.workspaceMode
  const mode: WorkspaceMode | null = requestedMode === 'work' || requestedMode === 'personal' ? requestedMode : null
  if (!mode) {
    return res.status(400).json({ success: false, message: '无效的工作区模式' })
  }
  try {
    const payload = (req as any).user as JwtPayload
    if (mode === 'personal' && ['super_admin', 'platform_admin'].includes(payload.accountRole)) {
      return res.status(403).json({ success: false, message: '管理员不具备个人工作区' })
    }
    await resolveWorkspaceSwitch(payload.userId, mode)
    issueToken(res, { ...renewablePayload(payload), workspaceMode: mode })
    res.json({ success: true, data: { workspaceMode: mode } })
  } catch (error) {
    logger.error('switch_workspace_error', error)
    res.status(500).json({ success: false, message: '服务器错误' })
  }
})

authRouter.post('/logout', (_req, res) => {
  clearSessionCookie(res)
  sendContractData(res, AuthContracts.logout, {})
})

authRouter.put('/profile', authenticate, async (req, res) => {
  try {
    const input = ProfileUpdateSchema.safeParse(req.body || {})
    if (!input.success) return res.status(400).json({ success: false, message: '账号资料格式无效' })
    const { avatar, phone, email, bio } = input.data
    if (phone) {
      const check = validatePhone(phone)
      if (!check.valid) return res.status(400).json({ success: false, message: check.message })
    }
    if (email) {
      const check = validateEmail(email)
      if (!check.valid) return res.status(400).json({ success: false, message: check.message })
    }
    const user = await updateAccountProfile((req as any).user, { avatar, phone, email, bio })
    sendContractData(res, AuthContracts.updateProfile, {
        userId: user.id, username: user.username, accountRole: user.role, avatar: user.avatar,
        phone: user.phone, email: user.email, bio: user.bio,
    })
  } catch (error) {
    if (sendContractError(error, res)) return
    logger.error('update_profile_error', error)
    res.status(500).json({ success: false, message: '服务器错误' })
  }
})

authRouter.patch('/profile/privacy', authenticate, async (req, res) => {
  const input = PersonalProfilePrivacySchema.safeParse(req.body || {})
  if (!input.success) return res.status(400).json({ success: false, message: '隐私设置格式无效' })
  try {
    const settings = await updatePersonalProfilePrivacy((req as any).user.userId, input.data)
    sendContractData(res, AuthContracts.profilePrivacy, settings)
  } catch (error) {
    if (sendContractError(error, res)) return
    logger.error('profile_privacy_update_error', error)
    res.status(500).json({ success: false, message: '隐私设置保存失败' })
  }
})

authRouter.get('/profile/privacy', authenticate, async (req, res) => {
  try {
    const settings = await getPersonalProfilePrivacy((req as any).user.userId)
    sendContractData(res, AuthContracts.profilePrivacy, settings)
  } catch (error) {
    if (sendContractError(error, res)) return
    logger.error('profile_privacy_get_error', error)
    res.status(500).json({ success: false, message: '隐私设置读取失败' })
  }
})

authRouter.post('/avatar', authenticate, avatarUpload.single('avatar'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, message: '请上传图片文件' })
    const result = await uploadAccountAvatar((req as any).user, req.file)
    logger.audit('avatar_uploaded', {
      userId: (req as any).user.userId,
      action: 'upload_avatar',
      metadata: { fileId: result.fileId, originalName: result.originalName },
    })
    sendContractData(res, AuthContracts.uploadAvatar, { avatar: result.avatar, fileId: result.fileId })
  } catch (error) {
    cleanupAvatarTemporaryFile(req.file)
    logger.error('upload_avatar_error', error)
    res.status(500).json({ success: false, message: '服务器错误' })
  }
})

authRouter.put('/password', authenticate, passwordLimiter, async (req, res) => {
  try {
    const input = PasswordChangeSchema.safeParse(req.body || {})
    if (!input.success) return res.status(400).json({ success: false, message: '请填写完整信息' })
    const { currentPassword, newPassword } = input.data
    const check = validatePassword(newPassword)
    if (!check.valid) return res.status(400).json({ success: false, message: check.message })
    const result = await changeAccountPassword((req as any).user.userId, currentPassword, newPassword)
    if (!result.ok) return res.status(result.statusCode).json({ success: false, message: result.message })
    const payload = (req as any).user as JwtPayload
    issueToken(res, { ...renewablePayload(payload), sessionVersion: result.sessionVersion })
    sendContractData(res, AuthContracts.changePassword, {})
  } catch (error) {
    if (sendContractError(error, res)) return
    logger.error('change_password_error', error)
    res.status(500).json({ success: false, message: '服务器错误' })
  }
})

authRouter.post('/sessions/revoke', authenticate, passwordLimiter, async (req, res) => {
  try {
    const payload = (req as any).user as JwtPayload
    const sessionVersion = await revokeOtherAccountSessions(payload.userId)
    issueToken(res, { ...renewablePayload(payload), sessionVersion })
    sendContractData(res, AuthContracts.revokeSessions, {})
  } catch (error) {
    if (sendContractError(error, res)) return
    logger.error('revoke_sessions_error', error, { userId: (req as any).user?.userId, action: 'session_revoke' })
    res.status(500).json({ success: false, message: '服务器错误' })
  }
})
