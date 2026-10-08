/**
 * ⚠️ 已废弃 — 此脚本直接修改业务数据，不得作为日常操作入口。
 * 普通业务写入应使用受权限保护的 API；一次性数据修复按受控离线流程执行。
 * 详见 AGENTS.md 与 docs/development/WORKFLOW.md 的数据库操作边界。
 */

import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

async function main() {
  // 恢复 admin 为 super_admin
  await prisma.user.update({
    where: { username: 'admin' },
    data: { role: 'super_admin' }
  })
  console.log('admin role restored to super_admin')
  await prisma.$disconnect()
}

main()
