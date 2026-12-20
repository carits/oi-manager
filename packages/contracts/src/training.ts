import { z } from 'zod'
import { DateTimeWireSchema, defineApiEndpoint } from './http'

const NullableDate = DateTimeWireSchema.nullable().optional()
const JsonObjectSchema = z.record(z.string(), z.unknown())

export const TrainingStageFormatSchema = z.enum(['OI', 'IOI', 'ACM'])
export const TrainingContainerStateSchema = z.enum(['IDLE', 'RUNNING', 'PAUSED'])
export const TrainingDisplayStateSchema = z.enum(['RUNNING', 'PAUSED', 'PENDING', 'NO_ACTIVE_STAGE'])
export const TrainingListFilterStateSchema = z.enum(['ALL', 'RUNNING', 'PAUSED', 'PENDING', 'NO_ACTIVE_STAGE', 'IDLE'])
export const TrainingStageLifecycleSchema = z.enum(['PENDING', 'RUNNING', 'PAUSED', 'ENDED'])
export const TrainingTargetTypeSchema = z.enum(['ALL', 'GROUP', 'USER'])
export const TrainingSolutionReleasePolicySchema = z.enum(['NEVER', 'AFTER_STAGE', 'ALWAYS'])
export const TrainingStageVisibilitySchema = z.object({
  problemIdVisible: z.boolean().nullable().optional(),
  solutionReleasePolicy: TrainingSolutionReleasePolicySchema.nullable().optional(),
  includeAdminInRanking: z.boolean().nullable().optional(),
})

export const TrainingUserSummarySchema = z.object({
  id: z.string(),
  username: z.string(),
  displayName: z.string(),
  avatar: z.string().nullable().optional(),
})

export const TrainingProblemReferenceInputSchema = z.object({
  problemId: z.string().min(1),
  alias: z.string().trim().max(50).nullable().optional(),
})

export const TrainingStageMemberInputSchema = z.object({
  userId: z.string().min(1),
  requestedAction: z.enum(['DIRECT', 'INVITE', 'EXISTING']),
})

export const TrainingStageGroupInputSchema = z.object({
  id: z.string().optional(),
  clientKey: z.string().min(1).optional(),
  name: z.string().trim().min(1).max(100),
  format: TrainingStageFormatSchema,
  members: z.array(TrainingStageMemberInputSchema).max(5000),
  problems: z.array(TrainingProblemReferenceInputSchema).max(200),
})

export const TrainingStageInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  durationSeconds: z.number().int().min(60).max(365 * 24 * 3600),
  scheduledStartAt: z.string().datetime().nullable().optional(),
  visibility: TrainingStageVisibilitySchema.optional(),
  groups: z.array(TrainingStageGroupInputSchema).min(1).max(50),
})

const TrainingSessionStageInputSchema = TrainingStageInputSchema.superRefine((stage, context) => {
  stage.groups.forEach((group, index) => {
    if (group.members.length > 0 && group.problems.length === 0) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['groups', index, 'problems'],
        message: '有成员的分组至少需要一道题目',
      })
    }
  })
})

export const TrainingParticipantCandidateInputSchema = z.object({
  sessionId: z.string().optional(),
  organizationId: z.string().optional(),
  teamId: z.string().optional(),
  teamIds: z.array(z.string()).max(50).optional(),
  query: z.string().trim().max(100).optional(),
  selectedUserIds: z.array(z.string()).max(5000).optional(),
})

export const TrainingParticipantCandidateSchema = z.object({
  userId: z.string(),
  displayName: z.string(),
  username: z.string(),
  avatar: z.string().nullable().optional(),
  className: z.string().nullable().optional(),
  teamNames: z.array(z.string()),
  action: z.enum(['DIRECT', 'INVITE', 'EXISTING']),
})

export const TrainingParticipantCandidatesSchema = z.object({
  items: z.array(TrainingParticipantCandidateSchema),
  directCount: z.number().int().nonnegative(),
  inviteCount: z.number().int().nonnegative(),
})

export const TrainingSessionCreateInputSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(5000).nullable().optional(),
  organizationId: z.string().optional(),
  teamId: z.string().optional(),
  problemIdVisible: z.boolean().optional().default(true),
  solutionReleasePolicy: TrainingSolutionReleasePolicySchema.optional().default('ALWAYS'),
  includeAdminInRanking: z.boolean().optional().default(false),
  stage: TrainingSessionStageInputSchema,
  startImmediately: z.boolean().default(false),
  idempotencyKey: z.string().min(8).max(100),
}).strict()

export const TrainingSessionProblemSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  problemId: z.string(),
  alias: z.string().nullable().optional(),
  titleSnapshot: z.string(),
  Problem: z.object({
    id: z.string(),
    platform: z.string(),
    problemId: z.string(),
    title: z.string(),
    difficulty: z.string().nullable().optional(),
    timeLimit: z.number().nonnegative().nullable().optional(),
    memoryLimit: z.number().nonnegative().nullable().optional(),
  }),
}).passthrough()

export const TrainingProblemContentItemSchema = z.object({
  id: z.string(),
  label: z.string(),
  format: z.enum(['markdown', 'pdf']),
  language: z.string().nullable().optional(),
  content: z.string().nullable().optional(),
  fileUrl: z.string().nullable().optional(),
})

export const TrainingProblemAttachmentSchema = z.object({
  id: z.string(),
  fileName: z.string(),
  fileSize: z.number().int().nonnegative(),
  fileUrl: z.string(),
  description: z.string().nullable().optional(),
})

export const TrainingProblemContentQuerySchema = z.object({
  stageId: z.string().min(1),
  groupId: z.string().min(1),
  sessionProblemId: z.string().min(1),
})

export const TrainingGroupContentQuerySchema = z.object({
  stageId: z.string().min(1),
  groupId: z.string().min(1),
})

export const TrainingProblemContentSchema = z.object({
  stageId: z.string(),
  groupId: z.string(),
  sessionProblemId: z.string(),
  orderIndex: z.number().int().nonnegative(),
  alias: z.string().nullable(),
  title: z.string(),
  source: z.object({
    platform: z.string(),
    problemId: z.string(),
  }),
  limits: z.object({
    timeMs: z.number().nonnegative().nullable(),
    memoryMb: z.number().nonnegative().nullable(),
  }),
  statements: z.array(TrainingProblemContentItemSchema),
  solutions: z.array(TrainingProblemContentItemSchema),
  attachments: z.array(TrainingProblemAttachmentSchema),
  canViewSolutions: z.boolean(),
})

export const TrainingGroupContentSchema = z.object({
  stageId: z.string(),
  groupId: z.string(),
  items: z.array(TrainingProblemContentSchema),
})

export const TrainingRoundAssignmentSchema = z.object({
  id: z.string(),
  roundId: z.string(),
  groupId: z.string(),
  sessionProblemId: z.string(),
  orderIndex: z.number().int().nonnegative(),
  alias: z.string().nullable().optional(),
  active: z.boolean(),
  SessionProblem: TrainingSessionProblemSchema,
}).passthrough()

export const TrainingRoundMemberSchema = z.object({
  id: z.string(),
  roundId: z.string(),
  groupId: z.string(),
  participantId: z.string().nullable().optional(),
  invitedUserId: z.string().nullable().optional(),
  status: z.string(),
  confirmedAt: NullableDate,
  activeFrom: NullableDate,
  Participant: z.object({
    id: z.string(),
    userId: z.string(),
    status: z.string(),
    User: z.object({
      id: z.string(),
      username: z.string(),
      avatar: z.string().nullable().optional(),
    }).optional(),
  }).passthrough().nullable().optional(),
  InvitedUser: z.object({
    id: z.string(),
    username: z.string(),
    avatar: z.string().nullable().optional(),
  }).nullable().optional(),
}).passthrough()

export const TrainingGroupSchema = z.object({
  id: z.string(),
  roundId: z.string(),
  name: z.string(),
  orderIndex: z.number().int().nonnegative(),
  format: TrainingStageFormatSchema,
  status: z.string(),
  Members: z.array(TrainingRoundMemberSchema).optional(),
}).passthrough()

