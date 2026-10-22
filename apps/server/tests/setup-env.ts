/**
 * This file MUST be loaded BEFORE any other setup files.
 * It sets environment variables that are needed at Prisma client
 * initialization time (which happens on import).
 *
 * Vitest loads setupFiles in order, so this file's side effects
 * execute before setup.ts imports prisma.
 */

// 使用测试数据库 — 必须在 prisma import 之前设置
// 测试环境使用 PostgreSQL（与开发/生产一致），使用独立的 test schema 隔离
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL
  || 'postgresql://oi:oi_password@localhost:5432/oi_manager?schema=test'
process.env.NODE_ENV = 'test'
process.env.APP_ENV = 'test'
process.env.COOKIE_SECURE = 'false'
process.env.CSRF_REQUIRE_ORIGIN = 'false'
process.env.JWT_SECRET = 'test-secret-key-for-testing-only'
