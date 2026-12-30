// 不在错误、报告或子进程环境中携带数据库连接。
export function removeDatabaseCredentials(env: NodeJS.ProcessEnv) {
  for (const name of Object.keys(env)) {
    if (/(^|_)(DATABASE_URL|DATABASE_IDENTITY|DIRECT_URL|DB_URL|DB_PASSWORD|DATABASE_PASSWORD|DB_DSN|SERVER_ENV|DATABASE_DSN|DOTENV_CONFIG_PATH)$|^PG(?:HOST|HOSTADDR|PORT|USER|PASSWORD|PASSFILE|DATABASE|SERVICE|SERVICEFILE|OPTIONS|SSLCERT|SSLKEY)$|^POSTGRES_/i.test(name)) {
      delete env[name]
    }
  }
  // 仅删除变量会导致 Prisma 或 dotenv 回填工作目录中的业务连接。
  env.DATABASE_URL = 'disabled://tests-must-use-api'
  env.OI_TEST_PROCESS = '1'
}

removeDatabaseCredentials(process.env)
