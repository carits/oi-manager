import path from 'node:path'

export type TestDatabaseIdentity = { host: string; port: string; database: string; account: string; schema: string }

export function isolatedTestTarget(env: NodeJS.ProcessEnv, serverRoot: string) {
  if (!env.TEST_DATABASE_URL || !env.TEST_DATABASE_IDENTITY) {
    throw new Error('数据库测试必须显式提供 TEST_DATABASE_URL 和独立核对的 TEST_DATABASE_IDENTITY，禁止默认连接共享库')
  }
  let url: URL, expected: TestDatabaseIdentity
  try { url = new URL(env.TEST_DATABASE_URL); expected = JSON.parse(env.TEST_DATABASE_IDENTITY) }
  catch { throw new Error('隔离数据库目标格式无效') }
  const actual: TestDatabaseIdentity = {
    host: url.hostname, port: url.port || '5432', database: decodeURIComponent(url.pathname.slice(1)),
    account: decodeURIComponent(url.username), schema: url.searchParams.get('schema') || '',
  }
  const knownCollaborationDatabase = actual.database === 'oi_manager_collaboration_empty_20261025'
  if (!expected || Object.keys(actual).some(key => typeof expected[key as keyof TestDatabaseIdentity] !== 'string'
    || actual[key as keyof TestDatabaseIdentity] !== expected[key as keyof TestDatabaseIdentity])
    || !['postgresql:', 'postgres:'].includes(url.protocol)
    || !['127.0.0.1', 'localhost', '[::1]'].includes(actual.host)
    || (!knownCollaborationDatabase && !/^oi_manager_(?:test|quality|ci|integration)(?:_[a-z0-9_]+)?$/.test(actual.database))
    || !actual.account || !/^(?:test|e2e)(?:_[a-z0-9_]+)?$/.test(actual.schema)) {
    throw new Error('隔离数据库身份不匹配或目标不属于专用测试库，拒绝连接')
  }
  const root = path.resolve(serverRoot, 'test-results/integration', actual.database, actual.schema)
  const storage: Record<'TESTDATA_DIR' | 'STORAGE_ROOT', string> = knownCollaborationDatabase
    ? {
        TESTDATA_DIR: path.resolve(serverRoot, 'test-results/collaboration-data'),
        STORAGE_ROOT: path.resolve(serverRoot, 'test-results/collaboration-data/uploads'),
      }
    : { TESTDATA_DIR: path.join(root, 'testdata'), STORAGE_ROOT: path.join(root, 'uploads') }
  for (const key of Object.keys(storage) as Array<keyof typeof storage>) {
    if (env[key] && path.resolve(env[key]!) !== storage[key]) throw new Error('测试文件目录不匹配，拒绝使用业务存储')
  }
  return { url: url.toString(), identity: actual, storage }
}

export function assertConnectedTestIdentity(expected: TestDatabaseIdentity, actual: { database: string; account: string; schema: string }) {
  if (actual?.database !== expected.database || actual?.account !== expected.account || actual?.schema !== expected.schema) {
    throw new Error('实际数据库身份与已核对隔离目标不一致，拒绝初始化和清理')
  }
}
