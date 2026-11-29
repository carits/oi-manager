import fs from 'node:fs/promises'
import path from 'node:path'
import { constants } from 'node:fs'
import { isPortableReplicatedProblemConfig, isSafeDatasetLogicalName, type ProblemConfig } from '@carits/oi-manager-judge-protocol'

const SUBMISSION_ASSET_MAX_BYTES = 1024 * 1024

export async function snapshotSubmissionAssets(
  names: readonly unknown[], datasetPath: string, excludedNames: Iterable<string>,
): Promise<Record<string, string>> {
  const reserved = new Set([...excludedNames].map(name => name.toLowerCase()))
  const base = await fs.realpath(datasetPath)
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  const files: Array<[string, string]> = []
  let remaining = SUBMISSION_ASSET_MAX_BYTES
  for (const name of names) {
    if (typeof name !== 'string' || !/^[a-z0-9]/i.test(name) || name.includes('/')
      || !isSafeDatasetLogicalName(name) || reserved.has(name.toLowerCase())) {
      throw new Error('JUDGE_SUBMISSION_ASSET_NAME_INVALID')
    }
    reserved.add(name.toLowerCase())
    const file = path.join(base, name)
    if (!(await fs.lstat(file)).isFile()) throw new Error('JUDGE_SUBMISSION_ASSET_NOT_REGULAR')
    const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
    try {
      const metadata = await handle.stat()
      if (!metadata.isFile()) throw new Error('JUDGE_SUBMISSION_ASSET_NOT_REGULAR')
      if (metadata.size > remaining) throw new Error('JUDGE_SUBMISSION_ASSET_TOO_LARGE')
      const content = Buffer.alloc(metadata.size + 1)
      let offset = 0
      while (offset < content.length) {
        const { bytesRead } = await handle.read(content, offset, content.length - offset, offset)
        if (!bytesRead) break
        offset += bytesRead
      }
      if (offset !== metadata.size) throw new Error('JUDGE_SUBMISSION_ASSET_CHANGED')
      files.push([name, decoder.decode(content.subarray(0, offset))])
      remaining -= offset
    } finally {
      await handle.close()
    }
  }
  return Object.fromEntries(files)
}

export async function portableProblemConfig(config: unknown, datasetPath: string): Promise<ProblemConfig> {
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('JUDGE_CONFIG_INVALID')
  const result = structuredClone(config) as Record<string, unknown>
  if (Array.isArray(result.user_extra_files)) {
    const configured = result as ProblemConfig
    const cases = [
      ...(configured.cases ?? []),
      ...(configured.subtasks ?? []).flatMap(subtask => [
        ...(subtask.cases ?? []), ...(subtask.groups ?? []).flatMap(group => group.cases ?? []),
      ]),
    ]
    const reserved = cases.flatMap(testCase => [testCase.input, testCase.output])
    for (const kind of ['checker', 'interactor', 'manager'] as const) {
      const program = result[kind]
      const file = typeof program === 'string' ? program : configured[kind]?.file
      if (file) reserved.push(file)
    }
    result.user_extra_files = result.user_extra_files.length
      ? await snapshotSubmissionAssets(result.user_extra_files, datasetPath, reserved)
      : {}
  }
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
  // 远程任务只携带逻辑名与文件内容。
  if (!isPortableReplicatedProblemConfig(result)) throw new Error('JUDGE_ASSET_SNAPSHOT_INVALID')
  return result as ProblemConfig
}
