import { z } from 'zod'
import { DateTimeWireSchema, defineApiEndpoint, PaginationQuerySchema } from './http'
import { PersonalLearningFeedSchema } from './personal-profile'

const NullableTextSchema = z.string().nullable()
const NumericIdSchema = z.number().int().positive()

export const OrganizationTypeSchema = z.enum(['school', 'training_institution', 'coach_studio'])
export type OrganizationType = z.infer<typeof OrganizationTypeSchema>

export const OrganizationJoinPolicySchema = z.enum(['open', 'approval', 'invite_only', 'closed'])
export const OrganizationJoinApplicationStatusSchema = z.enum(['pending', 'approved', 'rejected', 'cancelled'])
export type OrganizationJoinApplicationStatus = z.infer<typeof OrganizationJoinApplicationStatusSchema>
export const OrganizationRelationshipSchema = z.object({
  id: z.number().int().positive(),
  type: z.enum(['membership', 'application', 'invitation']),
  status: z.string().min(1),
  memberRole: z.string().optional(),
}).passthrough()

export const OrganizationDirectoryItemSchema = z.object({
  id: z.number().int().positive(),
  name: z.string().min(1),
  shortName: z.string().nullable().optional(),
  type: OrganizationTypeSchema,
  region: z.string().nullable().optional(),
  schoolType: z.string().nullable().optional(),
  schoolNature: z.string().nullable().optional(),
  educationFocus: z.string().nullable().optional(),
  focus: z.string().nullable().optional(),
  joinPolicy: OrganizationJoinPolicySchema,
  relationship: OrganizationRelationshipSchema.nullable().optional(),
})
export type OrganizationDirectoryItem = z.infer<typeof OrganizationDirectoryItemSchema>

export const OrganizationDirectoryPageSchema = z.object({
  items: z.array(OrganizationDirectoryItemSchema),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
})

const OrganizationRelationSchema = z.object({
  id: z.number().int().positive(),
  status: z.string().min(1),
  memberRole: z.string().optional(),
  requestedRole: z.string().optional(),
  createdAt: DateTimeWireSchema,
  Organization: z.object({ id: z.number().int().positive(), name: z.string().min(1), type: OrganizationTypeSchema.optional() }).passthrough(),
}).passthrough()
export type OrganizationRelation = z.infer<typeof OrganizationRelationSchema>

const JoinApplicationActionSchema = z.object({
  id: NumericIdSchema,
  organizationId: NumericIdSchema,
  userId: NumericIdSchema,
  requestedRole: z.enum(['student', 'teacher']),
  requestedRelationType: z.enum(['enrolled', 'preselected', 'employee', 'external_coach']),
  realName: z.string().min(1),
  status: z.string().min(1),
  createdAt: DateTimeWireSchema,
}).passthrough()

export const MyOrganizationsSchema = z.object({
  memberships: z.array(OrganizationRelationSchema),
  applications: z.array(OrganizationRelationSchema),
  invitations: z.array(OrganizationRelationSchema),
})
export type MyOrganizations = z.infer<typeof MyOrganizationsSchema>

export const OrganizationCreationApplicationStatusSchema = z.enum(['pending', 'approved', 'rejected', 'cancelled'])
export const OrganizationBrandingSchema = z.object({
  organizationId: NumericIdSchema,
  organizationType: OrganizationTypeSchema,
  slug: z.string().min(1),
  avatarUrl: z.string().nullable(),
  logoUrl: z.string().nullable(),
  bannerUrl: z.string().nullable(),
  displayMode: z.enum(['logo', 'banner']),
  version: z.number().int().positive(),
})
export type OrganizationBranding = z.infer<typeof OrganizationBrandingSchema>

export const OrganizationEntrySchema = OrganizationBrandingSchema.extend({
  name: z.string().min(1),
  joinPolicy: OrganizationJoinPolicySchema,
})
export type OrganizationEntry = z.infer<typeof OrganizationEntrySchema>

export const OrganizationCreationApplicationSchema = z.object({
  id: NumericIdSchema,
  organizationType: OrganizationTypeSchema,
  name: z.string().min(1),
  shortName: z.string().nullable().optional(),
  region: z.string().nullable().optional(),
  schoolType: z.string().nullable().optional(),
  schoolNature: z.string().nullable().optional(),
  educationSystem: z.string().nullable().optional(),
  applicantRealName: z.string().min(1),
  avatarFileId: NumericIdSchema.nullable().optional(),
  logoFileId: NumericIdSchema.nullable().optional(),
  bannerFileId: NumericIdSchema.nullable().optional(),
  applicantTitle: z.string().nullable().optional(),
  contactPerson: z.string().nullable().optional(),
  contactPhone: z.string().nullable().optional(),
  contactEmail: z.string().nullable().optional(),
  description: z.string(),
  evidenceData: z.unknown().optional(),
  status: OrganizationCreationApplicationStatusSchema,
  reviewedAt: DateTimeWireSchema.nullable().optional(),
  decisionMessage: z.string().nullable().optional(),
  createdOrganizationId: NumericIdSchema.nullable().optional(),
  createdAt: DateTimeWireSchema,
  updatedAt: DateTimeWireSchema,
})
export type OrganizationCreationApplication = z.infer<typeof OrganizationCreationApplicationSchema>

export const OrganizationCreationApplicationPageSchema = z.object({
  items: z.array(OrganizationCreationApplicationSchema),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  totalPages: z.number().int().nonnegative(),
})

