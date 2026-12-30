import { PrismaClient } from '@prisma/client'
import { Client, Pool } from 'pg'
import { prisma } from '../src/prisma'
import { removeDatabaseCredentials } from '../../../scripts/lib/test-no-database'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { assertConnectedTestIdentity, isolatedTestTarget } from './helpers/test-database-safety'
const identity = { host: '127.0.0.1', port: '5432', database: 'oi_manager_quality_fixture', account: 'oi', schema: 'test' }
const environment = { TEST_DATABASE_URL: 'postgresql://oi:not-a-real-password@127.0.0.1:5432/oi_manager_quality_fixture?schema=test', TEST_DATABASE_IDENTITY: JSON.stringify(identity) }
describe('数据库测试的写入前守卫', () => {
  it('同时核对独立声明与连接目标，并隔离文件目录', () => {
    const target = isolatedTestTarget(environment, '/isolated/server')
    expect(target.identity).toEqual(identity)
    expect(target.storage.TESTDATA_DIR).toContain(path.join('test-results', 'integration', 'oi_manager_quality_fixture', 'test', 'testdata'))
    expect(() => assertConnectedTestIdentity(identity, { database: identity.database, account: 'oi', schema: 'test' })).not.toThrow()
  })
  it.each([
    {}, { TEST_DATABASE_URL: environment.TEST_DATABASE_URL }, { ...environment, TEST_DATABASE_IDENTITY: '{}' },
    { ...environment, TEST_DATABASE_IDENTITY: 'invalid' },
    ...['oi_manager', 'business', 'oi_manager_quality_other'].map(database => ({ ...environment, TEST_DATABASE_URL: environment.TEST_DATABASE_URL.replace(identity.database, database) })),
    ...['public', '', 'production'].map(schema => ({ ...environment, TEST_DATABASE_URL: environment.TEST_DATABASE_URL.replace('schema=test', `schema=${schema}`) })),
    { ...environment, TEST_DATABASE_URL: environment.TEST_DATABASE_URL.replace('127.0.0.1', '120.48.150.34') },
    { ...environment, TESTDATA_DIR: '/production/testdata' }, { ...environment, STORAGE_ROOT: '/production/uploads' },
  ])('拒绝缺省、共享库、远端、错误身份或业务文件目录 %#', env => {
    expect(() => isolatedTestTarget(env, '/isolated/server')).toThrow()
  })
  it.each(['database', 'account', 'schema'] as const)('连接后再次拒绝错误的 %s', key => {
    expect(() => assertConnectedTestIdentity(identity, { database: identity.database, account: 'oi', schema: 'test', [key]: 'wrong' })).toThrow()
  })
})

describe('测试不持有数据库凭据', () => {
  it('移除业务、测试、恢复库及 libpq 连接，阻止 dotenv 回填', () => {
    const env = { DATABASE_URL: 'sensitive', TEST_DATABASE_URL: 'sensitive', E2E_DATABASE_URL: 'sensitive',
      RESTORED_DATABASE_URL: 'sensitive', DIRECT_URL: 'sensitive', PGUSER: 'sensitive', PGPASSWORD: 'sensitive',
      PGPASSFILE: 'sensitive', POSTGRES_PASSWORD: 'sensitive', OI_MANAGER_SERVER_ENV: 'sensitive', LANG: 'zh' }
    removeDatabaseCredentials(env)
    expect(env).toEqual({ DATABASE_URL: 'disabled://tests-must-use-api', OI_TEST_PROCESS: '1', LANG: 'zh' })
  })
  it('不建立连接即可拒绝 Prisma、pg 和业务单例', () => {
    expect(() => new PrismaClient()).toThrow('禁止直连数据库')
    expect(() => new Client()).toThrow('禁止直连数据库')
    expect(() => new Pool()).toThrow('禁止直连数据库')
    expect(() => prisma.problem).toThrow('禁止直连数据库')
  })
})
