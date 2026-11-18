import { z } from 'zod'
import { DateTimeWireSchema, defineApiEndpoint } from './http'

export const SubmissionCaseResultSchema = z.object({
  caseId: z.union([z.number(), z.string()]).optional(),
  subtaskId: z.union([z.number(), z.string()]).optional(),
  result: z.string(),
  time: z.number().nullable().optional(),
  memory: z.number().nullable().optional(),
  score: z.number().nullable().optional(),
  source: z.string().nullable().optional(),
  message: z.string().nullable().optional(),
})

export const SubmissionSubtaskResultSchema = z.object({
  id: z.union([z.number(), z.string()]),
  type: z.string().optional(),
  score: z.number(),
  cases: z.array(SubmissionCaseResultSchema).optional(),
})

const InputIoSchema = z.union([
  z.object({ type: z.literal('stdin') }),
  z.object({ type: z.literal('file'), filename: z.string() }),
])
const OutputIoSchema = z.union([
  z.object({ type: z.literal('stdout') }),
  z.object({ type: z.literal('file'), filename: z.string() }),
])

export const SubmissionDetailSchema = z.object({
  id: z.number().int().positive(), userId: z.number().int().positive().optional(), username: z.string(),
  submitterName: z.string().optional(), submitterAvatar: z.string().nullable().optional(),
  oj: z.string().optional(), problemId: z.string().optional(), problemTitle: z.string().nullable().optional(),
  problemSourceHidden: z.boolean().optional(), problemIdentityHidden: z.boolean().optional(),
  sourcePlatform: z.string().nullable().optional(), sourceProblemId: z.string().nullable().optional(),
  result: z.string().nullable(), displayResult: z.string().optional(), hidden: z.boolean().optional(),
  timeUsed: z.number().nullable(), memoryUsed: z.number().nullable(), wallTimeUsed: z.number().nullable().optional(),
  timeoutReason: z.string().nullable().optional(), metricSource: z.string().nullable().optional(),
  score: z.number().nullable().optional(), cases: z.array(SubmissionCaseResultSchema).nullable().optional(),
  subtasks: z.array(SubmissionSubtaskResultSchema).nullable().optional(), codeLength: z.number().int().nonnegative(),
  language: z.string(), code: z.string().nullable(), canViewCode: z.boolean().optional(), submitMethod: z.string(),
  ojRemoteId: z.string().nullable(), hideRemoteId: z.boolean().optional(),
  ojAccountUsername: z.string().nullable().optional(), submittedAt: DateTimeWireSchema,
  errorMessage: z.string().nullable(), judgeMode: z.enum(['acm', 'oi']).optional(),
  activity: z.object({ kind: z.enum(['contest', 'training']), id: z.number().int().positive() }).nullable().optional(),
  trainingId: z.union([z.number().int(), z.string()]).nullable().optional(), trainingProblemId: z.number().int().positive().nullable().optional(),
  problemAlias: z.string().nullable().optional(), problemOrderIndex: z.number().int().nullable().optional(),
  contestFormat: z.string().nullable().optional(),
  io: z.object({ input: InputIoSchema, output: OutputIoSchema }).optional(),
})

export const SubmissionCreateInputSchema = z.object({
  problemInternalId: z.string().regex(/^[1-9]\d{0,9}$/).refine(value => Number(value) <= 2147483647, '题目编号无效'),
  language: z.string().min(1),
  code: z.string().refine(value => value.trim().length > 0, '代码不能为空'),
  submitMethod: z.literal('local').optional(),
  inputFilename: z.string().nullable().optional(),
  outputFilename: z.string().nullable().optional(),
})

export const SubmissionCreateResultSchema = z.object({
  submissionId: z.number().int().positive(),
  replayed: z.boolean().optional(),
})

export type SubmissionDetail = z.infer<typeof SubmissionDetailSchema>
export type SubmissionCreateInput = z.infer<typeof SubmissionCreateInputSchema>
export type SubmissionCreateResult = z.infer<typeof SubmissionCreateResultSchema>

export const SubmissionContracts = {
  detail: defineApiEndpoint({ key: 'submission.detail', method: 'GET', scope: 'context', data: SubmissionDetailSchema }),
  create: defineApiEndpoint({
    key: 'submission.create',
    method: 'POST',
    scope: 'context',
    body: SubmissionCreateInputSchema,
    data: SubmissionCreateResultSchema,
  }),
} as const