const PlatformDirectoryStatusSchema = z.enum(['pending', 'verified', 'hidden', 'legacy'])
const PlatformSchoolPrincipalSchema = z.object({
  id: NumericIdSchema, name: z.string().min(1), title: NullableTextSchema.optional(),
  email: NullableTextSchema.optional(), user: z.object({ username: z.string() }).nullable().optional(),
})
const PlatformSchoolReferenceSummarySchema = z.object({
  Membership: z.number().int().nonnegative(), Team: z.number().int().nonnegative(),
  Training: z.number().int().nonnegative(), ProblemList: z.number().int().nonnegative(),
  Problem: z.number().int().nonnegative(), Submission: z.number().int().nonnegative(),
  JoinApplications: z.number().int().nonnegative(), Invitations: z.number().int().nonnegative(),
})
export const PlatformSchoolSchema = z.object({
  id: NumericIdSchema, schoolId: NumericIdSchema, organizationId: NumericIdSchema,
  name: z.string().min(1), shortName: NullableTextSchema.optional(), region: NullableTextSchema,
  schoolType: NullableTextSchema, schoolNature: NullableTextSchema.optional(), educationSystem: NullableTextSchema,
  contactPerson: NullableTextSchema, contactPhone: NullableTextSchema, contactEmail: NullableTextSchema,
  status: z.string(), directoryStatus: PlatformDirectoryStatusSchema, updatedAt: DateTimeWireSchema, createdAt: DateTimeWireSchema,
  principal: PlatformSchoolPrincipalSchema.nullable(), _count: z.object({ students: z.number().int().nonnegative() }),
  referenceSummary: PlatformSchoolReferenceSummarySchema.optional(),
}).passthrough()
export type PlatformSchool = z.infer<typeof PlatformSchoolSchema>

const PlatformSchoolStudentSchema = z.object({
  id: NumericIdSchema, name: z.string(), enrollmentYear: z.number().int().nullable(), rating: z.number(),
  user: z.object({ username: z.string() }), headTeacher: z.object({ name: z.string() }).nullable(),
})
export type PlatformSchoolStudent = z.infer<typeof PlatformSchoolStudentSchema>

const PlatformSchoolTeacherSchema = z.object({
  id: NumericIdSchema, name: z.string(), title: NullableTextSchema, email: NullableTextSchema, phone: NullableTextSchema,
  user: z.object({ id: NumericIdSchema, username: z.string(), organizationRole: z.string(), status: z.string() }),
})
export type PlatformSchoolTeacher = z.infer<typeof PlatformSchoolTeacherSchema>

export const PlatformOrganizationCreationApplicationSchema = OrganizationCreationApplicationSchema.extend({
  internalReviewNote: z.string().nullable().optional(),
  evidenceData: z.object({ note: z.string().optional() }).nullable().optional(),
  Applicant: z.object({ username: z.string(), status: z.string(), accountRole: z.string().optional() }),
  ReviewedBy: z.object({ username: z.string() }).nullable().optional(),
}).passthrough()
export type PlatformOrganizationCreationApplication = z.infer<typeof PlatformOrganizationCreationApplicationSchema>

const PlatformOrganizationCreationApplicationPageSchema = z.object({
  items: z.array(PlatformOrganizationCreationApplicationSchema), total: z.number().int().nonnegative(),
  pending: z.number().int().nonnegative(), page: z.number().int().positive(), pageSize: z.number().int().positive(),
  totalPages: z.number().int().nonnegative(),
})

const PlatformSchoolProfileBodySchema = z.object({
  name: z.string().trim().min(1).max(100), region: NullableTextSchema.optional(), schoolType: NullableTextSchema.optional(),
  educationSystem: z.string().min(1).optional(), contactPerson: NullableTextSchema.optional(),
  contactPhone: NullableTextSchema.optional(), contactEmail: NullableTextSchema.optional(),
})

const PlatformPrincipalBodySchema = z.object({
  username: z.string().trim().min(3).max(80), password: z.string().min(8).max(200),
  teacherName: z.string().trim().min(1).max(80), teacherTitle: z.string().max(80).optional(),
  email: z.string().max(160).optional(), phone: z.string().max(30).optional(),
})

const PlatformSchoolCreateBodySchema = PlatformSchoolProfileBodySchema.extend({
  avatarFileId: NumericIdSchema, logoFileId: NumericIdSchema.optional(), bannerFileId: NumericIdSchema.optional(),
  username: z.string().trim().min(3).max(80), password: z.string().min(8).max(200),
  teacherName: z.string().trim().min(1).max(80), teacherTitle: z.string().max(80).optional(),
  schoolType: z.string().optional(), educationSystem: z.string().default('6-3-3'),
})

export const OrganizationManagedJoinApplicationSchema = z.object({
  id: NumericIdSchema,
  realName: z.string(),
  requestedRole: z.enum(['student', 'teacher']),
  requestedRelationType: z.string(),
  profileData: z.record(z.string(), z.unknown()).nullable().optional(),
  message: z.string().nullable().optional(),
  status: OrganizationJoinApplicationStatusSchema,
  createdAt: DateTimeWireSchema,
  decisionMessage: z.string().nullable().optional(),
  internalReviewNote: z.string().nullable().optional(),
  User: z.object({ username: z.string(), avatar: z.string().nullable().optional() }),
})
export type OrganizationManagedJoinApplication = z.infer<typeof OrganizationManagedJoinApplicationSchema>

