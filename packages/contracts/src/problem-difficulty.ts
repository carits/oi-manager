import { z } from 'zod'
import { DateTimeWireSchema, defineApiEndpoint } from './http'

export const ProblemDifficultyCodeSchema = z.enum(['D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10', 'D11', 'D12', 'D13', 'D14'])
export const ProblemDifficultyStatusSchema = z.enum(['PENDING', 'SUGGESTED', 'CONFIRMED', 'REVIEW_REQUIRED'])
export const ProblemDifficultyLevels = [
  { code: 'D0', name: '入门预备', definition: '基本代码结构、固定输出、简单输入、变量与类型练习', boundary: '需要多步推理的题不应归入此级' },
  { code: 'D1', name: '入门', definition: '简单公式、表达式、直接数值计算', boundary: '不能仅因代码短就判为入门' },
  { code: 'D2', name: '入门进阶', definition: '多分支、循环计数、简单累加、直接模拟', boundary: '基础语法组合，不涉及复杂建模' },
  { code: 'D3', name: '普及−', definition: '线性扫描、简单枚举、基础数组与字符串处理', boundary: '从语法组合进入将题意转为明确算法过程' },
  { code: 'D4', name: '普及', definition: '常见基础算法、典型边界处理、基础数学、枚举与模拟组合', boundary: '主动选择常见方法并处理典型边界' },
  { code: 'D5', name: '普及+', definition: '基础递推、初级搜索、简单贪心、入门数据结构，需要一定推导', boundary: '由单一常见方法进入组合、优化或推导' },
  { code: 'D6', name: '提高−', definition: '识别算法适用条件、基础 DP、二分答案入门、图遍历及常见优化', boundary: '需要独立识别模型及适用条件，套模板不等于提高' },
  { code: 'D7', name: '提高', definition: '独立构造常见进阶模型，理解状态、转移或结构性质', boundary: '由模型应用进入独立构造，不仅看算法名称' },
  { code: 'D8', name: '提高+', definition: '多步骤推导、算法组合、复杂状态转移或非平凡优化', boundary: '由单个进阶模型进入复杂组合或非平凡优化' },
  { code: 'D9', name: '省选−', definition: '高级算法的标准应用，较复杂图论、数据结构或 DP', boundary: '提高综合设计之上具有高级算法门槛与更长证明链' },
  { code: 'D10', name: '省选', definition: '多个关键步骤的独立设计、复杂优化和严格论证', boundary: '由高级算法标准应用进入多个关键步骤的独立设计' },
  { code: 'D11', name: '省选+', definition: '抽象建模、关键性质发现、复杂证明与较长推理链', boundary: '复杂组合之上需要关键性质发现与高难度证明' },
  { code: 'D12', name: 'NOI−', definition: '复杂约束下的高阶建模、算法组合和复杂度分析', boundary: '省选复杂设计之上需要更深层综合建模与约束分析' },
  { code: 'D13', name: 'NOI', definition: '深层性质发现、非显然转化、多个关键引理与综合设计', boundary: '必须指出更难发现的核心突破与关键转化' },
  { code: 'D14', name: 'NOI+/CTS', definition: '极高难度综合问题、深层结构、复杂理论推导或证明', boundary: '须有完整解法证据，推导、证明或理论综合难度明显更高' },
] as const
export function formatProblemDifficulty(value?: string | null): string {
  const level = ProblemDifficultyLevels.find(item => item.code === value)
  return level ? `${level.code} · ${level.name}` : '待评定'
}
export const ProblemDifficultyEvidenceSchema = z.object({
  knowledge: z.string().trim().min(1).max(4000), modeling: z.string().trim().min(1).max(4000),
  implementation: z.string().trim().min(1).max(4000), representativeSolution: z.string().trim().min(1).max(12000),
  complexity: z.string().trim().min(1).max(2000), simplerAlternativeChecked: z.literal(true),
  performance: z.object({ source: z.string().trim().min(1).max(2000), timeRange: z.string().trim().min(1).max(500), targetAudience: z.string().trim().min(1).max(1000), sampleSize: z.number().int().positive() }).strict().optional(),
}).strict()
export const ProblemDifficultyInputSchema = z.object({
  action: z.enum(['SUGGEST', 'CONFIRM', 'REVIEW_REQUIRED', 'CALIBRATE']), level: ProblemDifficultyCodeSchema.nullable(),
  expectedRevision: z.number().int().nonnegative(), reason: z.string().trim().min(1).max(4000),
  expectedBasisHash: z.string().regex(/^[a-f0-9]{64}$/),
  evidence: ProblemDifficultyEvidenceSchema, method: z.enum(['MANUAL', 'RULE', 'AI']), idempotencyKey: z.string().trim().min(8).max(160),
}).strict().superRefine((input, ctx) => {
  if (input.action !== 'REVIEW_REQUIRED' && input.level === null) ctx.addIssue({ code: 'custom', message: '请选择难度等级', path: ['level'] })
  if (input.action !== 'SUGGEST' && input.method !== 'MANUAL') ctx.addIssue({ code: 'custom', message: '自动任务只能提交建议', path: ['method'] })
})
export const ProblemDifficultyReadSchema = z.object({
  difficulty: ProblemDifficultyCodeSchema.nullable(), status: ProblemDifficultyStatusSchema, revision: z.number().int().nonnegative(),
  basisHash: z.string(),
  externalRatingSummary: z.array(z.object({ platform: z.string(), value: z.string() })).optional(),
  canEvaluate: z.boolean(), canSuggest: z.boolean(), legacyValue: z.string().nullable().optional(), externalRatings: z.unknown().optional(),
})
export const ProblemDifficultyRecordSchema = z.object({
  id: z.number().int().positive(), action: z.string(), level: ProblemDifficultyCodeSchema.nullable(),
  status: ProblemDifficultyStatusSchema, method: z.string(), reason: z.string(), evidence: ProblemDifficultyEvidenceSchema,
  beforeSnapshot: z.unknown(), afterSnapshot: z.unknown(), standardVersion: z.string(), createdAt: DateTimeWireSchema,
  actor: z.object({ username: z.string() }),
})
const standardSchema = z.object({
  version: z.string(), status: z.enum(['DRAFT', 'PUBLISHED']),
  levels: z.array(z.object({ code: ProblemDifficultyCodeSchema, name: z.string(), definition: z.string(), boundary: z.string() })),
  calibration: z.object({ required: z.number(), completed: z.number(), disputed: z.number().optional() }),
})
export const ProblemDifficultyContracts = {
  standard: defineApiEndpoint({ key: 'problem-difficulty.standard', method: 'GET', scope: 'context', data: standardSchema }),
  read: defineApiEndpoint({ key: 'problem-difficulty.read', method: 'GET', scope: 'context', data: ProblemDifficultyReadSchema }),
  evaluate: defineApiEndpoint({ key: 'problem-difficulty.evaluate', method: 'POST', scope: 'context', body: ProblemDifficultyInputSchema, data: ProblemDifficultyReadSchema }),
  history: defineApiEndpoint({ key: 'problem-difficulty.history', method: 'GET', scope: 'context', data: z.object({ items: z.array(ProblemDifficultyRecordSchema) }) }),
  publish: defineApiEndpoint({ key: 'problem-difficulty.publish', method: 'POST', scope: 'context',
    body: z.object({ reason: z.string().trim().min(1).max(4000), examples: z.array(z.object({ level: ProblemDifficultyCodeSchema, positiveProblemId: z.number().int().positive(), counterProblemId: z.number().int().positive(), explanation: z.string().trim().min(1).max(4000) }).strict()).length(15) }).strict(), data: standardSchema }),
} as const
