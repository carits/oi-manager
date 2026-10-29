import { z } from 'zod'
import { DateTimeWireSchema, defineApiEndpoint } from './http'
import { RankingTrackSchema } from './ranking'

const PublicProfileIdentitySchema = z.object({
  id: z.number().int().positive().max(2147483647),
  username: z.string().min(1),
  avatar: z.string().nullable(),
  bio: z.string().nullable(),
})

const RatingHistoryPointSchema = z.object({
  contestId: z.number().int().positive(),
  contestTitle: z.string().min(1),
  ratingBefore: z.number(),
  ratingAfter: z.number(),
  appliedDelta: z.number(),
  rank: z.number().int().positive(),
  fieldSize: z.number().int().positive(),
  at: DateTimeWireSchema,
})

const ProfileRatingTrackSchema = z.object({
  scope: z.enum(['GLOBAL', 'ORGANIZATION']),
  organizationId: z.number().int().positive().nullable(),
  organizationName: z.string().nullable(),
  track: RankingTrackSchema,
  rating: z.number().nullable(),
  peakRating: z.number().nullable(),
  ratedContestCount: z.number().int().nonnegative(),
  provisional: z.boolean().nullable(),
  history: z.array(RatingHistoryPointSchema),
})

const PracticeSummarySchema = z.object({
  submissionCount: z.number().int().nonnegative(),
  attemptedProblemCount: z.number().int().nonnegative(),
  passedProblemCount: z.number().int().nonnegative(),
  difficultyDistribution: z.array(z.object({
    difficulty: z.string().min(1),
    problemCount: z.number().int().nonnegative(),
  })),
  knowledgeEvidence: z.array(z.object({
    name: z.string().min(1),
    problemCount: z.number().int().nonnegative(),
  })),
})

const ActivityDaySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  submissionCount: z.number().int().nonnegative(),
})

const RecentSubmissionSchema = z.object({
  id: z.number().int().positive(),
  problemId: z.string().min(1),
  problemResourceId: z.number().int().positive().nullable(),
  platform: z.string().min(1),
  result: z.string().nullable(),
  score: z.number().nullable(),
  submittedAt: DateTimeWireSchema,
  organizationId: z.number().int().positive().nullable().optional(),
  assignmentId: z.number().int().positive().nullable().optional(),
  assignmentProblemId: z.number().int().positive().nullable().optional(),
  trainingSessionId: z.number().int().positive().nullable().optional(),
  trainingSessionProblemId: z.number().int().positive().nullable().optional(),
})

const RecentContestSchema = z.object({
  id: z.number().int().positive(),
  title: z.string().min(1),
  endedAt: DateTimeWireSchema.nullable(),
  rank: z.number().int().positive().nullable(),
  ratingDelta: z.number().nullable(),
  track: RankingTrackSchema.nullable(),
})

export const PersonalProfileOverviewSchema = z.object({
  user: PublicProfileIdentitySchema,
  viewer: z.object({
    isSelf: z.boolean(),
    visibility: z.enum(['public', 'private']),
  }),
  ratings: z.array(ProfileRatingTrackSchema),
  practice: PracticeSummarySchema,
  activity: z.array(ActivityDaySchema),
  recentContests: z.array(RecentContestSchema),
  recentSubmissions: z.array(RecentSubmissionSchema),
  checkedAt: DateTimeWireSchema,
})
export type PersonalProfileOverview = z.infer<typeof PersonalProfileOverviewSchema>


export const PersonalProfilePrivacySchema = z.object({
  profile: z.boolean(),
  rating: z.boolean(),
  practice: z.boolean(),
  activity: z.boolean(),
  contests: z.boolean(),
  submissions: z.boolean(),
}).strict()
export type PersonalProfilePrivacy = z.infer<typeof PersonalProfilePrivacySchema>

const LearningTaskBaseSchema = z.object({
  id: z.string().min(1),
  resourceId: z.number().int().positive(),
  title: z.string().min(1),
  organizationId: z.number().int().positive().nullable(),
  organizationName: z.string().nullable(),
  problemId: z.number().int().positive().nullable(),
  problemCount: z.number().int().nonnegative(),
  actionAt: DateTimeWireSchema.nullable(),
  dueAt: DateTimeWireSchema.nullable(),
})
export const PersonalLearningTaskSchema = z.discriminatedUnion('kind', [
  LearningTaskBaseSchema.extend({
    kind: z.literal('assignment'), organizationId: z.number().int().positive(),
    status: z.enum(['SCHEDULED', 'OPEN', 'OVERDUE']),
  }),
  LearningTaskBaseSchema.extend({
    kind: z.literal('correction'), organizationId: z.number().int().positive(),
    problemId: z.number().int().positive(), status: z.literal('REVIEWING'),
  }),
  LearningTaskBaseSchema.extend({
    kind: z.literal('training'), status: z.enum(['RUNNING', 'PAUSED']),
    stageId: z.number().int().positive(), groupId: z.number().int().positive(),
  }),
])
export type PersonalLearningTask = z.infer<typeof PersonalLearningTaskSchema>
export const PersonalLearningFeedSchema = z.object({
  items: z.array(PersonalLearningTaskSchema).max(100),
  hasMore: z.boolean(), checkedAt: DateTimeWireSchema,
})
export type PersonalLearningFeed = z.infer<typeof PersonalLearningFeedSchema>
export const PersonalLearningContracts = {
  tasks: defineApiEndpoint({ key: 'identity.personalLearningTasks', method: 'GET',
    scope: 'account', query: z.object({}).strict(), data: PersonalLearningFeedSchema }),
} as const

export const PersonalProfileContracts = {
  privacy: defineApiEndpoint({
    key: 'identity.personalProfilePrivacy',
    method: 'PATCH',
    scope: 'account',
    data: PersonalProfilePrivacySchema,
    body: PersonalProfilePrivacySchema,
  }),
  overview: defineApiEndpoint({
    key: 'identity.personalProfileOverview',
    method: 'GET',
    query: z.object({}).strict(),
    scope: 'public',
    data: PersonalProfileOverviewSchema,
  }),
} as const