export const OrganizationManagedInvitationSchema = z.object({
  id: NumericIdSchema,
  memberRole: z.enum(['student', 'teacher']),
  relationType: z.string(),
  status: z.string(),
  createdAt: DateTimeWireSchema,
  expiresAt: DateTimeWireSchema.nullable().optional(),
  User: z.object({ username: z.string(), avatar: z.string().nullable().optional() }).optional(),
})
export type OrganizationManagedInvitation = z.infer<typeof OrganizationManagedInvitationSchema>

const ManagedPageSchema = <T extends z.ZodTypeAny>(item: T) => z.object({
  items: z.array(item), total: z.number().int().nonnegative(), pending: z.number().int().nonnegative(),
  page: z.number().int().positive(), pageSize: z.number().int().positive(),
})

const OrganizationEducationSystemDetailSchema = z.object({
  primaryYears: z.number().int().optional(),
  middleYears: z.number().int().optional(),
  highYears: z.number().int().optional(),
}).nullable()

export const OrganizationProfileSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('school'),
    schoolType: NullableTextSchema,
    schoolNature: NullableTextSchema,
    educationSystem: NullableTextSchema,
    educationSystemDetail: OrganizationEducationSystemDetailSchema,
  }),
  z.object({
    type: z.literal('training_institution'),
    educationFocus: NullableTextSchema,
  }),
  z.object({
    type: z.literal('coach_studio'),
    focus: NullableTextSchema,
  }),
])

export const OrganizationProfileSummarySchema = z.object({
  id: NumericIdSchema,
  organizationType: OrganizationTypeSchema,
  name: z.string().min(1),
  shortName: NullableTextSchema,
  description: NullableTextSchema,
  announcement: NullableTextSchema,
  region: NullableTextSchema,
  contactPerson: NullableTextSchema,
  contactPhone: NullableTextSchema,
  contactEmail: NullableTextSchema,
  contactMasked: z.boolean(),
  status: z.string(),
  joinPolicy: OrganizationJoinPolicySchema,
  owner: z.object({ name: z.string(), title: NullableTextSchema.optional() }).nullable(),
  profile: OrganizationProfileSchema,
}).passthrough()

export const OrganizationCampusSummarySchema = OrganizationProfileSummarySchema
export type OrganizationProfileSummary = z.infer<typeof OrganizationProfileSummarySchema>

const CampusUpdateBodySchema = z.object({
  name: z.string().trim().min(1).max(100), shortName: NullableTextSchema.optional(),
  description: NullableTextSchema.optional(), region: NullableTextSchema.optional(),
  schoolType: NullableTextSchema.optional(), schoolNature: NullableTextSchema.optional(),
  educationSystem: z.enum(['6-3-3', '5-4-3', '6-3', '5-4', 'custom']).optional(),
  educationSystemDetail: z.object({
    primaryYears: z.number().int().min(0).max(9).optional(),
    middleYears: z.number().int().min(0).max(9).optional(),
    highYears: z.number().int().min(0).max(9).optional(),
  }).nullable().optional(),
  educationFocus: NullableTextSchema.optional(), focus: NullableTextSchema.optional(),
  contactPerson: NullableTextSchema.optional(), contactPhone: NullableTextSchema.optional(), contactEmail: NullableTextSchema.optional(),
})

export const OrganizationTeacherSchema = z.object({
  id: z.string().min(1), membershipId: NumericIdSchema, userId: NumericIdSchema, name: z.string().min(1),
  title: NullableTextSchema, email: NullableTextSchema, phone: NullableTextSchema,
  status: z.string(), profileStatus: z.string(), membershipStatus: z.string(), memberRole: z.string(),
  user: z.object({ id: NumericIdSchema, username: z.string(), avatar: NullableTextSchema.optional(), status: z.string() }),
})

export const OrganizationTeacherOptionPageSchema = z.object({
  data: z.array(OrganizationTeacherSchema),
  total: z.number().int().nonnegative(), page: z.number().int().positive(), pageSize: z.number().int().positive(),
  totalPages: z.number().int().nonnegative(),
}).passthrough()

const TeacherProfileBodySchema = z.object({
  name: z.string().trim().min(1).max(80), title: NullableTextSchema.optional(), email: NullableTextSchema.optional(),
  phone: NullableTextSchema.optional(), avatar: NullableTextSchema.optional(), bio: NullableTextSchema.optional(),
}).strict()

const CreateTeacherBodySchema = TeacherProfileBodySchema.extend({
  username: z.string().trim().min(1).max(80), password: z.string().min(6).max(200),
})

const MemberStatusBodySchema = z.object({ status: z.enum(['active', 'disabled']) })

export const OrganizationStudentSchema = z.object({
  id: NumericIdSchema, membershipId: NumericIdSchema, userId: NumericIdSchema, name: z.string().min(1),
  gender: NullableTextSchema, enrollmentYear: z.number().int().nullable(), rating: z.number(), status: z.string(), profileStatus: z.string(), membershipStatus: z.string(),
  headTeacherMembershipId: NumericIdSchema.nullable(),
  coachAssignmentVersion: z.number().int().nonnegative(),
  headTeacher: z.object({ id: NumericIdSchema, name: z.string() }).nullable(),
  user: z.object({ id: NumericIdSchema, username: z.string(), avatar: NullableTextSchema.optional(), status: z.string() }),
})

