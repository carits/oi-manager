import type { Prisma } from '@prisma/client'
import { prisma } from '../../prisma'
import { publicDifficultyDto } from '../problem/problem-difficulty-policy'
import { calculateAssignmentGrade } from './assignment-grading'

export const ASSIGNMENT_INCLUDE = {
  CreatorMembership: {
    select: {
      id: true,
      userId: true,
      memberRole: true,
      User: { select: { username: true, avatar: true } },
      TeacherProfile: { select: { name: true, title: true, avatar: true } },
    },
  },
  Problems: {
    where: { removedAt: null },
    orderBy: { orderIndex: 'asc' as const },
    include: {
      Problem: { select: { id: true, platform: true, problemId: true, title: true, difficulty: true, difficultyStatus: true, allowedLanguages: true } },
    },
  },
  Recipients: {
    orderBy: { assignedAt: 'asc' as const },
    include: {
      User: { select: { id: true, username: true, avatar: true } },
      Membership: { select: { organizationId: true, StudentProfile: { select: { name: true, avatar: true } } } },
    },
  },
} satisfies Prisma.AssignmentInclude

export type AssignmentShape = Prisma.AssignmentGetPayload<{ include: typeof ASSIGNMENT_INCLUDE }> & { _count?: { Recipients: number; Problems?: number } }

export function assignmentCreatorIdentity(creator: AssignmentShape['CreatorMembership']) {
  const displayName = creator.TeacherProfile?.name.trim() || creator.User.username
  return {
    displayName,
    username: creator.User.username,
    title: creator.TeacherProfile?.title || null,
    avatar: creator.TeacherProfile?.avatar || creator.User.avatar,
  }
}
export function assignmentRecipientIdentity(recipient: AssignmentShape['Recipients'][number], organizationId: number) {
  // 组织姓名仅用于本次教学展示，不覆盖平台账号，也不读取其他组织的档案。
  const profile = recipient.Membership?.organizationId === organizationId ? recipient.Membership.StudentProfile : null
  return {
    ...recipient.User,
    displayName: profile?.name.trim() || recipient.User.username,
    avatar: profile?.avatar || recipient.User.avatar,
  }
}

export function summarizeAssignmentProgress(
  assignment: AssignmentShape,
  progress: Awaited<ReturnType<typeof prisma.assignmentProblemProgress.findMany>>,
  adjustments: Awaited<ReturnType<typeof prisma.assignmentScoreAdjustment.findMany>>,
) {
  const adjustmentsByRecipient = new Map<number, number>()
  for (const adjustment of adjustments) adjustmentsByRecipient.set(adjustment.recipientId, (adjustmentsByRecipient.get(adjustment.recipientId) || 0) + adjustment.delta)
  const progressByRecipient = new Map<number, typeof progress>()
  for (const item of progress) progressByRecipient.set(item.recipientId, [...(progressByRecipient.get(item.recipientId) || []), item])
  return {
    problems: assignment.Problems.map(problem => ({
      id: problem.id,
      orderIndex: problem.orderIndex,
      problem: publicDifficultyDto(problem.Problem),
      maxScore: problem.maxScore,
      targetScore: problem.targetScore,
      weight: problem.weight,
      category: problem.category,
      completionPolicy: problem.completionPolicy,
    })),
    recipients: assignment.Recipients.map(recipient => {
      const items = progressByRecipient.get(recipient.id) || []
      const grade = calculateAssignmentGrade(assignment, assignment.Problems, items)
      const rawScore = grade.rawScore
      const adjustment = adjustmentsByRecipient.get(recipient.id) || 0
      return {
        id: recipient.id, user: assignmentRecipientIdentity(recipient, assignment.organizationId), status: recipient.status,
        dueAtEffective: recipient.dueAtEffective, closeAtEffective: recipient.closeAtEffective,
        score: Math.max(0, rawScore + adjustment), rawScore, maxScore: grade.maxScore, gradeComponents: grade.components, adjustment,
        completedProblems: items.filter(item => item.learningStatus === 'COMPLETED').length,
        lateProblems: items.filter(item => item.timelinessStatus === 'LATE').length,
        correctionProblems: items.filter(item => ['NEEDS_CORRECTION', 'CORRECTING'].includes(item.correctionStatus)).length,
        progress: items,
      }
    }),
  }
}