export const TrainingRoundSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  name: z.string(),
  orderIndex: z.number().int().nonnegative(),
  lifecycle: TrainingStageLifecycleSchema,
  problemIdVisible: z.boolean().nullable().optional(),
  solutionReleasePolicy: TrainingSolutionReleasePolicySchema.nullable().optional(),
  includeAdminInRanking: z.boolean().nullable().optional(),
  timeLimitSeconds: z.number().int().positive().nullable().optional(),
  activeElapsedSeconds: z.number().int().nonnegative(),
  scheduledStartAt: NullableDate.optional(),
  startedAt: NullableDate,
  runningSince: NullableDate,
  endedAt: NullableDate,
  endReason: z.string().nullable().optional(),
  Groups: z.array(TrainingGroupSchema),
  Assignments: z.array(TrainingRoundAssignmentSchema),
}).passthrough()

export const TrainingSessionSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().nullable().optional(),
  problemIdVisible: z.boolean().optional(),
  solutionReleasePolicy: TrainingSolutionReleasePolicySchema.optional(),
  includeAdminInRanking: z.boolean().optional(),
  state: TrainingContainerStateSchema,
  displayState: TrainingDisplayStateSchema.optional(),
  statusRevision: z.number().int().nonnegative(),
  currentRoundId: z.string().nullable().optional(),
  currentRound: TrainingRoundSchema.nullable().optional(),
  nextPendingRound: z.object({ id: z.string(), name: z.string() }).nullable().optional(),
  stageCount: z.number().int().nonnegative().optional(),
  problemCount: z.number().int().nonnegative().optional(),
  participantCount: z.number().int().nonnegative().optional(),
  pendingInvitationCount: z.number().int().nonnegative().optional(),
  teamId: z.string().nullable().optional(),
  teamName: z.string().nullable().optional(),
  createdAt: DateTimeWireSchema.optional(),
  updatedAt: DateTimeWireSchema.optional(),
}).passthrough()

export const TrainingSessionListQuerySchema = z.object({
  organizationId: z.string().optional(),
  teamId: z.string().optional(),
  filterTeamId: z.string().optional(),
  invitationPage: z.coerce.number().int().positive().optional(),
  state: TrainingListFilterStateSchema.optional(),
  keyword: z.string().max(200).optional(),
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
})

export const TrainingSessionListSchema = z.object({
  items: z.array(TrainingSessionSummarySchema),
  invitations: z.object({
    items: z.array(z.object({ id: z.string(), sessionId: z.string(), title: z.string(), expiresAt: DateTimeWireSchema })),
    page: z.number().int().positive(),
    pageSize: z.number().int().positive(),
    total: z.number().int().nonnegative(),
    totalPages: z.number().int().nonnegative(),
  }),
  stateCounts: z.record(z.string(), z.number().int()),
  pagination: z.object({
    page: z.number().int(),
    pageSize: z.number().int(),
    total: z.number().int(),
    totalPages: z.number().int(),
  }),
})

export const TrainingProgressSchema = z.object({
  sessionProblemId: z.string(),
  status: z.enum(['NOT_STARTED', 'WORKING', 'COMPLETED']),
  bestScore: z.number().nullable().optional(),
  bestVerdict: z.string().nullable().optional(),
  attemptCount: z.number().int().nonnegative(),
  activeSeconds: z.number().int().nonnegative(),
  acAt: NullableDate,
}).passthrough()

export const TrainingWorkspaceSchema = z.object({
  session: TrainingSessionSummarySchema.extend({
    organizationId: z.string().nullable().optional(),
    createdBy: z.string(),
    Problems: z.array(TrainingSessionProblemSchema),
    Rounds: z.array(TrainingRoundSchema),
    Overlays: z.array(z.object({
      id: z.string(),
      type: z.string(),
      targetType: TrainingTargetTypeSchema,
      targetId: z.string().nullable().optional(),
      sessionProblemId: z.string().nullable().optional(),
      status: z.string(),
    }).passthrough()),
  }).passthrough(),
  manager: z.boolean(),
  participant: z.object({
    id: z.string(),
    userId: z.string(),
    currentGroupId: z.string().nullable().optional(),
    currentSessionProblemId: z.string().nullable().optional(),
  }).passthrough().nullable().optional(),
  effectiveProblems: z.array(TrainingSessionProblemSchema),
  progress: z.array(TrainingProgressSchema),
  permissions: z.record(z.string(), z.object({
    canView: z.boolean(),
    canSubmit: z.boolean(),
    canEdit: z.boolean(),
    reason: z.string(),
  })),
  recentSubmissions: z.array(z.object({
    id: z.number().int().positive(),
    sessionProblemId: z.string(),
    status: z.string(),
    result: z.string().nullable().optional(),
    score: z.number().nullable().optional(),
    createdAt: DateTimeWireSchema,
  })).default([]),
}).passthrough()

