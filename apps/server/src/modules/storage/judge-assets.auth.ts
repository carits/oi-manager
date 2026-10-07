import type { Request, Response, NextFunction } from 'express'
import { verifyJudgeAssetGrant } from './judge-assets.service'

/** 服务间内容授权，与普通用户会话严格分开。 */
export function authenticateJudgeAsset(req: Request, res: Response, next: NextFunction) {
  try { verifyJudgeAssetGrant(req.params.sha256, req.get('X-Judge-Asset-Grant')); next() }
  catch { res.status(401).json({ success: false, message: '评测文件读取需要有效授权' }) }
}