export const OrganizationLearnerCoachAssignmentSchema = z.object({
  id: NumericIdSchema,
  organizationId: NumericIdSchema,
  learnerMembershipId: NumericIdSchema,
  coachMembershipId: NumericIdSchema,
  assignmentType: z.enum(['primary', 'collaborator']),
  status: z.enum(['active', 'ended']),
  validFrom: DateTimeWireSchema,
  validTo: DateTimeWireSchema.nullable(),
  assignedByMembershipId: NumericIdSchema,
  reason: z.string().nullable(),
  version: z.number().int().positive(),
  coach: z.object({ id: z.string().min(1), name: z.string().min(1), title: z.string().nullable().optional() }).optional(),
  learner: z.object({ id: NumericIdSchema, name: z.string().min(1) }).optional(),
})
export type OrganizationLearnerCoachAssignment = z.infer<typeof OrganizationLearnerCoachAssignmentSchema>
const OrganizationLearnerDetailSchema = OrganizationStudentSchema.extend({
  organizationType: z.string().min(1), targetContest: NullableTextSchema, tags: z.array(z.string()), notes: NullableTextSchema,
  joinedAt: DateTimeWireSchema.nullable(),
  canManageCoaches: z.boolean(),
  assignments: z.array(OrganizationLearnerCoachAssignmentSchema),
  summary: z.object({
    assignments: z.array(z.object({
      id: NumericIdSchema, title: z.string(), status: z.string(), learnerStatus: z.string(), dueAt: DateTimeWireSchema,
    })),
    trainings: z.array(z.object({
      id: NumericIdSchema, title: z.string(), stageId: NumericIdSchema, stageName: z.string(),
      stageStatus: z.string(), groupId: NumericIdSchema,
    })),
    auditEvents: z.array(z.object({ id: NumericIdSchema, action: z.string(), sourceType: NullableTextSchema, createdAt: DateTimeWireSchema })),
  }),
})
const OrganizationLearnerCoachAssignmentPageSchema = z.object({
  items: z.array(OrganizationLearnerCoachAssignmentSchema),
  learnerMembershipId: NumericIdSchema,
  assignmentVersion: z.number().int().nonnegative(),
})
const AssignLearnerCoachBodySchema = z.object({
  learnerMembershipId: NumericIdSchema,
  coachMembershipId: NumericIdSchema,
  assignmentType: z.enum(['primary', 'collaborator']),
  expectedAssignmentVersion: z.number().int().nonnegative(),
  reason: z.string().trim().max(2000).optional(),
})
const EndLearnerCoachBodySchema = z.object({
  expectedAssignmentVersion: z.number().int().nonnegative(),
  reason: z.string().trim().min(1).max(2000),
})

const OrganizationLearnerImportRowSchema = z.object({
  rowKey: z.string().trim().min(1).max(120),
  username: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(80),
  enrollmentYear: z.number().int().min(1900).max(2200).nullable().optional(),
  coachMembershipId: NumericIdSchema.optional(),
}).strict()
const OrganizationLearnerImportPreviewItemSchema = z.object({
  rowKey: z.string(), username: z.string(), name: z.string(),
  status: z.enum(['ready', 'already_member', 'needs_invitation', 'conflict']),
  existingMembershipId: NumericIdSchema.nullable().optional(), message: z.string().nullable().optional(),
})
const OrganizationLearnerImportPreviewSchema = z.object({ items: z.array(OrganizationLearnerImportPreviewItemSchema), total: z.number().int().nonnegative() })
const OrganizationLearnerImportConfirmSchema = z.object({
  created: z.array(z.object({ rowKey: z.string(), membershipId: NumericIdSchema })),
  skipped: z.array(z.object({ rowKey: z.string(), reason: z.string() })),
  conflicts: z.array(z.object({ rowKey: z.string(), reason: z.string() })),
  needsInvitation: z.array(z.object({ rowKey: z.string(), username: z.string() })),
})
const OrganizationLearnerImportBodySchema = z.object({ rows: z.array(OrganizationLearnerImportRowSchema).min(1).max(100), idempotencyKey: z.string().trim().min(8).max(120) }).strict()

export const OrganizationStudentOptionPageSchema = z.object({
  data: z.array(OrganizationStudentSchema),
  total: z.number().int().nonnegative(), page: z.number().int().positive(), pageSize: z.number().int().positive(),
  totalPages: z.number().int().nonnegative(),
  filters: z.object({ grades: z.array(z.string()).optional() }).passthrough().optional(),
}).passthrough()

const StudentProfileBodySchema = z.object({
  name: z.string().trim().min(1).max(80), gender: NullableTextSchema.optional(),
  enrollmentYear: z.number().int().min(1900).max(2200).nullable().optional(),
  headTeacherMembershipId: z.string().min(1).optional(),
  targetContest: NullableTextSchema.optional(), tags: z.array(z.string()).nullable().optional(), notes: NullableTextSchema.optional(),
  avatar: NullableTextSchema.optional(),
}).strict()
const UpdateStudentProfileBodySchema = StudentProfileBodySchema.extend({
  expectedVersion: z.number().int().nonnegative().optional(),
}).strict()

const CreateStudentBodySchema = StudentProfileBodySchema.extend({
  username: z.string().trim().min(1).max(80), password: z.string().min(6).max(200),
})

const JoinDecisionBodySchema = z.object({
  relationType: z.string().min(1).optional(),
  headTeacherMembershipId: z.string().min(1).nullable().optional(),
  profile: z.record(z.string(), z.unknown()).default({}),
  decisionMessage: z.string().max(500).default(''),
  internalReviewNote: z.string().max(1000).default(''),
})