export const TrainingStageMutationSchema = z.object({
  expectedRevision: z.number().int().nonnegative(),
  stage: TrainingStageInputSchema,
  startImmediately: z.boolean().optional(),
  idempotencyKey: z.string().min(8).max(100),
})

export const TrainingExpectedRevisionSchema = z.object({
  expectedRevision: z.number().int().nonnegative(),
})

export const TrainingVisibilityUpdateSchema = z.object({
  expectedRevision: z.number().int().nonnegative(),
  problemIdVisible: z.boolean(),
  solutionReleasePolicy: TrainingSolutionReleasePolicySchema,
  includeAdminInRanking: z.boolean(),
})

export const TrainingStageCommandInputSchema = z.object({
  type: z.enum(['START', 'PAUSE', 'RESUME', 'EXTEND', 'END', 'END_AND_START_NEXT']),
  expectedRevision: z.number().int().nonnegative(),
  payload: JsonObjectSchema.default({}),
})

export const TrainingFocusCommandInputSchema = z.object({
  type: z.enum(['FOCUS_PROBLEM', 'END_FOCUS', 'SYNC_GROUP_FOCUSES']),
  expectedRevision: z.number().int().nonnegative(),
  stageId: z.string().min(1),
  targetType: z.enum(['ALL', 'GROUP']).optional(),
  targetId: z.string().nullable().optional(),
  sessionProblemId: z.string().nullable().optional(),
  items: z.array(z.object({
    groupId: z.string().min(1),
    sessionProblemId: z.string().nullable(),
  })).optional(),
})

export const TrainingInvitationActionSchema = z.object({
  action: z.enum(['ACCEPT', 'REJECT']),
})

export const TrainingHeartbeatInputSchema = z.object({
  sessionProblemId: z.string(),
  pageVisible: z.boolean(),
  editorFocused: z.boolean(),
})

export const TrainingDraftSchema = z.object({
  code: z.string(),
  language: z.string(),
  revision: z.number().int(),
  inputFilename: z.string().nullable().optional(),
  outputFilename: z.string().nullable().optional(),
  updatedAt: DateTimeWireSchema.optional(),
}).passthrough()

export const TrainingDraftInputSchema = z.object({
  code: z.string().max(1024 * 1024),
  language: z.string().min(1).max(30),
  inputFilename: z.string().nullable().optional(),
  outputFilename: z.string().nullable().optional(),
  expectedRevision: z.number().int().positive().optional(),
  editorFocused: z.boolean().optional(),
})

export const TrainingSubmitInputSchema = z.object({
  sessionProblemId: z.string(),
  code: z.string().min(1).max(1024 * 1024),
  language: z.string().min(1).max(30),
  inputFilename: z.string().nullable().optional(),
  outputFilename: z.string().nullable().optional(),
})

export const TrainingSubmitResultSchema = z.object({ id: z.number().int() }).passthrough()

export const TrainingPeerProgressQuerySchema = z.object({
  stageId: z.string().min(1),
  groupId: z.string().min(1),
  keyword: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
})

export const TrainingProblemProgressStateSchema = z.enum(['NO_SUBMISSION', 'JUDGING', 'FAILED', 'PARTIAL', 'FULL'])

