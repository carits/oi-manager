import logger from '../lib/logger'

/**
 * 环境变量配置和校验
 *
 * 在应用启动时校验关键配置，确保：
 * - 生产环境有必须的安全配置
 * - 开发环境允许更宽松的配置
 */

export const envConfig = {
  // 开发环境不需要强制校验的配置
  // SQLite 默认使用 file:./dev.db，不需要 DATABASE_URL
  required: [] as string[],
  productionOnly: ['JWT_SECRET', 'CORS_ORIGINS', 'JUDGE_TOKEN', 'JUDGE_NODE_TOKENS_JSON', 'JUDGE_HOSTS_JSON', 'ACCOUNT_ENCRYPT_KEY', 'OPS_REPORTING_ENCRYPTION_KEY', 'OPS_REPORTING_SYNC_TOKEN']
}

/**
 * 校验环境变量
 * 如果缺少必须配置，输出错误并退出进程
 */
export function validateEnv(): void {
  const nodeEnv = process.env.NODE_ENV || 'development'
  const errors: string[] = []

  // 检查必须配置
  for (const key of envConfig.required) {
    if (!process.env[key]) {
      errors.push(`Missing required env: ${key}`)
    }
  }

  // 生产环境额外检查
  if (nodeEnv === 'production') {
    for (const key of envConfig.productionOnly) {
      if (!process.env[key]) {
        errors.push(`Missing production required env: ${key}`)
      }
    }
    if (!/^[0-9a-f]{64}$/i.test(process.env.OPS_REPORTING_ENCRYPTION_KEY || '')) {
      errors.push('OPS_REPORTING_ENCRYPTION_KEY must contain exactly 64 hexadecimal characters')
    }
    if ((process.env.OPS_REPORTING_SYNC_TOKEN || '').length < 32) {
      errors.push('OPS_REPORTING_SYNC_TOKEN must contain at least 32 characters')
    }
  }

  const allowsLocalUnauthenticatedJudge =
    process.env.ALLOW_UNAUTHENTICATED_JUDGE === 'true'
  if (nodeEnv !== 'test' && !process.env.JUDGE_TOKEN && !allowsLocalUnauthenticatedJudge) {
    errors.push(
      'Missing required env: JUDGE_TOKEN (or explicitly set ALLOW_UNAUTHENTICATED_JUDGE=true for loopback-only development)',
    )
  }

  if (errors.length > 0) {
    console.error('❌ Environment validation failed:')
    errors.forEach(err => console.error(`   - ${err}`))
    process.exit(1)
  }

  logger.info('server_start', { action: 'config', metadata: { env: nodeEnv, port: process.env.PORT || 3002 } })
}

/**
 * 判断是否为生产环境
 */
export function isProduction(): boolean {
  return process.env.NODE_ENV === 'production'
}

/**
 * 判断是否为开发环境
 */
export function isDevelopment(): boolean {
  return process.env.NODE_ENV !== 'production'
}
