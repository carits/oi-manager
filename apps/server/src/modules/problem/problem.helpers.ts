/**
 * Problem Module - Helper Functions
 * 题目模块辅助函数
 */

import type { Prisma } from '@prisma/client'
import { prisma } from '../../prisma'
export { canModifyProblem } from './problem.access'

/**
 * 生成 Carits 平台题号（纯数字，从 1000 开始原子递增）
 *
 * 使用 CaritsSequence 单行表做原子自增，避免并发竞争。
 * 首次调用时自动初始化序列行。
 */
export async function generateCaritsProblemId(client: Prisma.TransactionClient = prisma): Promise<string> {
  const sequence = await client.carits_sequence.upsert({
    where: { id: 1 },
    create: { id: 1, nextId: 1001 },
    update: { nextId: { increment: 1 } },
  })
  if (sequence.nextId <= 1000) throw new Error('题号分配状态异常，请联系管理员')
  return String(sequence.nextId - 1)
}

/**
 * 获取当前用户的 ownerId 和 ownerType
 * ownerId 统一使用 userId，不再区分角色
 */
export async function getOwnerInfo(userId: string, role: string): Promise<{ ownerId: string; ownerType: string } | null> {
  let ownerType = 'teacher'
  if (role === 'student') {
    ownerType = 'student'
  } else if (role === 'super_admin' || role === 'platform_admin') {
    ownerType = 'admin'
  }
  return { ownerId: userId, ownerType }
}

/**
 * 检查是否有权限编辑/删除题目
 * super_admin 和 platform_admin 可以管理所有题目
 * 其他用户只能管理自己创建的题目
 */