const InvitationBodySchema = z.object({
  username: z.string().trim().min(1).max(80),
  memberRole: z.enum(['student', 'teacher']),
  relationType: z.string().min(1),
  message: z.string().trim().max(1000).default(''),
})

const CreationBodySchema = z.object({
  organizationType: OrganizationTypeSchema.default('school'),
  name: z.string().trim().min(2).max(100),
  shortName: z.string().trim().max(30).optional(),
  schoolType: z.enum(['小学', '初中', '高中', '小学+初中', '初中+高中', '小学+初中+高中']).optional(),
  schoolNature: z.enum(['公办', '民办', '其他']).or(z.literal('')).optional(),
  region: z.string().trim().min(5).max(120).optional(),
  educationSystem: z.enum(['6-3-3', '5-4-3']).optional(),
  educationFocus: z.string().trim().max(120).optional(),
  focus: z.string().trim().max(120).optional(),
  applicantRealName: z.string().trim().min(2).max(80),
  applicantTitle: z.string().trim().max(80).optional(),
  contactPerson: z.string().trim().max(80).optional(),
  contactPhone: z.string().trim().max(30).optional(),
  contactEmail: z.string().trim().max(160).optional(),
  description: z.string().trim().min(20).max(2000),
  evidenceNote: z.string().trim().max(2000).optional(),
  avatarFileId: NumericIdSchema,
  logoFileId: NumericIdSchema.optional(),
  bannerFileId: NumericIdSchema.optional(),
}).refine(value => value.logoFileId !== undefined || value.bannerFileId !== undefined, {
  message: '请至少上传横向 LOGO 或横向横幅',
  path: ['logoFileId'],
})

const PrincipalTransferItemSchema = z.object({
  id: NumericIdSchema,
  oldPrincipalMembershipId: NumericIdSchema.nullable(),
  newPrincipalMembershipId: NumericIdSchema,
  oldPrincipalName: z.string().nullable(),
  newPrincipalName: z.string(),
  status: z.enum(['pending', 'accepted', 'declined', 'expired']),
  createdAt: DateTimeWireSchema,
})

const OrganizationInboxTaskSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['join_application', 'unassigned_learner', 'assignment', 'training', 'contest']),
  title: z.string().min(1),
  href: z.string().startsWith('/'),
  status: z.string().min(1),
  actionLabel: z.string().min(1),
  detail: z.string().min(1),
  dueAt: DateTimeWireSchema.nullable(),
})
const OrganizationInboxSchema = z.object({
  pendingJoinCount: z.number().int().nonnegative(),
  unassignedLearnerCount: z.number().int().nonnegative(),
  pendingTeamRequestCount: z.number().int().nonnegative(),
  pendingInvitationCount: z.number().int().nonnegative(),
  teamCount: z.number().int().nonnegative(),
  teamMemberCount: z.number().int().nonnegative(),
  assignmentCount: z.number().int().nonnegative(),
  trainingCount: z.number().int().nonnegative(),
  contestCount: z.number().int().nonnegative(),
  taskHasMore: z.boolean(),
  teamHasMore: z.boolean(),
  teams: z.array(z.object({
    id: z.string().min(1), name: z.string().min(1), description: z.string().nullable(), memberCount: z.number().int().nonnegative(),
  })),
  tasks: z.array(OrganizationInboxTaskSchema),
})

