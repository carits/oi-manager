import { verifyJudgeDatasetManifest, type JudgeDatasetManifest } from '@carits/oi-manager-judge-protocol'

interface Cluster {
  homes: Array<{ problemId: string; judgeId: string; homeEpoch: string }>
  replicas: Array<{ problemId: string; judgeId: string; manifestHash: string; homeReady: boolean
    reservationState: string | null; status: string; errorCode: string | null }>
}
async function main() {
  const args = process.argv.slice(2)
  const argument = (name: string) => { const index = args.indexOf(name); return index < 0 ? undefined : args[index + 1] }
  const base = new URL(argument('--base-url') || '')
  const judgeId = argument('--judge-id')
  const token = process.env.JUDGE_ADMIN_SESSION
  if (!args.includes('--confirm-current-source') || !token || !judgeId
    || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(judgeId)
    || base.username || base.password || base.search || base.hash || base.pathname !== '/'
    || base.protocol !== 'https:' && !(base.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(base.hostname)))
    throw new Error('必须提供管理员环境令牌、明确节点、可信服务地址和源核验确认')
  async function request<T>(route: string, body?: unknown): Promise<T> {
    const response = await fetch(new URL('/api/admin/data/' + route, base), {
      method: body === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(15_000),
      headers: { Cookie: 'oi_session=' + encodeURIComponent(token), Origin: base.origin, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const result = await response.json() as { success?: boolean; data?: T; message?: string }
    if (response.status === 409 && body !== undefined
      && result.message === '请先核验当前节点完整库存、会话和数据卷') throw new Error('WAIT_CURRENT_INVENTORY')
    if (!response.ok || result.success !== true || result.data === undefined)
      throw new Error('受控接口失败，HTTP ' + response.status)
    return result.data
  }
  const manifests = await request<JudgeDatasetManifest[]>('judge-datasets/current')
  if (!Array.isArray(manifests) || !manifests.length) throw new Error('没有可导入的当前数据清单')
  const byProblem = new Map<string, JudgeDatasetManifest[]>()
  for (const manifest of manifests) {
    if (!await verifyJudgeDatasetManifest(manifest)) throw new Error('数据清单摘要不正确')
    const rows = byProblem.get(manifest.problemId) || []
    rows.push(manifest); byProblem.set(manifest.problemId, rows)
  }
  let completed = 0
  for (const [problemId, rows] of [...byProblem].sort(([a], [b]) => a.localeCompare(b))) {
    const deadline = Date.now() + 10 * 60_000
    while (true) {
      const cluster = await request<Cluster>('judge-cluster')
      const home = cluster.homes.find(item => item.problemId === problemId)
      if (home && home.judgeId !== judgeId) throw new Error('题目已有其他 Home，禁止移动：' + problemId)
      const replicas = rows.map(row => cluster.replicas.find(item => item.problemId === problemId
        && item.judgeId === judgeId && item.manifestHash === row.manifestHash))
      if (replicas.every(row => row?.homeReady === true && row.reservationState === 'RELEASED')) break
      if (replicas.some(row => row && ['FAILED', 'CORRUPTED', 'CANCELLED', 'STALE'].includes(row.status)))
        throw new Error('同步失败，保留原占位等待审计重试：' + problemId)
      if (Date.now() >= deadline) throw new Error('本题同步超时，不会自动释放预留或开始下一题：' + problemId)
      try {
        const plan = await request<{ kind: string; reason?: string }>('judge-nodes/' + judgeId + '/bootstrap-current-home', {
          problemId, manifestHashes: rows.map(row => row.manifestHash), reason: '已核验源清单，按题串行导入',
          confirmation: { confirmed: true, judgeId, problemId, action: 'BOOTSTRAP_CURRENT_HOME' },
        })
        if (plan.kind !== 'planned') throw new Error('容量规划阻塞：' + problemId + ' ' + (plan.reason || '未知原因'))
      } catch (error) {
        if (!(error instanceof Error) || error.message !== 'WAIT_CURRENT_INVENTORY') throw error
      }
      await new Promise(resolve => setTimeout(resolve, 2000))
    }
    console.log(JSON.stringify({ problemId, judgeId, completed: ++completed, total: byProblem.size, ready: true }))
  }
}
main().catch(error => {
  console.error(error instanceof Error ? error.message : '受控逐题导入失败')
  process.exitCode = 1
})