const TrainingProgressCellSchema = z.object({
  sessionProblemId: z.string(),
  state: TrainingProblemProgressStateSchema,
  score: z.number().nonnegative().nullable(),
  countedResult: z.string().nullable(),
  countedSubmissionId: z.number().int().positive().nullable(),
  latestResult: z.string().nullable(),
  latestStatus: z.string().nullable(),
  latestSubmissionId: z.number().int().positive().nullable(),
  totalSubmissionCount: z.number().int().nonnegative(),
  stageSubmissionCount: z.number().int().nonnegative(),
  carriedFromPreviousStage: z.boolean(),
  attempts: z.number().int().nonnegative().optional(),
  acceptedAtMinutes: z.number().int().nonnegative().nullable().optional(),
  isFirstAccepted: z.boolean().optional(),
})

export const TrainingPeerProgressSchema = z.object({
  stageId: z.string(),
  stageName: z.string(),
  format: TrainingStageFormatSchema,
  hidden: z.boolean().optional(),
  hiddenMessage: z.string().nullable().optional(),
  scope: z.literal('group'),
  groupId: z.string(),
  groupName: z.string(),
  problems: z.array(z.object({
    sessionProblemId: z.string(),
    orderIndex: z.number().int().nonnegative(),
    alias: z.string().nullable(),
    title: z.string(),
    stageSubmittedCount: z.number().int().nonnegative(),
    stageNotSubmittedCount: z.number().int().nonnegative(),
    currentFullCount: z.number().int().nonnegative(),
    averageScore: z.number().nonnegative().nullable(),
  })),
  viewerCells: z.array(TrainingProgressCellSchema).nullable(),
  entries: z.array(z.object({
    rank: z.number().int().positive(),
    user: TrainingUserSummarySchema,
    completed: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
    score: z.number().nonnegative().optional(),
    attempts: z.number().int().nonnegative().optional(),
    penaltyMinutes: z.number().int().nonnegative().optional(),
    cells: z.array(TrainingProgressCellSchema),
  })),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  total: z.number().int().nonnegative(),
  pageCount: z.number().int().nonnegative(),
  matchedCount: z.number().int().nonnegative(),
  currentUserRank: z.number().int().positive().nullable(),
  canViewOtherSubmissions: z.boolean(),
})

export const TrainingSubmissionHistoryScopeSchema = z.enum(['stage', 'through-stage'])

export const TrainingSubmissionsQuerySchema = z.object({
  stageId: z.string().min(1),
  groupId: z.string().min(1),
  sessionProblemId: z.string().min(1).optional(),
  userId: z.string().min(1).optional(),
  keyword: z.string().trim().max(100).optional(),
  result: z.string().trim().max(100).optional(),
  language: z.string().trim().max(40).optional(),
  historyScope: TrainingSubmissionHistoryScopeSchema.default('through-stage'),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
})

const TrainingSubmissionRowSchema = z.object({
  id: z.number().int().positive(),
  stageId: z.string(),
  stageName: z.string(),
  inViewedStage: z.boolean(),
  problem: z.object({
    sessionProblemId: z.string(),
    orderIndex: z.number().int().nonnegative(),
    alias: z.string().nullable(),
    title: z.string(),
  }),
  user: TrainingUserSummarySchema,
  status: z.string(),
  result: z.string().nullable(),
  score: z.number().nullable(),
  timeUsed: z.number().nullable(),
  memoryUsed: z.number().nullable(),
  language: z.string(),
  createdAt: DateTimeWireSchema,
  counted: z.boolean(),
  canViewDetail: z.boolean(),
})

export const TrainingSubmissionsSchema = z.object({
  scope: z.object({
    stageId: z.string(),
    stageName: z.string(),
    groupId: z.string(),
    groupName: z.string(),
    historyScope: TrainingSubmissionHistoryScopeSchema,
  }),
  capabilities: z.object({
    canViewOtherUsers: z.boolean(),
    canFilterResult: z.boolean(),
    canViewResult: z.boolean(),
    canViewScore: z.boolean(),
    canViewPerformance: z.boolean(),
  }),
  submissions: z.array(TrainingSubmissionRowSchema),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  total: z.number().int().nonnegative(),
  pageCount: z.number().int().nonnegative(),
})

