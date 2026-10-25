import path from 'node:path'
import { isolatedTestTarget } from './helpers/test-database-safety'

/**
 * This file MUST be loaded BEFORE any other setup files.
 * It sets environment variables that are needed at Prisma client
 * initialization time (which happens on import).
 *
 * Vitest loads setupFiles in order, so this file's side effects
 * execute before setup.ts imports prisma.
 */

// 必须在 Prisma 或存储模块导入前完成独立身份核对，禁止回退到共享库。
const target = isolatedTestTarget(process.env, path.resolve(__dirname, '..'))
process.env.DATABASE_URL = target.url
process.env.TESTDATA_DIR = target.storage.TESTDATA_DIR
process.env.STORAGE_ROOT = target.storage.STORAGE_ROOT
process.env.NODE_ENV = 'test'
process.env.APP_ENV = 'test'
process.env.COOKIE_SECURE = 'false'
process.env.CSRF_REQUIRE_ORIGIN = 'false'
process.env.JWT_SECRET = 'test-secret-key-for-testing-only'
