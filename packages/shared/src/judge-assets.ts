/** 任务固定的评测文件清单；grant 只授权读取对应内容。 */
export interface JudgeAssetManifest {
  id: string
  files: Array<{ name: string; sha256: string; size: number; grant: string }>
}
