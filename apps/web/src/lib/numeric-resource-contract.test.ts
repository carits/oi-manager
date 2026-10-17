import { describe, expect, it } from 'vitest'
import {
  AiTokenPoolSchema,
  AssignmentProgressCellSchema,
  CaritsAccountSchema,
  ContributionEventSchema,
  ContestStatementManagementSchema,
  ContestSubmissionUserSchema,
  EvaluationCreditPurchaseSchema,
  OrganizationCreationApplicationSchema,
  OrganizationManagedInvitationSchema,
  RatingAccountSchema,
  JudgeProgramDraftSchema,
  JudgeProgramSchema,
  ProblemListSummarySchema,
  ProblemHackAttemptSchema,
  SolutionVerificationSchema,
  SolutionReviewRecordSchema,
  SimilarityComparisonSchema,
  TeamIdentitySchema,
  TeamInvitationSchema,
  TeamProblemListItemSchema,
  TeamProblemListLinkSchema,
} from '@oi-manager/contracts'

const now = '2026-10-17T00:00:00.000Z'

describe('数字资源 ID 响应契约', () => {
  it('接受数字资源 ID，同时保留金额字符串', () => {
    expect(AiTokenPoolSchema.safeParse({
      id: 1, availableTokens: '10', reservedTokens: '0', consumedTokens: '0',
      version: 1, status: 'active', createdAt: now, updatedAt: now,
    }).success).toBe(true)
    expect(CaritsAccountSchema.safeParse({
      currency: 'Carits币', accountStatus: 'active', accountId: 3,
      balance: '20', availableBalance: '20', debtBalance: '0',
    }).success).toBe(true)
    expect(EvaluationCreditPurchaseSchema.safeParse({
      id: 7, packageCode: 'EVAL_5K', caritsAmount: '10',
      evaluationCredits: 5000, status: 'posted', createdAt: now,
    }).success).toBe(true)
    expect(EvaluationCreditPurchaseSchema.safeParse({
      id: '7', packageCode: 'EVAL_5K', caritsAmount: '10',
      evaluationCredits: 5000, status: 'posted', createdAt: now,
    }).success).toBe(false)
  })

  it('接受组织、作业和 Rating 的数字关联', () => {
    expect(OrganizationCreationApplicationSchema.safeParse({
      id: 8, organizationType: 'school', name: '测试学校', region: '北京市/海淀区',
      schoolType: '高中', educationSystem: '6-3-3', applicantRealName: '测试教师',
      description: '测试申请说明', status: 'approved', createdOrganizationId: 42,
      createdAt: now, updatedAt: now,
    }).success).toBe(true)
    expect(OrganizationManagedInvitationSchema.safeParse({
      id: 9, memberRole: 'teacher', relationType: 'employee',
      status: 'pending', createdAt: now,
    }).success).toBe(true)
    expect(AssignmentProgressCellSchema.safeParse({
      id: 'progress-uuid', assignmentProblemId: 11, learningStatus: 'IN_PROGRESS',
      timelinessStatus: 'ON_TIME', correctionStatus: 'NONE',
    }).success).toBe(true)
    expect(RatingAccountSchema.safeParse({
      id: 12, poolId: 13, rating: 1500, peakRating: 1500,
      ratedContestCount: 0, provisional: true, track: 'OI',
      scope: 'ORGANIZATION', organizationId: 42,
    }).success).toBe(true)
  })

  it('接受比赛管理中的数字用户与比赛题目 ID', () => {
    expect(ContestSubmissionUserSchema.safeParse({
      id: 319, username: 'teacher1',
    }).success).toBe(true)
    expect(ContestStatementManagementSchema.safeParse({
      contest: { id: 713, title: '测试比赛', type: 'contest' },
      problems: [{
        contestProblemId: 99, alias: 'A', orderIndex: 0, title: '题目',
        options: [], selected: [],
      }],
    }).success).toBe(true)
  })
  it('团队成员和关联题单使用真实 ID 类型，邀请记录保留字符串 ID', () => {
    expect(TeamIdentitySchema.safeParse({ id: 319, name: '教师', username: 'teacher1' }).success).toBe(true)
    expect(TeamInvitationSchema.safeParse({
      id: 'invitation-uuid', teamId: 5, teamName: '训练队', schoolName: '',
      memberCount: 2, ownerName: '教师', invitedAt: now,
    }).success).toBe(true)
    expect(TeamProblemListItemSchema.safeParse({
      id: 'link-uuid', problemListId: 7, addedBy: '319', addedByName: '教师',
      addedByRole: 'owner', sortOrder: 0, createdAt: now,
      problemList: {
        id: 7, title: '基础题单', description: null, ownerId: '319',
        ownerName: '教师', ownerType: 'user', sectionCount: 1, entryCount: 2,
      },
    }).success).toBe(true)
    expect(TeamProblemListLinkSchema.safeParse({ id: 'link-uuid', teamId: 5, problemListId: 7 }).success).toBe(true)
    const hack = {
      id: 6, problemId: '40', userId: 319, contributionOrganizationId: 42,
      contributionOrganizationName: '学校', status: 'accepted', inputMode: 'data',
      hackLanguage: 'cpp17', affectedSubtaskIds: [],
      createdAt: now, updatedAt: now,
    }
    expect(ProblemHackAttemptSchema.safeParse(hack).success).toBe(true)
    expect(ProblemHackAttemptSchema.safeParse({ ...hack, id: '6' }).success).toBe(false)
    const problemList = {
      id: 7, title: '基础题单', description: null, ownerId: '319',
      createdAt: now, updatedAt: now, _count: { Entries: 2 }, _permission: 'admin',
    }
    expect(ProblemListSummarySchema.safeParse(problemList).success).toBe(true)
    expect(ProblemListSummarySchema.safeParse({ ...problemList, id: '7' }).success).toBe(false)
  })
  it('题解审核与相似来源保持数字资源 ID', () => {
    expect(SolutionVerificationSchema.safeParse({
      id: 1, status: 'PASSED', createdAt: now,
    }).success).toBe(true)
    expect(SolutionReviewRecordSchema.safeParse({
      id: 2, reviewType: 'CONTENT', decision: 'APPROVE', createdAt: now,
    }).success).toBe(true)
    expect(SimilarityComparisonSchema.safeParse({
      source: {
        type: 'published_solution', id: 3, title: '题解', version: 1,
        author: { id: 319, username: 'teacher1' },
      },
      riskLevel: 'LOW', textSimilarityBasisPoints: 0,
      codeSimilarityBasisPoints: 0, maximumSimilarityBasisPoints: 0, matches: [],
    }).success).toBe(true)
  })
  it('贡献事件使用数字 ID，来源证据保留文本标识', () => {
    const event = {
      id: 1, type: 'candidate_promoted', sourceType: 'candidate',
      sourceId: 'candidate-1', score: 100, status: 'accepted', createdAt: now,
      evidence: { problemId: '40' },
    }
    expect(ContributionEventSchema.safeParse(event).success).toBe(true)
    expect(ContributionEventSchema.safeParse({ ...event, id: '1' }).success).toBe(false)
  })
  it('评测程序与草稿关联 ID 按数据库类型校验', () => {
    const draft = {
      id: 'draft-1', problemId: 40, programId: 2, userId: '319', kind: 'validator',
      name: '校验器', language: 'cpp17', protocol: 'oj.validator/v1',
      templateId: null, templateVersion: null, source: 'int main() {}',
      protocolConfig: null, fixtures: [], revision: 1, createdAt: now, updatedAt: now,
    }
    expect(JudgeProgramDraftSchema.safeParse(draft).success).toBe(true)
    const program = {
      id: 2, problemId: 40, kind: 'validator', name: '校验器', language: 'cpp17',
      currentVersionId: '3', status: 'active', createdBy: '319',
      createdAt: now, updatedAt: now, versions: [],
    }
    expect(JudgeProgramSchema.safeParse(program).success).toBe(true)
  })
})
