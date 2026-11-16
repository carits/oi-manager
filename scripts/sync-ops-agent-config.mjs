import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DEFAULT_API_ORIGIN = 'http://127.0.0.1:3002'
const SERVICE_NAME_PATTERN = /^[a-zA-Z0-9_.@-]+\.service$/
const IDENTITY_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/
const NODE_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/

function safeMessage(error) {
  return String(error?.message || error || '未知同步错误')
    .replace(/bearer\s+[^\s]+/gi, 'Bearer [redacted]')
    .replace(/token[^\s=:]*[=:]\s*[^\s,}]+/gi, 'token=[redacted]')
    .replace(/[\r\n\t]+/g, ' ')
    .slice(0, 1000)
}

function validateIdentity(environment, nodeId) {
  if (!IDENTITY_PATTERN.test(environment) || !NODE_PATTERN.test(nodeId)) throw new Error('服务端返回的节点身份无效')
}

function validateEndpoint(endpoint) {
  if (typeof endpoint !== 'string' || endpoint.length === 0 || endpoint.length > 2048) throw new Error('服务端返回的上报地址无效')
  let parsed
  try { parsed = new URL(endpoint.trim()) } catch { throw new Error('服务端返回的上报地址无效') }
  const loopback = parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]' || parsed.hostname === '::1'
  if (parsed.username || parsed.password || parsed.search || parsed.hash || (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && loopback))) {
    throw new Error('服务端返回的上报地址不符合安全策略')
  }
  return parsed.href
}

function validateApiOrigin(origin) {
  let parsed
  try { parsed = new URL(origin) } catch { throw new Error('同步器 API 地址无效') }
  const loopback = parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]' || parsed.hostname === '::1'
  if (!loopback || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('同步器 API 地址必须是本机回环地址，且不能包含凭据、查询参数或 hash')
  }
  return parsed.href.replace(/\/$/, '')
}

