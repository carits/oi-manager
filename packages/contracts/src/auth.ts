import { z } from 'zod'
import { PersonalProfilePrivacySchema } from './personal-profile'
import {
  AccountRoleSchema,
  OrganizationMembershipRoleSchema,
} from './identity'
import { defineApiEndpoint } from './http'
import { OrganizationTypeSchema } from './organization'

const InternalIdSchema = z.number().int().positive().max(2147483647)

export const LoginRequestSchema = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(256),
  workspaceMode: z.enum(['work', 'personal']).optional(),
  captcha: z.object({ challengeId: z.string().uuid(), answer: z.string().trim().min(1).max(16) }).strict().optional(),
}).strict()
export type LoginRequestContract = z.infer<typeof LoginRequestSchema>

/** Browser authentication is Cookie-only. A bearer token is never returned. */
export const LoginResponseDataSchema = z.object({
  userId: InternalIdSchema,
  accountRole: z.enum(['user', 'platform_admin', 'super_admin']),
  username: z.string().min(1),
  workspaceMode: z.enum(['work', 'personal']),
  avatar: z.string().nullable().optional(),
  next: z.string().startsWith('/'),
})
export type LoginResponseData = z.infer<typeof LoginResponseDataSchema>

export const CurrentAccountSchema = z.object({
  userId: InternalIdSchema,
  username: z.string().min(1),
  accountRole: AccountRoleSchema,
  avatar: z.string().nullable().optional(),
  phone: z.string().nullable().optional(),
  email: z.string().nullable().optional(),
  bio: z.string().nullable().optional(),
  organizationId: InternalIdSchema.optional(),
  organizationName: z.string().min(1).optional(),
  organizationType: OrganizationTypeSchema.optional(),
  organizationAvatarUrl: z.string().nullable().optional(),
  organizationLogoUrl: z.string().nullable().optional(),
  organizationEntrySlug: z.string().nullable().optional(),
  organizationMembershipId: InternalIdSchema.optional(),
  organizationRole: OrganizationMembershipRoleSchema.optional(),
  organizationCapabilities: z.array(z.string().min(1)).optional(),
  workspaceMode: z.enum(['work', 'personal']).optional(),
  profile: z.unknown().optional(),
})
export type CurrentAccount = z.infer<typeof CurrentAccountSchema>

export const AccountProfileSchema = z.object({
  userId: InternalIdSchema,
  username: z.string().min(1),
  accountRole: AccountRoleSchema,
  avatar: z.string().nullable().optional(),
  phone: z.string().nullable().optional(),
  email: z.string().nullable().optional(),
  bio: z.string().nullable().optional(),
})
export type AccountProfile = z.infer<typeof AccountProfileSchema>

export const AvatarUploadResultSchema = z.object({
  avatar: z.string().min(1),
  fileId: InternalIdSchema,
})

const EmptyResultSchema = z.object({})
export const CaptchaAnswerSchema = z.object({
  challengeId: z.string().uuid(),
  answer: z.string().trim().min(1).max(16),
}).strict()

export const CaptchaRequestSchema = z.object({
  purpose: z.enum(['register', 'login', 'recovery']),
  slug: z.string().min(1).max(100).optional(),
  accessible: z.boolean().optional(),
}).strict()
export const CaptchaResultSchema = z.object({
  challengeId: z.string().uuid(),
  expiresAt: z.string().datetime(),
  imageDataUrl: z.string().startsWith('data:image/png;base64,').optional(),
  accessiblePrompt: z.string().optional(),
})

export const RegisterRequestSchema = z.object({
  username: z.string().trim().min(3).max(20).regex(/^[A-Za-z0-9_]+$/),
  password: z.string().min(6).max(256),
  captcha: CaptchaAnswerSchema,
  context: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('personal') }).strict(),
    z.object({
      kind: z.literal('organization'),
      slug: z.string().min(1).max(100),
      join: z.discriminatedUnion('mode', [
        z.object({ mode: z.literal('invite'), invitationCode: z.string().min(8).max(128) }).strict(),
        z.object({ mode: z.literal('open'), realName: z.string().trim().min(1).max(80),
          requestedRole: z.literal('student'), message: z.string().max(500).optional() }).strict(),
        z.object({ mode: z.literal('approval'), realName: z.string().trim().min(1).max(80),
          requestedRole: z.literal('student'), message: z.string().max(500).optional() }).strict(),
      ]),
    }).strict(),
  ]),
}).strict()
export const RegisterResponseDataSchema = LoginResponseDataSchema.extend({
  recoveryCodes: z.array(z.string().min(12)).length(8),
})

export const RecoveryRequestSchema = z.object({
  username: z.string().trim().min(1).max(64),
  recoveryCode: z.string().trim().min(12).max(64),
  newPassword: z.string().min(6).max(256),
  captcha: CaptchaAnswerSchema,
}).strict()

export const ProfileUpdateSchema = z.object({
  avatar: z.string().nullable().optional(),
  phone: z.string().max(32).nullable().optional(),
  email: z.string().max(320).nullable().optional(),
  bio: z.string().max(2000).nullable().optional(),
})
export type ProfileUpdate = z.infer<typeof ProfileUpdateSchema>

export const PasswordChangeSchema = z.object({
  currentPassword: z.string().min(1).max(256),
  newPassword: z.string().min(6).max(256),
})

export const AuthContracts = {
  login: defineApiEndpoint({
    key: 'auth.login', method: 'POST', scope: 'account',
    data: LoginResponseDataSchema, body: LoginRequestSchema,
  }),
  captcha: defineApiEndpoint({
    key: 'auth.captcha', method: 'POST', scope: 'account',
    data: CaptchaResultSchema, body: CaptchaRequestSchema,
  }),
  register: defineApiEndpoint({
    key: 'auth.register', method: 'POST', scope: 'account',
    data: RegisterResponseDataSchema, body: RegisterRequestSchema,
  }),
  recovery: defineApiEndpoint({
    key: 'auth.recovery', method: 'POST', scope: 'account',
    data: EmptyResultSchema, body: RecoveryRequestSchema,
  }),
  me: defineApiEndpoint({
    key: 'auth.me', method: 'GET', scope: 'context', data: CurrentAccountSchema,
  }),
  logout: defineApiEndpoint({
    key: 'auth.logout', method: 'POST', scope: 'account',
    data: EmptyResultSchema, body: z.object({}),
  }),
  updateProfile: defineApiEndpoint({
    key: 'auth.profile.update', method: 'PUT', scope: 'account',
    data: AccountProfileSchema, body: ProfileUpdateSchema,
  }),
  profilePrivacy: defineApiEndpoint({
    key: 'auth.profile.privacy', method: 'PATCH', scope: 'account',
    data: PersonalProfilePrivacySchema, body: PersonalProfilePrivacySchema,
  }),
  uploadAvatar: defineApiEndpoint({
    key: 'auth.avatar.upload', method: 'POST', scope: 'account',
    data: AvatarUploadResultSchema,
  }),
  changePassword: defineApiEndpoint({
    key: 'auth.password.change', method: 'PUT', scope: 'account',
    data: EmptyResultSchema, body: PasswordChangeSchema,
  }),
  revokeSessions: defineApiEndpoint({
    key: 'auth.sessions.revoke', method: 'POST', scope: 'account',
    data: EmptyResultSchema, body: z.object({}),
  }),
} as const
