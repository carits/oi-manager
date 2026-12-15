import { expect, it, vi } from 'vitest'
import { listAssignments } from '../src/modules/assignment/assignment.service'

const db = vi.hoisted(() => {
  const rows = Array.from({ length: 21 }, (_, i) => ({
    id: i + 1, status: 'OPEN', CreatorMembership: { User: { username: 'teacher' } },
    Problems: [], Recipients: [],
  }))
  // Simulate the ordered dataset, checking the predicate passed to both queries.
  function eligible(where: any) {
    const unfinished = where.AND.find((part: any) => part.OR?.some((p: any) => p.Problems))
    if (!unfinished) return rows
    expect(unfinished.OR[1].Problems.some).toMatchObject({
      category: 'REQUIRED', removedAt: null, Progress: { none: {
        Recipient: { userId: 7, status: { not: 'REMOVED' } },
        learningStatus: { in: ['COMPLETED', 'EXEMPT'] },
      } },
    })
    return rows.filter(row => row.id === 21)
  }
  return {
    teamMember: { findMany: async () => [] },
    user: { findUnique: async () => ({ role: 'user' }) },
    assignmentRecipient: { findMany: async () => [] },
    assignment: {
      count: async ({ where }: any) => eligible(where).length,
      findMany: async ({ where, skip, take }: any) => eligible(where).slice(skip, skip + take),
      groupBy: async () => [{ status: 'OPEN', _count: { _all: 21 } }],
    },
  }
})
vi.mock('../src/prisma', () => ({ prisma: db }))
vi.mock('../src/modules/authorization/capabilities', () => ({
  resolveOrganizationAuthorizationsForUser: async () => [],
}))
it('学生先筛选再分页，教师仍可查看全部进行中的作业', async () => {
  const query = { organizationId: '42', statusGroup: 'active', pageSize: 20 }
  const student = await listAssignments(7, { ...query, personal: '1' })
  expect(student.items.map(item => item.id)).toEqual([21])
  expect(student.pagination.total).toBe(1)
  expect(student.pendingCount).toBe(1)
  const teacher = await listAssignments(9, query)
  expect(teacher.items).toHaveLength(20)
  expect(teacher.pagination).toMatchObject({ total: 21, totalPages: 2 })
})
