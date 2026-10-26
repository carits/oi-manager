import { TrainingEngineError } from './training-engine.errors'

/** 文件主键必须是规范十进制 Int，不能把 UUID、指数或溢出值传入 Prisma。 */
export function trainingFileId(value: string): number {
  if (!/^[1-9]\d*$/.test(value) || Number(value) > 2_147_483_647) {
    throw new TrainingEngineError(400, 'INVALID_TRAINING_FILE_ID', '附件地址无效，请联系题目维护者重新保存附件')
  }
  return Number(value)
}

/** 新课堂只能冻结规范文件引用；历史数据由独立、带审计的任务修正。 */
export function assertTrainingFileReferences(value: unknown): void {
  if (typeof value === 'string') {
    for (const match of value.matchAll(/\/api\/files\/([^/\s)"'?#]+)\/download/g)) {
      try { trainingFileId(match[1]) } catch {
        throw new TrainingEngineError(409, 'TRAINING_FILE_REFERENCE_INVALID', '题目附件地址需要维护者修复后才能加入训练')
      }
    }
  } else if (Array.isArray(value)) {
    value.forEach(assertTrainingFileReferences)
  } else if (value && typeof value === 'object') {
    Object.values(value).forEach(assertTrainingFileReferences)
  }
}
