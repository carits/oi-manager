import { z } from 'zod'
import { defineApiEndpoint } from './http'

// 工作区目录与切换路由共用模块名，具体资源和操作仍由服务端逐项授权。
export const personalWorkspaceSections = ['teams', 'problems', 'contests', 'training-sessions', 'problem-lists', 'rankings', 'submissions', 'knowledge'] as const
export const organizationWorkspaceSections = ['overview', 'campus', 'management', 'teams', 'homeworks', 'contests', 'training-sessions', 'problems', 'problem-lists', 'rankings', 'submissions', 'knowledge'] as const
const studentSections = organizationWorkspaceSections.filter(section => section !== 'management' && section !== 'problems')

export function organizationModulesForRole(role?: string | null): readonly string[] {
  if (role === 'school_principal' || role === 'organization_admin' || role === 'teacher') return organizationWorkspaceSections
  return role === 'student' ? studentSections : []
}

const WorkspaceBaseSchema = z.object({
  availableModules: z.array(z.string().min(1)),
})

export const WorkspaceSummarySchema = z.discriminatedUnion('type', [
  WorkspaceBaseSchema.extend({
    type: z.literal('personal'), organizationId: z.never().optional(), organizationName: z.never().optional(),
    relationLabel: z.never().optional(),
  }),
  WorkspaceBaseSchema.extend({
    type: z.literal('platform'),
    organizationId: z.never().optional(),
    organizationName: z.string().min(1).optional(), memberRole: z.string().min(1).optional(),
    relationLabel: z.string().min(1).optional(),
  }),
  WorkspaceBaseSchema.extend({
    type: z.literal('organization'), organizationId: z.number().int().positive(), organizationName: z.string().min(1),
    organizationType: z.string().min(1), organizationMembershipId: z.number().int().positive(),
    shortName: z.string().nullable().optional(), avatarUrl: z.string().nullable().optional(),
    logoUrl: z.string().nullable().optional(), entrySlug: z.string().nullable().optional(), memberRole: z.string().min(1), relationType: z.string().min(1),
    relationLabel: z.string().min(1),
  }),
])
export type WorkspaceSummary = z.infer<typeof WorkspaceSummarySchema>

export const WorkspaceListSchema = z.object({
  workspaces: z.array(WorkspaceSummarySchema),
})
export type WorkspaceList = z.infer<typeof WorkspaceListSchema>

export const WorkspaceContracts = {
  list: defineApiEndpoint({
    key: 'workspace.list',
    method: 'GET',
    scope: 'account',
    data: WorkspaceListSchema,
  }),
} as const