export const TrainingProblemSubmissionsQuerySchema = TrainingSubmissionsQuerySchema.extend({
  userId: z.string().min(1),
  sessionProblemId: z.string().min(1),
  historyScope: TrainingSubmissionHistoryScopeSchema.default('through-stage'),
})

export const TrainingProblemSubmissionsSchema = TrainingSubmissionsSchema.extend({
  user: TrainingUserSummarySchema,
  problem: z.object({
    sessionProblemId: z.string(),
    alias: z.string().nullable(),
    title: z.string(),
  }),
})

export const TrainingProblemNonSubmittersQuerySchema = z.object({
  stageId: z.string().min(1),
  groupId: z.string().min(1),
  sessionProblemId: z.string().min(1),
  keyword: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
})

export const TrainingProblemNonSubmittersSchema = z.object({
  stageId: z.string(),
  groupId: z.string(),
  sessionProblemId: z.string(),
  users: z.array(TrainingUserSummarySchema),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  total: z.number().int().nonnegative(),
  pageCount: z.number().int().nonnegative(),
})

export const TrainingCoachDashboardSchema = z.object({
  session: TrainingSessionSummarySchema,
  participants: z.array(z.object({
    id: z.string(),
    user: TrainingUserSummarySchema,
    currentGroupId: z.string().nullable().optional(),
    currentSessionProblemId: z.string().nullable().optional(),
    activeSeconds: z.number().int().nonnegative(),
    online: z.boolean(),
    completed: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
    progress: z.array(TrainingProgressSchema),
    latestSubmission: z.object({
      id: z.number().int().positive(),
      sessionProblemId: z.string(),
      status: z.string(),
      result: z.string().nullable().optional(),
      createdAt: DateTimeWireSchema,
    }).nullable().optional(),
  }).passthrough()),
  summary: z.object({
    total: z.number().int().nonnegative(),
    working: z.number().int().nonnegative(),
    completed: z.number().int().nonnegative(),
  }),
})

export const TrainingReportQuerySchema = z.object({
  stageId: z.string().regex(/^[1-9]\d*$/).optional(),
  groupId: z.string().regex(/^[1-9]\d*$/).optional(),
  keyword: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
}).refine(value => Boolean(value.stageId) === Boolean(value.groupId), { message: '请同时选择阶段和分组' })

export const TrainingReportSchema = z.object({
  session: TrainingSessionSummarySchema,
  rounds: z.array(TrainingRoundSchema),
  groups: z.array(z.object({
    stageId: z.string(),
    stageName: z.string(),
    lifecycle: TrainingStageLifecycleSchema,
    groupId: z.string(),
    groupName: z.string(),
    format: TrainingStageFormatSchema,
    participantCount: z.number().int().nonnegative(),
    problemCount: z.number().int().nonnegative(),
  })),
  groupChanges: z.array(z.object({
    id: z.string(),
    participantId: z.string(),
    fromGroupId: z.string().nullable().optional(),
    toGroupId: z.string(),
    reason: z.string(),
    appliedAt: DateTimeWireSchema,
  }).passthrough()),
  ranking: TrainingPeerProgressSchema.nullable(),
})