function validateToken(token) {
  if (typeof token !== 'string' || token.length === 0 || token.length > 4096 || /[\u0000-\u001f\u007f]/.test(token)) throw new Error('服务端返回的 Agent Token 无效')
  return token
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function assertPrivateFile(file, label) {
  if (process.platform === 'win32') return
  const mode = fs.statSync(file).mode & 0o077
  if (mode !== 0) throw new Error(`${label} 必须禁止组和其他用户访问`)
}

function atomicWrite(file, content, mode) {
  const directory = path.dirname(file)
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 })
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`
  fs.writeFileSync(temp, content, { mode })
  fs.chmodSync(temp, mode)
  const fd = fs.openSync(temp, 'r')
  try {
    try { fs.fsyncSync(fd) } catch (error) {
      // Windows 某些文件系统对临时文件的 fsync 返回 EPERM；Linux 主机仍要求 fsync 成功。
      if (process.platform !== 'win32' || error?.code !== 'EPERM') throw error
    }
  } finally { fs.closeSync(fd) }
  fs.renameSync(temp, file)
}

function systemctl(action, service, env = process.env) {
  if (env.OPS_REPORTING_SKIP_SYSTEMCTL === 'true') return
  execFileSync('systemctl', [action, service], { stdio: 'pipe', timeout: 30_000 })
}

function isActive(service, env = process.env) {
  if (env.OPS_REPORTING_SKIP_SYSTEMCTL === 'true') return true
  try { systemctl('is-active', service, env); return true } catch { return false }
}

function tokenFileFromConfig(config, env = process.env) {
  const explicit = env.OPS_REPORTING_AGENT_TOKEN_FILE?.trim()
  if (explicit) return explicit
  const root = typeof config.secretRoot === 'string' ? config.secretRoot : ''
  const ref = typeof config.secretRef === 'string' ? config.secretRef : ''
  if (!root || !ref || path.isAbsolute(ref) || ref.includes('..') || ref.includes('/') || ref.includes('\\')) throw new Error('Agent secretRef 未配置或不安全')
  return path.join(root, ref)
}

function transactionPaths(configFile, tokenFile, env = process.env) {
  const directory = env.OPS_REPORTING_STATE_DIR || path.join(path.dirname(configFile), '.ops-reporting-sync')
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 })
  return {
    directory,
    marker: path.join(directory, 'transaction.json'),
    configNext: path.join(directory, 'agent.json.next'),
    tokenNext: path.join(directory, 'agent.token.next'),
    configBackup: path.join(directory, 'agent.json.previous'),
    tokenBackup: path.join(directory, 'agent.token.previous'),
    configFile,
    tokenFile,
  }
}

function recoverInterruptedTransaction(paths) {
  if (!fs.existsSync(paths.marker)) return
  if (fs.existsSync(paths.configBackup)) atomicWrite(paths.configFile, fs.readFileSync(paths.configBackup), 0o640)
  if (fs.existsSync(paths.tokenBackup)) atomicWrite(paths.tokenFile, fs.readFileSync(paths.tokenBackup), 0o600)
  for (const file of [paths.marker, paths.configNext, paths.tokenNext, paths.configBackup, paths.tokenBackup]) {
    try { fs.rmSync(file, { force: true }) } catch { /* 下一次运行继续清理 */ }
  }
}

function stageAndApply(configFile, tokenFile, desired, service, env = process.env) {
  const paths = transactionPaths(configFile, tokenFile, env)
  recoverInterruptedTransaction(paths)
  const oldConfig = fs.readFileSync(configFile)
  const oldToken = fs.readFileSync(tokenFile)
  const nextConfig = { ...readJson(configFile), endpoint: desired.endpoint }
  for (const secretField of ['token', 'reportingToken', 'opsReportingToken']) delete nextConfig[secretField]
  const marker = JSON.stringify({ revision: desired.revision, configFile, tokenFile })
  atomicWrite(paths.configBackup, oldConfig, 0o640)
  atomicWrite(paths.tokenBackup, oldToken, 0o600)
  atomicWrite(paths.configNext, `${JSON.stringify(nextConfig, null, 2)}\n`, 0o640)
  atomicWrite(paths.tokenNext, `${desired.token}\n`, 0o600)
  atomicWrite(paths.marker, `${marker}\n`, 0o600)
  try {
    systemctl('stop', service, env)
    fs.renameSync(paths.configNext, configFile)
    fs.renameSync(paths.tokenNext, tokenFile)
    systemctl('start', service, env)
    if (!isActive(service, env)) throw new Error('Agent 重启后未处于 active 状态')
    for (const file of [paths.marker, paths.configBackup, paths.tokenBackup]) fs.rmSync(file, { force: true })
  } catch (error) {
    try { systemctl('stop', service, env) } catch { /* 尽力停止异常 Agent */ }
    try { atomicWrite(configFile, oldConfig, 0o640) } catch { /* 保留 marker 供下次恢复 */ }
    try { atomicWrite(tokenFile, oldToken, 0o600) } catch { /* 保留 marker 供下次恢复 */ }
    try { systemctl('start', service, env) } catch { /* 启动失败交给下次同步 */ }
    throw error
  }
}

async function requestJson(origin, pathname, token, options = {}) {
  const response = await fetch(`${origin}${pathname}`, {
    ...options,
    headers: { 'content-type': 'application/json', 'x-oi-ops-sync-token': token, ...(options.headers || {}) },
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok || payload.success !== true) throw new Error(payload.message || `内部接口失败（${response.status}）`)
  return payload.data
}

export async function syncOpsAgentConfig(env = process.env) {
  const origin = validateApiOrigin(env.OPS_REPORTING_API_ORIGIN || DEFAULT_API_ORIGIN)
  const environment = requiredFrom(env, 'OPS_REPORTING_ENVIRONMENT')
  const nodeId = requiredFrom(env, 'OPS_REPORTING_NODE_ID')
  const configFile = requiredFrom(env, 'OPS_REPORTING_AGENT_CONFIG')
  const syncTokenFile = requiredFrom(env, 'OPS_REPORTING_SYNC_TOKEN_FILE')
  assertPrivateFile(syncTokenFile, '同步器 Token 文件')
  const syncToken = fs.readFileSync(syncTokenFile, 'utf8').trim()
  const config = readJson(configFile)
  const tokenFile = env.OPS_REPORTING_AGENT_TOKEN_FILE?.trim() || tokenFileFromConfig(config, env)
  assertPrivateFile(tokenFile, 'Agent Token 文件')
  const service = safeServiceNameFrom(env)
  validateIdentity(environment, nodeId)
  let desired
  try {
    try {
      desired = await requestJson(origin, `/api/internal/ops-reporting/desired?environment=${encodeURIComponent(environment)}&nodeId=${encodeURIComponent(nodeId)}`, syncToken)
    } catch (error) {
      if (!String(error?.message || '').includes('尚未注册')) throw error
      const currentToken = validateToken(fs.readFileSync(tokenFile, 'utf8').trim())
      await requestJson(origin, '/api/internal/ops-reporting/bootstrap', syncToken, {
        method: 'POST', body: JSON.stringify({ environment, nodeId, endpoint: validateEndpoint(config.endpoint), token: currentToken }),
      })
      desired = await requestJson(origin, `/api/internal/ops-reporting/desired?environment=${encodeURIComponent(environment)}&nodeId=${encodeURIComponent(nodeId)}`, syncToken)
    }
    validateIdentity(desired.environment, desired.nodeId)
    if (desired.environment !== environment || desired.nodeId !== nodeId) throw new Error('服务端返回的节点身份与本机不一致')
    const endpoint = validateEndpoint(desired.endpoint)
    const desiredToken = validateToken(desired.token)
    const currentToken = validateToken(fs.readFileSync(tokenFile, 'utf8').trim())
    const changed = config.endpoint !== endpoint || currentToken !== desiredToken
    if (changed) stageAndApply(configFile, tokenFile, { ...desired, endpoint, token: desiredToken }, service, env)
    await requestJson(origin, '/api/internal/ops-reporting/ack', syncToken, {
      method: 'POST', body: JSON.stringify({ environment, nodeId, revision: desired.revision, status: 'applied', error: null }),
    })
    return { environment, nodeId, revision: desired.revision, changed }
  } catch (error) {
    if (desired?.revision) {
      const status = isActive(service, env) ? 'apply_failed' : 'agent_offline'
      try {
        await requestJson(origin, '/api/internal/ops-reporting/ack', syncToken, {
          method: 'POST', body: JSON.stringify({ environment, nodeId, revision: desired.revision, status, error: safeMessage(error) }),
        })
      } catch { /* 原始同步错误优先，下一轮继续重试并回报 */ }
    }
    throw error
  }
}

function requiredFrom(env, name) {
  const value = env[name]?.trim()
  if (!value) throw new Error(`${name} 未配置`)
  return value
}

function safeServiceNameFrom(env) {
  const service = env.OPS_REPORTING_AGENT_SERVICE || 'oi-manager-agent.service'
  if (!SERVICE_NAME_PATTERN.test(service)) throw new Error('Agent systemd 单元名无效')
  return service
}

async function main() {
  try {
    const result = await syncOpsAgentConfig()
    console.log(JSON.stringify({ success: true, ...result }))
  } catch (error) {
    console.error(JSON.stringify({ success: false, message: safeMessage(error) }))
    process.exitCode = 1
  }
}

if (process.argv[1] && path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1])) void main()
