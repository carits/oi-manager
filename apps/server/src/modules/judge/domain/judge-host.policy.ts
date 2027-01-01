import { isIP } from 'node:net'
import { parseJudgeNodeCredentials, authenticateJudgeNode } from './judge-node-auth.policy'

export interface JudgeHost {
  hostId: string
  hostLabel: string
  hostPublicIp: string | null
  hostPrivateIp: string | null
}

export const validNodeName = (id: unknown): id is string =>
  typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(id)

function address(value: unknown) {
  if (value == null) return null
  if (typeof value !== 'string' || !isIP(value)) throw new Error('JUDGE_HOST_ADDRESS_INVALID')
  return value
}

// 主机信息只来自受控登记表。连接对端可能是代理，不能作为主机地址。
export function parseJudgeHosts(input: string | undefined, credentials: ReadonlyMap<string, Buffer>) {
  const hosts = new Map<string, JudgeHost>()
  const bound = new Set<string>()
  let data: unknown
  try { data = JSON.parse(input || '{}') } catch { throw new Error('JUDGE_HOSTS_INVALID') }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('JUDGE_HOSTS_INVALID')
  for (const [id, host] of Object.entries(data)) {
    if (!credentials.has(id) || !host || !validNodeName(host.hostId) || bound.has(host.hostId)
      || typeof host.label !== 'string' || !host.label.trim() || host.label.length > 100)
      throw new Error('JUDGE_HOST_BINDING_INVALID')
    bound.add(host.hostId)
    hosts.set(id, { hostId: host.hostId, hostLabel: host.label.trim(),
      hostPublicIp: address(host.publicIp), hostPrivateIp: address(host.privateIp) })
  }
  if (hosts.size !== credentials.size) throw new Error('JUDGE_HOST_BINDING_REQUIRED')
  return hosts
}

export function judgeRegistry(env: NodeJS.ProcessEnv) {
  if (!env.JUDGE_NODE_TOKENS_JSON && !env.JUDGE_HOSTS_JSON && env.NODE_ENV !== 'production') return null
  const credentials = parseJudgeNodeCredentials(env.JUDGE_NODE_TOKENS_JSON)
  if (env.JUDGE_TOKEN && [...credentials.keys()].some(judgeId =>
    authenticateJudgeNode(credentials, { judgeId, token: env.JUDGE_TOKEN?.trim() }))) throw new Error('JUDGE_NODE_CREDENTIALS_SHARED')
  const hosts = parseJudgeHosts(env.JUDGE_HOSTS_JSON, credentials)
  return { credentials, hosts }
}

export function claimSnapshot(node: {
  hostId: string | null; hostLabel: string | null; hostPublicIp: string | null; hostPrivateIp: string | null
  connectionId: string | null; processBootId: string | null
}) {
  return {
    claimHostId: node.hostId, claimHostLabel: node.hostLabel,
    claimPublicIp: node.hostPublicIp, claimPrivateIp: node.hostPrivateIp,
    claimAddressSource: node.hostPublicIp || node.hostPrivateIp ? 'registry' : null,
    claimConnectionId: node.connectionId, claimProcessBootId: node.processBootId,
  }
}