export const TrainingContracts = {
  listSessions: defineApiEndpoint({ key: 'training.sessions.list', method: 'GET', scope: 'organization', query: TrainingSessionListQuerySchema, data: TrainingSessionListSchema }),
  createSession: defineApiEndpoint({ key: 'training.sessions.create', method: 'POST', scope: 'organization', body: TrainingSessionCreateInputSchema, data: TrainingSessionSummarySchema }),
  listParticipantCandidates: defineApiEndpoint({ key: 'training.participants.candidates', method: 'POST', scope: 'organization', body: TrainingParticipantCandidateInputSchema, data: TrainingParticipantCandidatesSchema }),
  getWorkspace: defineApiEndpoint({ key: 'training.workspace', method: 'GET', scope: 'organization', data: TrainingWorkspaceSchema }),
  createStage: defineApiEndpoint({ key: 'training.stage.create', method: 'POST', scope: 'organization', body: TrainingStageMutationSchema, data: TrainingWorkspaceSchema }),
  updateStage: defineApiEndpoint({ key: 'training.stage.update', method: 'PUT', scope: 'organization', body: TrainingStageMutationSchema, data: TrainingWorkspaceSchema }),
  updateVisibility: defineApiEndpoint({ key: 'training.visibility.update', method: 'PATCH', scope: 'organization', body: TrainingVisibilityUpdateSchema, data: TrainingWorkspaceSchema }),
  deleteStage: defineApiEndpoint({ key: 'training.stage.delete', method: 'DELETE', scope: 'organization', body: TrainingExpectedRevisionSchema, data: TrainingWorkspaceSchema }),
  stageCommand: defineApiEndpoint({ key: 'training.stage.command', method: 'POST', scope: 'organization', body: TrainingStageCommandInputSchema, data: TrainingWorkspaceSchema }),
  focusCommand: defineApiEndpoint({ key: 'training.focus.command', method: 'POST', scope: 'organization', body: TrainingFocusCommandInputSchema, data: TrainingWorkspaceSchema }),
  getProblemContent: defineApiEndpoint({ key: 'training.problem-content', method: 'GET', scope: 'organization', query: TrainingProblemContentQuerySchema, data: TrainingProblemContentSchema }),
  getGroupContent: defineApiEndpoint({ key: 'training.group-content', method: 'GET', scope: 'organization', query: TrainingGroupContentQuerySchema, data: TrainingGroupContentSchema }),
  actOnInvitation: defineApiEndpoint({ key: 'training.invitation.action', method: 'POST', scope: 'organization', body: TrainingInvitationActionSchema, data: z.object({ id: z.string(), status: z.string() }) }),
  heartbeat: defineApiEndpoint({ key: 'training.heartbeat', method: 'POST', scope: 'organization', body: TrainingHeartbeatInputSchema, data: z.object({ participant: z.object({ id: z.string() }).passthrough(), progress: TrainingProgressSchema }) }),
  getDraft: defineApiEndpoint({ key: 'training.draft.get', method: 'GET', scope: 'organization', data: TrainingDraftSchema.nullable() }),
  saveDraft: defineApiEndpoint({ key: 'training.draft.save', method: 'PUT', scope: 'organization', body: TrainingDraftInputSchema, data: TrainingDraftSchema }),
  submit: defineApiEndpoint({ key: 'training.submit', method: 'POST', scope: 'organization', body: TrainingSubmitInputSchema, data: TrainingSubmitResultSchema }),
  getPeerProgress: defineApiEndpoint({ key: 'training.peer-progress', method: 'GET', scope: 'organization', query: TrainingPeerProgressQuerySchema, data: TrainingPeerProgressSchema }),
  getSubmissions: defineApiEndpoint({ key: 'training.submissions', method: 'GET', scope: 'organization', query: TrainingSubmissionsQuerySchema, data: TrainingSubmissionsSchema }),
  getProblemSubmissions: defineApiEndpoint({ key: 'training.problem-submissions', method: 'GET', scope: 'organization', query: TrainingProblemSubmissionsQuerySchema, data: TrainingProblemSubmissionsSchema }),
  getProblemNonSubmitters: defineApiEndpoint({ key: 'training.problem-non-submitters', method: 'GET', scope: 'organization', query: TrainingProblemNonSubmittersQuerySchema, data: TrainingProblemNonSubmittersSchema }),
  getCoachDashboard: defineApiEndpoint({ key: 'training.coach-dashboard', method: 'GET', scope: 'organization', data: TrainingCoachDashboardSchema }),
  getReport: defineApiEndpoint({ key: 'training.report', method: 'GET', scope: 'organization', query: TrainingReportQuerySchema, data: TrainingReportSchema }),
} as const

export type TrainingWorkspace = z.infer<typeof TrainingWorkspaceSchema>
export type TrainingCoachDashboard = z.infer<typeof TrainingCoachDashboardSchema>
export type TrainingReport = z.infer<typeof TrainingReportSchema>
export type TrainingSessionCreateInput = z.infer<typeof TrainingSessionCreateInputSchema>
export type TrainingStageInput = z.infer<typeof TrainingStageInputSchema>

export type TrainingPeerProgress = z.infer<typeof TrainingPeerProgressSchema>
