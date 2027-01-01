import crypto from 'node:crypto'
import { judgeRegistry } from '../domain/judge-host.policy'
import { authenticateJudgeNode } from '../domain/judge-node-auth.policy'
import { Router, type Request, type Response, type NextFunction } from 'express'
import { replicaNodeCanSync, currentDatasetPlans } from '../application/judge-data-replica.service'

export const judgeDatasetRouter = Router()

// 节点控制面鉴权：使用 Judge 服务密钥，不接受用户 JWT，不在日志输出密钥。
async function authenticate(req: Request, res: Response, next: NextFunction) {
  const expected = process.env.JUDGE_TOKEN
  const presented = req.header('Authorization')?.replace(/^Bearer /, '')
  const judgeId = req.header('X-OI-Judge-ID')
  const registry = judgeRegistry(process.env)
  const authorized = registry
    ? authenticateJudgeNode(registry.credentials, { judgeId, token: presented })
    : expected && presented && crypto.timingSafeEqual(
      crypto.createHash('sha256').update(expected).digest(), crypto.createHash('sha256').update(presented).digest(),
    )
  if (!authorized) {
    res.status(401).json({ success: false, code: 'JUDGE_SERVICE_UNAUTHORIZED' })
    return
  }
  if (!judgeId || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(judgeId)) {
    res.status(403).json({ success: false, code: 'JUDGE_NODE_REQUIRED' })
    return
  }
  try {
    if (!await replicaNodeCanSync(judgeId)) {
      res.status(403).json({ success: false, code: 'JUDGE_NODE_UNAVAILABLE' })
      return
    }
    res.locals.judgeId = judgeId
    next()
  } catch { res.status(503).json({ success: false, code: 'JUDGE_CONTROL_UNAVAILABLE' }) }
}

judgeDatasetRouter.get('/datasets/current', authenticate, async (req, res) => {
  try {
    const requested = typeof req.query.slots === 'string' ? req.query.slots.split(',') : ['STABLE']
    if (!requested.length || requested.some(slot => slot !== 'STABLE' && slot !== 'EVOLVING')) {
      res.status(400).json({ success: false, code: 'DATASET_SLOT_INVALID' })
      return
    }
    res.json(await currentDatasetPlans(res.locals.judgeId, requested as Array<'STABLE' | 'EVOLVING'>))
  } catch { res.status(503).json({ success: false, code: 'DATASET_CONTROL_UNAVAILABLE' }) }
})