const memberTransferPermissions = z.object({ receive: z.boolean(), moveOut: z.boolean(), inherited: z.boolean() })
export const OrganizationContracts = {
  memberTransferPermissions: defineApiEndpoint({
    key: 'organization.member.transfer.permissions', method: 'GET', scope: 'organization', data: memberTransferPermissions,
  }),
  updateMemberTransferPermission: defineApiEndpoint({
    key: 'organization.member.transfer.permissions.update', method: 'PUT', scope: 'organization', data: memberTransferPermissions,
    body: z.object({ capability: z.enum(['receive', 'moveOut']), enabled: z.boolean() }).strict(),
  }),
  learningTasks: defineApiEndpoint({
    key: 'organization.learningTasks', method: 'GET', scope: 'organization',
    query: z.object({}).strict(), data: PersonalLearningFeedSchema,
  }),
  brandingUpload: defineApiEndpoint({
    key: 'organization.branding.upload', method: 'POST', scope: 'account',
    data: z.object({ id: NumericIdSchema, kind: z.enum(['avatar', 'logo', 'banner']), previewUrl: z.string() }),
  }),
  publicEntry: defineApiEndpoint({
    key: 'organization.branding.entry', method: 'GET', scope: 'public', data: OrganizationEntrySchema,
  }),
  brandingGet: defineApiEndpoint({
    key: 'organization.branding.get', method: 'GET', scope: 'organization', data: OrganizationBrandingSchema,
  }),
  brandingUpdate: defineApiEndpoint({
    key: 'organization.branding.update', method: 'PATCH', scope: 'organization',
    body: z.object({
      slug: z.string().trim().min(3).max(48).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).optional(),
      avatarFileId: NumericIdSchema.optional(), logoFileId: NumericIdSchema.optional(), bannerFileId: NumericIdSchema.optional(),
      expectedVersion: z.number().int().positive(),
    }).strict().refine(value => value.slug !== undefined || value.avatarFileId !== undefined || value.logoFileId !== undefined || value.bannerFileId !== undefined, {
      message: '请修改分享地址或选择要更换的图片',
    }),
    data: OrganizationBrandingSchema,
  }),
  platformSchools: defineApiEndpoint({
    key: 'organization.platform.schools.list', method: 'GET', scope: 'account',
    query: PaginationQuerySchema.extend({ directoryStatus: PlatformDirectoryStatusSchema.optional(), q: z.string().trim().max(100).optional() }),
    data: z.object({ data: z.array(PlatformSchoolSchema), total: z.number().int().nonnegative(), page: z.number().int().positive(), pageSize: z.number().int().positive(), totalPages: z.number().int().nonnegative() }),
  }),
  platformSchool: defineApiEndpoint({
    key: 'organization.platform.school.get', method: 'GET', scope: 'account', data: PlatformSchoolSchema,
  }),
  createPlatformSchool: defineApiEndpoint({
    key: 'organization.platform.school.create', method: 'POST', scope: 'account', body: PlatformSchoolCreateBodySchema,
    data: z.object({ organizationId: NumericIdSchema }),
  }),
  updatePlatformSchool: defineApiEndpoint({
    key: 'organization.platform.school.update', method: 'PUT', scope: 'account', body: PlatformSchoolProfileBodySchema,
    data: z.object({ updated: z.literal(true) }),
  }),
  updatePlatformSchoolDirectoryStatus: defineApiEndpoint({
    key: 'organization.platform.school.directory-status', method: 'PATCH', scope: 'account',
    body: z.object({ status: PlatformDirectoryStatusSchema, reason: z.string().trim().min(1).max(1000), expectedUpdatedAt: DateTimeWireSchema, confirmLegacy: z.boolean().optional() }),
    data: z.object({ school: PlatformSchoolSchema, references: PlatformSchoolReferenceSummarySchema }),
  }),
  platformSchoolStudents: defineApiEndpoint({
    key: 'organization.platform.school.students', method: 'GET', scope: 'account', query: PaginationQuerySchema,
    data: z.object({ data: z.array(PlatformSchoolStudentSchema), total: z.number().int().nonnegative(), page: z.number().int().positive(), pageSize: z.number().int().positive(), totalPages: z.number().int().nonnegative() }),
  }),
  platformSchoolTeachers: defineApiEndpoint({
    key: 'organization.platform.school.teachers', method: 'GET', scope: 'account', query: PaginationQuerySchema,
    data: z.object({ data: z.array(PlatformSchoolTeacherSchema), total: z.number().int().nonnegative(), page: z.number().int().positive(), pageSize: z.number().int().positive(), totalPages: z.number().int().nonnegative() }),
  }),
  createPlatformSchoolPrincipal: defineApiEndpoint({
    key: 'organization.platform.school.principal.create', method: 'POST', scope: 'account', body: PlatformPrincipalBodySchema,
    data: z.object({ teacher: PlatformSchoolPrincipalSchema }),
  }),
  transferPlatformSchoolPrincipal: defineApiEndpoint({
    key: 'organization.platform.school.principal.transfer', method: 'PUT', scope: 'account', body: z.object({ membershipId: z.string().min(1) }),
    data: z.object({ principal: PlatformSchoolPrincipalSchema.nullable() }),
  }),
  platformCreationApplications: defineApiEndpoint({
    key: 'organization.platform.creation.list', method: 'GET', scope: 'account',
    query: PaginationQuerySchema.extend({ status: OrganizationCreationApplicationStatusSchema.optional(), q: z.string().trim().max(100).optional() }),
    data: PlatformOrganizationCreationApplicationPageSchema,
  }),
  platformCreationApplication: defineApiEndpoint({
    key: 'organization.platform.creation.get', method: 'GET', scope: 'account', data: PlatformOrganizationCreationApplicationSchema,
  }),
  decidePlatformCreationApplication: defineApiEndpoint({
    key: 'organization.platform.creation.decide', method: 'POST', scope: 'account',
    body: z.object({ decisionMessage: z.string().max(1000).default(''), internalReviewNote: z.string().max(2000).default('') }),
    data: OrganizationCreationApplicationSchema.extend({ internalReviewNote: z.string().nullable().optional() }).passthrough(),
  }),
  directory: defineApiEndpoint({
    key: 'organization.directory', method: 'GET', scope: 'account', data: OrganizationDirectoryPageSchema,
    query: PaginationQuerySchema.extend({ q: z.string().trim().max(100).default('') }),
  }),
  mine: defineApiEndpoint({
    key: 'organization.mine', method: 'GET', scope: 'account', data: MyOrganizationsSchema,
  }),
  createJoinApplication: defineApiEndpoint({
    key: 'organization.join.create', method: 'POST', scope: 'account', data: JoinApplicationActionSchema,
    body: z.discriminatedUnion('requestedRole', [
      z.object({
        organizationId: z.string().min(1), requestedRole: z.literal('student'),
        requestedRelationType: z.enum(['enrolled', 'preselected']).default('enrolled'),
        realName: z.string().trim().min(1).max(80), profileData: z.record(z.string(), z.unknown()).optional(),
        message: z.string().trim().max(1000).optional(),
      }),
      z.object({
        organizationId: z.string().min(1), requestedRole: z.literal('teacher'),
        requestedRelationType: z.enum(['employee', 'external_coach']).default('employee'),
        realName: z.string().trim().min(1).max(80), profileData: z.record(z.string(), z.unknown()).optional(),
        message: z.string().trim().max(1000).optional(),
      }),
    ]),
  }),
  cancelJoinApplication: defineApiEndpoint({
    key: 'organization.join.cancel', method: 'POST', scope: 'account', data: z.object({ cancelled: z.literal(true) }),
    body: z.object({}),
  }),
  respondInvitation: defineApiEndpoint({
    key: 'organization.invitation.respond', method: 'POST', scope: 'account',
    data: z.object({ status: z.enum(['accepted', 'declined']), membershipId: NumericIdSchema.optional(), organizationId: NumericIdSchema.optional() }),
    body: z.object({}),
  }),
  listMyCreationApplications: defineApiEndpoint({
    key: 'organization.creation.mine', method: 'GET', scope: 'account', data: OrganizationCreationApplicationPageSchema,
    query: PaginationQuerySchema,
  }),
  createOrganizationApplication: defineApiEndpoint({
    key: 'organization.creation.create', method: 'POST', scope: 'account', data: OrganizationCreationApplicationSchema,
    body: CreationBodySchema,
  }),
  cancelOrganizationApplication: defineApiEndpoint({
    key: 'organization.creation.cancel', method: 'POST', scope: 'account', data: OrganizationCreationApplicationSchema,
    body: z.object({}),
  }),
  managedJoinApplications: defineApiEndpoint({
    key: 'organization.join.manage.list', method: 'GET', scope: 'organization',
    data: ManagedPageSchema(OrganizationManagedJoinApplicationSchema),
    query: PaginationQuerySchema.extend({ status: OrganizationJoinApplicationStatusSchema.optional(), role: z.enum(['student', 'teacher']).optional(), q: z.string().trim().max(100).optional() }),
  }),
  decideJoinApplication: defineApiEndpoint({
    key: 'organization.join.manage.decide', method: 'POST', scope: 'organization',
    data: z.object({ status: z.enum(['approved', 'rejected']), membershipId: NumericIdSchema.optional() }),
    body: JoinDecisionBodySchema,
  }),
  createRegistrationInvitations: defineApiEndpoint({
    key: 'organization.registration_invitation.create', method: 'POST', scope: 'organization',
    body: z.object({
      memberRole: z.enum(['student', 'teacher']), count: z.number().int().min(1).max(30),
      realName: z.string().trim().min(1).max(80).optional(),
    }).strict(),
    data: z.object({ invitations: z.array(z.object({
      id: NumericIdSchema, code: z.string().min(20), url: z.string().min(1), expiresAt: z.string().datetime(),
      memberRole: z.enum(['student', 'teacher']),
    })) }),
  }),
  listRegistrationInvitations: defineApiEndpoint({
    key: 'organization.registration_invitation.list', method: 'GET', scope: 'organization',
    data: z.object({ invitations: z.array(z.object({
      id: NumericIdSchema, memberRole: z.enum(['student', 'teacher']),
      status: z.string(), expiresAt: z.string().datetime(), redeemedAt: z.string().datetime().nullable(),
      createdAt: z.string().datetime(),
    })), page: z.number().int().positive(), pageSize: z.number().int().positive(),
      total: z.number().int().nonnegative(), totalPages: z.number().int().nonnegative(), hasMore: z.boolean(),
    }),
    query: PaginationQuerySchema,
  }),
  revokeRegistrationInvitation: defineApiEndpoint({
    key: 'organization.registration_invitation.revoke', method: 'POST', scope: 'organization',
    body: z.object({}).strict(), data: z.object({ revoked: z.literal(true) }),
  }),
  redeemRegistrationInvitation: defineApiEndpoint({
    key: 'organization.registration_invitation.redeem', method: 'POST', scope: 'account',
    body: z.object({ invitationCode: z.string().min(8).max(128) }).strict(),
    data: z.object({ organizationId: NumericIdSchema, membershipId: NumericIdSchema }),
  }),
  managedInvitations: defineApiEndpoint({
    key: 'organization.invitation.manage.list', method: 'GET', scope: 'organization',
    data: ManagedPageSchema(OrganizationManagedInvitationSchema),
    query: PaginationQuerySchema.extend({ status: z.string().optional() }),
  }),
  createManagedInvitation: defineApiEndpoint({
    key: 'organization.invitation.manage.create', method: 'POST', scope: 'organization',
    data: OrganizationManagedInvitationSchema, body: InvitationBodySchema,
  }),
  revokeManagedInvitation: defineApiEndpoint({
    key: 'organization.invitation.manage.revoke', method: 'POST', scope: 'organization',
    data: z.object({ revoked: z.literal(true) }), body: z.object({}),
  }),
  updateJoinPolicy: defineApiEndpoint({
    key: 'organization.join.policy.update', method: 'PATCH', scope: 'organization',
    data: z.object({ joinPolicy: OrganizationJoinPolicySchema }),
    body: z.object({ joinPolicy: OrganizationJoinPolicySchema }),
  }),
  campusSummary: defineApiEndpoint({
    key: 'organization.campus.summary', method: 'GET', scope: 'organization', data: OrganizationCampusSummarySchema,
  }),
  organizationInbox: defineApiEndpoint({
    key: 'organization.inbox', method: 'GET', scope: 'organization', data: OrganizationInboxSchema,
  }),
  updateCampus: defineApiEndpoint({
    key: 'organization.campus.update', method: 'PUT', scope: 'organization',
    body: CampusUpdateBodySchema, data: z.object({ updated: z.literal(true) }),
  }),
  updateCampusAnnouncement: defineApiEndpoint({
    key: 'organization.campus.announcement.update', method: 'PUT', scope: 'organization',
    body: z.object({ announcement: z.string().max(10000) }), data: z.object({ updated: z.literal(true) }),
  }),
  teacherOptions: defineApiEndpoint({
    key: 'organization.teacher.options', method: 'GET', scope: 'organization', data: OrganizationTeacherOptionPageSchema,
    query: PaginationQuerySchema.extend({ q: z.string().optional(), status: z.string().optional(), role: z.string().optional() }),
  }),
  createTeacher: defineApiEndpoint({
    key: 'organization.teacher.create', method: 'POST', scope: 'organization',
    body: CreateTeacherBodySchema,
    data: z.object({ id: z.string().min(1), membershipId: NumericIdSchema, userId: NumericIdSchema }),
  }),
  updateTeacher: defineApiEndpoint({
    key: 'organization.teacher.update', method: 'PUT', scope: 'organization',
    body: TeacherProfileBodySchema, data: z.object({ updated: z.literal(true) }),
  }),
  updateTeacherStatus: defineApiEndpoint({
    key: 'organization.teacher.status.update', method: 'PUT', scope: 'organization',
    body: MemberStatusBodySchema, data: z.object({ updated: z.literal(true) }),
  }),
  archiveTeacher: defineApiEndpoint({
    key: 'organization.teacher.archive', method: 'DELETE', scope: 'organization',
    data: z.object({ archived: z.literal(true) }),
  }),
  transferPrincipal: defineApiEndpoint({
    key: 'organization.principal.transfer', method: 'POST', scope: 'organization',
    body: z.object({ newPrincipalMembershipId: z.string().min(1) }).strict(),
    data: z.object({ transferId: NumericIdSchema, status: z.literal('pending') }),
  }),
  pendingPrincipalTransfers: defineApiEndpoint({
    key: 'organization.principal.transfer.pending', method: 'GET', scope: 'organization',
    data: z.object({ items: z.array(PrincipalTransferItemSchema) }),
  }),
  acceptPrincipalTransfer: defineApiEndpoint({
    key: 'organization.principal.transfer.accept', method: 'POST', scope: 'organization',
    body: z.object({}).strict(),
    data: z.object({ principalMembershipId: NumericIdSchema, status: z.literal('accepted') }),
  }),
  declinePrincipalTransfer: defineApiEndpoint({
    key: 'organization.principal.transfer.decline', method: 'POST', scope: 'organization',
    body: z.object({}).strict(),
    data: z.object({ declined: z.literal(true) }),
  }),
  learnerCoachAssignments: defineApiEndpoint({
    key: 'organization.learner.coach.assignments', method: 'GET', scope: 'organization', data: OrganizationLearnerCoachAssignmentPageSchema,
    query: z.object({ learnerMembershipId: NumericIdSchema }),
  }),
  assignLearnerCoach: defineApiEndpoint({
    key: 'organization.learner.coach.assign', method: 'POST', scope: 'organization', body: AssignLearnerCoachBodySchema, data: OrganizationLearnerCoachAssignmentSchema,
  }),
  endLearnerCoach: defineApiEndpoint({
    key: 'organization.learner.coach.end', method: 'DELETE', scope: 'organization', body: EndLearnerCoachBodySchema, data: OrganizationLearnerCoachAssignmentSchema,
  }),
  learnerImportPreview: defineApiEndpoint({
    key: 'organization.learner.import.preview', method: 'POST', scope: 'organization', body: OrganizationLearnerImportBodySchema, data: OrganizationLearnerImportPreviewSchema,
  }),
  learnerImportConfirm: defineApiEndpoint({
    key: 'organization.learner.import.confirm', method: 'POST', scope: 'organization', body: OrganizationLearnerImportBodySchema, data: OrganizationLearnerImportConfirmSchema,
  }),
  studentOptions: defineApiEndpoint({
    key: 'organization.student.options', method: 'GET', scope: 'organization', data: OrganizationStudentOptionPageSchema,
    query: PaginationQuerySchema.extend({
      q: z.string().trim().max(100).optional(), grade: z.string().max(40).optional(),
      teamId: z.string().optional(), status: z.string().optional(), headTeacherMembershipId: z.string().optional(),
      coach: z.literal('unassigned').optional(),
    }),
  }),
  learnerDetail: defineApiEndpoint({
    key: 'organization.student.detail', method: 'GET', scope: 'organization', data: OrganizationLearnerDetailSchema,
  }),
  createStudent: defineApiEndpoint({
    key: 'organization.student.create', method: 'POST', scope: 'organization',
    body: CreateStudentBodySchema,
    data: z.object({ id: NumericIdSchema, membershipId: NumericIdSchema, userId: NumericIdSchema }),
  }),
  updateStudent: defineApiEndpoint({
    key: 'organization.student.update', method: 'PUT', scope: 'organization',
    body: UpdateStudentProfileBodySchema, data: z.object({ updated: z.literal(true), version: z.number().int().nonnegative().optional() }),
  }),
  updateStudentStatus: defineApiEndpoint({
    key: 'organization.student.status.update', method: 'PUT', scope: 'organization',
    body: MemberStatusBodySchema, data: z.object({ updated: z.literal(true) }),
  }),
  archiveStudent: defineApiEndpoint({
    key: 'organization.student.archive', method: 'DELETE', scope: 'organization',
    data: z.object({ archived: z.literal(true) }),
  }),
  restoreStudent: defineApiEndpoint({
    key: 'organization.student.restore', method: 'POST', scope: 'organization',
    data: z.object({ restored: z.literal(true) }),
  }),
} as const
