import { describe, expect, it } from 'vitest'
import {
  AssignmentProgressDataSchema,
  DataMarketContracts,
  ContestRatingParticipationSchema,
  ContestSubmissionListItemSchema,
  ContestTestSetUpdatePreviewSchema,
  ProblemAttachmentSchema,
  ProblemEditorDetailSchema,
  TrainingSessionListSchema,
} from '@oi-manager/contracts'
import { normalizeTrainingResponse } from '../src/modules/training-engine/training-engine.routes'

describe('资源 ID 数字化后的响应契约', () => {
  it('数据商品数字资源在既有文本边界规范序列化，授权仍保留字符串身份', () => {
    const productId = DataMarketContracts.createProduct.data.shape.id
    expect(productId.parse('17')).toBe('17')
    for (const invalid of [17, '0', '-1', '1.2', 'uuid', '01']) {
      expect(productId.safeParse(invalid).success).toBe(false)
    }
    const purchase = {
      id: '1', dataProductId: '17', priceId: '2', qualitySnapshotId: '3',
      caritsTransactionId: '4', licenseType: 'PERSONAL', amountCarits: '90',
      purchasedGraphHash: 'graph', status: 'POSTED', createdAt: new Date('2026-10-26T00:00:00Z'),
      Entitlement: {
        id: 'e03dbd04-a34e-4f7c-a312-d79de390f327', problemId: '9',
        slot: 'STABLE', licenseType: 'PERSONAL', downloadAllowed: true, importAllowed: true,
      },
    }
    const parsed = DataMarketContracts.purchase.data.parse(purchase)
    expect(parsed.createdAt).toBe('2026-10-26T00:00:00.000Z')
    expect(parsed.Entitlement?.id).toBe(purchase.Entitlement.id)
    expect(DataMarketContracts.purchase.data.safeParse({ ...purchase, amountCarits: 90 }).success).toBe(false)
    expect(DataMarketContracts.purchase.data.safeParse({ id: '1' }).success).toBe(false)
  })

  it('比赛提交列表保留数字用户与比赛题目 ID', () => {
    const row = ContestSubmissionListItemSchema.parse({
      id: 101, userId: 7, userName: '教师', username: 'teacher1', avatar: null,
      problemAlias: 'A', problemOrderIndex: 0, contestProblemId: 99,
      language: 'cpp17', result: 'accepted', score: 100, timeUsed: 1,
      memoryUsed: 1024, codeLength: 20, ojRemoteId: null,
      createdAt: new Date('2026-10-17T00:00:00Z'),
    })
    expect(row.userId).toBe(7)
    expect(row.contestProblemId).toBe(99)
    expect(ContestSubmissionListItemSchema.safeParse({ ...row, userId: '7' }).success).toBe(false)
  })

  it('比赛测试数据预览接受数字题目 ID', () => {
    const preview = ContestTestSetUpdatePreviewSchema.parse({
      contestProblemId: 99, problemId: 45, problemTitle: '题目',
      currentGraphHash: null, currentFencingToken: null,
      stableGraphHash: null, stableFencingToken: null,
      pending: false, frozen: false, frozenReason: null, submissionCount: 0,
    })
    expect([preview.contestProblemId, preview.problemId]).toEqual([99, 45])
  })

  it('训练列表正确输出日期并保留当前路由的 ID 形状', () => {
    const list = TrainingSessionListSchema.parse({
      items: [{
        id: '6', title: '训练', state: 'IDLE', statusRevision: 0,
        currentRoundId: null, createdAt: new Date('2026-10-17T00:00:00Z'),
      }],
      invitations: { items: [], page: 1, pageSize: 20, total: 0, totalPages: 0 },
      stateCounts: {}, pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
    })
    expect(list.items[0].createdAt).toBe('2026-10-17T00:00:00.000Z')
  })
  it('训练响应转换保留提交 ID 数值与日期', () => {
    const date = new Date('2026-10-17T00:00:00Z')
    const response = normalizeTrainingResponse({
      id: 6, createdAt: date, countedSubmissionId: 81, latestSubmissionId: 82,
      recentSubmissions: [{ id: 83, sessionProblemId: 9 }],
      submissions: [{ id: 84, stageId: 2, user: { id: 7 } }],
      participants: [{ id: 5, latestSubmission: { id: 85, sessionProblemId: 9 } }],
    }, '', 'training.workspace') as Record<string, any>
    expect(response.id).toBe('6')
    expect(response.createdAt).toBe(date)
    expect([response.countedSubmissionId, response.latestSubmissionId]).toEqual([81, 82])
    expect(response.recentSubmissions[0]).toMatchObject({ id: 83, sessionProblemId: '9' })
    expect(response.submissions[0]).toMatchObject({ id: 84, stageId: '2', user: { id: '7' } })
    expect(response.participants[0].latestSubmission.id).toBe(85)
    expect(normalizeTrainingResponse({ id: 86 }, '', 'training.submit')).toEqual({ id: 86 })
  })


  it('题目详情与附件使用数字资源 ID', () => {
    expect(ProblemEditorDetailSchema.shape.id.parse(45)).toBe(45)
    expect(ProblemEditorDetailSchema.shape.ownerId.parse(7)).toBe(7)
    const attachment = ProblemAttachmentSchema.parse({
      id: 8, problemId: 45, fileName: 'sample.txt', fileSize: 3,
      fileUrl: '/api/problems/45/attachments/8', description: null,
      uploadedAt: new Date('2026-10-17T00:00:00Z'),
    })
    expect(attachment.problemId).toBe(45)
  })

  it('作业矩阵区分数字关联 ID 与字符串进度记录 ID', () => {
    const result = AssignmentProgressDataSchema.parse({
      problems: [],
      recipients: [{
        id: 3, user: { id: 7, username: 'student1', displayName: '学生', avatar: null },
        score: 0, rawScore: 0, adjustment: 0, completedProblems: 0,
        lateProblems: 0, correctionProblems: 0,
        progress: [{
          id: 'progress-uuid', assignmentProblemId: 12,
          learningStatus: 'NOT_STARTED', timelinessStatus: 'ON_TIME',
          correctionStatus: 'NONE',
        }],
      }],
      participationCounts: { total: 1, submitted: 0, unsubmitted: 1 },
    })
    expect(result.recipients[0].id).toBe(3)
    expect(result.recipients[0].progress[0].assignmentProblemId).toBe(12)
    expect(result.recipients[0].progress[0].id).toBe('progress-uuid')
  })

  it('Rating 参赛组织响应与已有字符串快照一致', () => {
    const data = ContestRatingParticipationSchema.parse({
      scope: 'BOTH', context: 'platform', fixed: false,
      selectedOrganizationId: '8', selectionPersisted: true,
      selectedOrganization: { id: '8', name: '学校' },
      organizations: [{ id: '8', name: '学校' }],
      requiresExplicitSelection: false, canChange: true,
      locked: false, firstSubmissionAt: null,
    })
    expect(data.selectedOrganizationId).toBe('8')
  })
})
