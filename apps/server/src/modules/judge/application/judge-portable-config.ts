import fs from 'node:fs/promises'
import path from 'node:path'
import { isPortableReplicatedProblemConfig, isSafeDatasetLogicalName, type ProblemConfig } from '@carits/oi-manager-judge-protocol'

export async function portableProblemConfig(config: unknown, datasetPath: string): Promise<ProblemConfig> {
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('JUDGE_CONFIG_INVALID')
  const result = structuredClone(config) as Record<string, unknown>
  for (const kind of ['checker', 'interactor', 'manager']) {
    const raw = result[kind]
    if (raw === undefined) continue
    const program: Record<string, unknown> = typeof raw === 'string' ? { file: raw } : raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...raw as Record<string, unknown> } : {}
    if (typeof program.file === 'string') {
      if (!isSafeDatasetLogicalName(program.file) || program.file.includes('/')) throw new Error('JUDGE_ASSET_NAME_INVALID')
      const asset = await fs.readFile(path.join(datasetPath, program.file))
      if (asset.length > 1024 * 1024) throw new Error('JUDGE_ASSET_TOO_LARGE')
      program.code = asset.toString('utf8')
    }
    delete program.file
    program.language = program.language || program.lang || 'cpp17'
    delete program.lang
    result[kind] = program
  }
  // extra_files 在现有配置中已经是逻辑名/内容映射，绝不把路径当源码读取。
  if (!isPortableReplicatedProblemConfig(result)) throw new Error('JUDGE_ASSET_SNAPSHOT_INVALID')
  return result as ProblemConfig
}
