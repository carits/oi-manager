import { prisma } from '../../src/prisma'

/**
 * 创建测试题单（含默认章节）
 */
export async function createTestProblemList(options: {
  ownerId: number
  organizationId?: number | null
  title?: string
  ownerType?: 'teacher' | 'student'
}) {
  const { ownerId, organizationId = null, title = '测试题单', ownerType = 'teacher' } = options

  const list = await prisma.problemList.create({
    data: {
      title,
      ownerId: String(ownerId),
      ownerType,
      scope: organizationId ? 'campus' : 'personal',
      organizationId,
      ProblemListSection: {
        create: { title: '默认章节', sortOrder: 0 }
      }
    },
    include: { ProblemListSection: true }
  })

  return { list, defaultSection: list.ProblemListSection[0] }
}

/**
 * 分享测试题单给指定用户
 */
export async function shareTestProblemList(options: {
  problemListId: number
  targetType: 'teacher' | 'student'
  targetId: number
  permission: 'view' | 'edit'
  sharedBy: number
}) {
  return prisma.problemListShare.create({
    data: {
      id: crypto.randomUUID(),
      problemListId: options.problemListId,
      targetType: options.targetType,
      targetId: String(options.targetId),
      permission: options.permission,
      sharedBy: String(options.sharedBy),
    }
  })
}

/**
 * 创建测试题目（用于条目测试）
 *
 * Carits 平台题号必须是纯数字，使用 Date.now() 保证唯一。
 * 非 Carits 平台无此限制。
 */
let testProblemCounter = 900000

export async function createTestProblem(options: {
  platform?: string
  problemId?: string
  title?: string
  ownerId?: number
}) {
  const { platform = 'carits', problemId, title = '测试题目', ownerId = 1 } = options

  const actualProblemId = problemId || (
    platform === 'carits'
      ? String(++testProblemCounter)
      : `P${Date.now()}`
  )

  return prisma.problem.create({
    data: {
      id: ++testProblemCounter,
      platform,
      problemId: actualProblemId,
      title,
      ownerId,
      visibility: 'public',
      libraryScope: 'platform',
      libraryKey: 'platform',
      status: 'published',
      publishedAt: new Date(),
      statementType: 'none',
      solutionType: 'none',
    }
  })
}
