import type { Assignment } from '../../apps/web/src/features/assignment/model/types'
export const organization = { type: 'organization' as const, organizationId: 42, organizationName: '第一中学', organizationType: 'school', organizationMembershipId: 9, memberRole: 'owner', relationType: 'member', relationLabel: '学校负责人', availableModules: ['overview'], avatarUrl: '/fixture/organization.svg', logoUrl: '/fixture/logo.svg' }
export const user = { userId: 319, username: 'teacher1', accountRole: 'user' as const, workspaceMode: 'work' as const, avatar: '/fixture/personal.svg' }
export const assignment: Assignment = {
  id: '71', organizationId: '42', title: '批改矩阵布局验收', description: '仅隔离组件与模拟读取，不访问正式数据', status: 'CLOSED', statusRevision: 0,
  rosterMode: 'SNAPSHOT', gradingPolicy: 'BEST', gradingVersion: 2, baseScoreMax: 100, optionalScoringPolicy: 'NONE', optionalBonusMax: 0, challengeScoringPolicy: 'NONE', challengeBonusMax: 0,
  latePolicy: 'ALLOW', correctionPolicy: 'NONE', solutionReleasePolicy: 'CLOSED', editable: false, problemCount: 9, recipientCount: 8,
  openAt: '2026-10-01T00:00:00Z', dueAt: '2026-10-20T00:00:00Z', closeAt: '2026-10-20T00:00:00Z', Recipients: [],
  Problems: Array.from({ length: 9 }, (_, i) => ({ id: 31 + i, problemId: 100 + i, orderIndex: i, category: 'REQUIRED', required: true, maxScore: 100, judgeMaxScore: 100, targetScore: 80, weight: 1, completionPolicy: 'TARGET_SCORE', titleSnapshot: '题目' + (i + 1), statementsSnapshot: [], Problem: { id: 100 + i, platform: 'carits', problemId: String(1004 + i), title: '题目' + (i + 1) } })),
}
export function progress(problemId = '') {
  return { recipients: ['周同学', '钱同学', '赵同学', '陈同学', '刘同学', '测试同学', '很长的学生姓名用于布局', '李同学'].map((displayName, i) => ({
    id: i + 8, user: { id: 20 + i, username: i === 6 ? 'a_very_long_student_username_for_wrapping' : 'student' + i, displayName, avatar: null },
    score: 0, rawScore: 0, adjustment: 0, completedProblems: 0, lateProblems: 0, correctionProblems: 0, progress: [],
  })), problems: [], statusCounts: { NOT_STARTED: 8 }, pagination: { page: 1, pageSize: 40, total: 8, totalPages: 1 } }
}
