export type TrainingLocalDraft = {
  code: string
  language: string
  io: { inputFilename: string | null; outputFilename: string | null }
}
type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const storageKey = (identity: string) => `training-local-draft:v1:${identity}`
export function trainingDraftStorage(): DraftStorage | undefined {
  try { return typeof window === 'undefined' ? undefined : window.localStorage } catch { return }
}

export function readTrainingLocalDraft(storage: DraftStorage | undefined, identity: string): TrainingLocalDraft | undefined {
  if (!identity || !storage) return
  try {
    const raw = storage.getItem(storageKey(identity))
    if (!raw) return
    const value: unknown = JSON.parse(raw)
    if (!value || typeof value !== 'object' || !('code' in value) || typeof value.code !== 'string'
      || !('language' in value) || !['cpp17', 'python3'].includes(String(value.language))
      || !('io' in value) || !value.io || typeof value.io !== 'object') return
    const io = value.io
    if (!('inputFilename' in io) || (io.inputFilename !== null && typeof io.inputFilename !== 'string')
      || !('outputFilename' in io) || (io.outputFilename !== null && typeof io.outputFilename !== 'string')) return
    return { code: value.code, language: String(value.language), io: { inputFilename: io.inputFilename, outputFilename: io.outputFilename } }
  } catch {
    // 本地存储失败不影响编辑或服务器草稿保存。
    return
  }
}

export function writeTrainingLocalDraft(storage: DraftStorage | undefined, identity: string, draft: TrainingLocalDraft) {
  if (!identity || !storage) return
  try { storage.setItem(storageKey(identity), JSON.stringify(draft)) } catch { /* 保留当前页内存草稿。 */ }
}

export function clearSavedTrainingLocalDraft(storage: DraftStorage | undefined, identity: string, saved: TrainingLocalDraft) {
  if (!storage || !identity) return
  try {
    const current = readTrainingLocalDraft(storage, identity)
    if (current && current.code === saved.code && current.language === saved.language
      && current.io.inputFilename === saved.io.inputFilename && current.io.outputFilename === saved.io.outputFilename) {
      storage.removeItem(storageKey(identity))
    }
  } catch { /* 清理失败不能把已保存操作报告成失败。 */ }
}
