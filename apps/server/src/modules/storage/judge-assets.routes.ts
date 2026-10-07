import { Router } from 'express'
import { openJudgeAsset } from './judge-assets.service'
import { authenticateJudgeAsset } from './judge-assets.auth'

export const judgeAssetRouter = Router()
// 该服务端接口使用任务内容授权，不接受用户会话，也不提供目录浏览或写入。
judgeAssetRouter.get('/:sha256', authenticateJudgeAsset, async (req, res) => {
  try {
    const asset = await openJudgeAsset(req.params.sha256, req.get('X-Judge-Asset-Grant'))
    res.setHeader('Content-Type', 'application/octet-stream')
    res.setHeader('Content-Length', asset.size)
    res.setHeader('Cache-Control', 'no-store')
    res.once('close', () => asset.stream.destroy())
    asset.stream.once('error', () => res.destroy())
    asset.stream.pipe(res)
  } catch {
    res.status(403).json({ success: false, message: '评测文件暂不可读取' })
  }
})
