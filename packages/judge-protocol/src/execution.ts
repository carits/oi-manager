import { capacityInteger } from './capacity'

export const EXECUTION_PROFILE_CAPABILITY = 'execution_profile_v1'
const TYPES = ['default', 'interactive', 'communication', 'submit_answer'] as const
export interface JudgeExecutionProfile {
  schemaVersion: 1
  sandboxVersion: string
  problemTypes: string[]
  languages: string[]
  maxConcurrent: number
  maxParallelCommands: number
  maxProcesses: number
  maxCpuTimeMs: number
  maxWallTimeMs: number
  maxMemoryBytes: string
  maxTaskMemoryBytes: string
  maxOutputBytes: string
  memoryLimitBytes: string
  memoryAvailableBytes: string
  memoryReserveBytes: string
  scratchAvailableBytes: string
  scratchReserveBytes: string
}
export function parseJudgeExecutionProfile(value: unknown): JudgeExecutionProfile {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('EXECUTION_PROFILE_INVALID')
  const raw = value as Record<string, unknown>
  if (raw.schemaVersion !== 1 || typeof raw.sandboxVersion !== 'string' || !/^v?\d+\.\d+\.\d+(?:[-+].+)?$/.test(raw.sandboxVersion))
    throw new Error('EXECUTION_PROFILE_INVALID')
  const list = (name: string, allowed?: readonly string[]) => {
    const input = raw[name]
    if (!Array.isArray(input) || !input.length || input.length > 100
      || input.some(item => typeof item !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(item) || allowed && !allowed.includes(item))
      || new Set(input).size !== input.length) throw new Error('EXECUTION_PROFILE_INVALID')
    return input as string[]
  }
  const integer = (name: string, maximum: number) => {
    const input = raw[name]
    if (typeof input !== 'number' || !Number.isSafeInteger(input) || input <= 0 || input > maximum) throw new Error('EXECUTION_PROFILE_INVALID')
    return input
  }
  const bytes = (name: string) => {
    try { return capacityInteger(raw[name]).toString() } catch { throw new Error('EXECUTION_PROFILE_INVALID') }
  }
  const result: JudgeExecutionProfile = {
    schemaVersion: 1, sandboxVersion: raw.sandboxVersion, problemTypes: list('problemTypes', TYPES), languages: list('languages'),
    maxConcurrent: integer('maxConcurrent', 4096), maxParallelCommands: integer('maxParallelCommands', 32),
    maxProcesses: integer('maxProcesses', 512), maxCpuTimeMs: integer('maxCpuTimeMs', 86_400_000), maxWallTimeMs: integer('maxWallTimeMs', 86_400_000),
    maxMemoryBytes: bytes('maxMemoryBytes'), maxTaskMemoryBytes: bytes('maxTaskMemoryBytes'), maxOutputBytes: bytes('maxOutputBytes'),
    memoryLimitBytes: bytes('memoryLimitBytes'), memoryAvailableBytes: bytes('memoryAvailableBytes'), memoryReserveBytes: bytes('memoryReserveBytes'),
    scratchAvailableBytes: bytes('scratchAvailableBytes'), scratchReserveBytes: bytes('scratchReserveBytes'),
  }
  if (!BigInt(result.maxMemoryBytes) || !BigInt(result.maxTaskMemoryBytes) || !BigInt(result.maxOutputBytes)
    || !BigInt(result.memoryReserveBytes) || !BigInt(result.scratchReserveBytes)
    || BigInt(result.maxMemoryBytes) > BigInt(result.maxTaskMemoryBytes)
    || BigInt(result.memoryAvailableBytes) > BigInt(result.memoryLimitBytes)
    || BigInt(result.maxTaskMemoryBytes) * BigInt(result.maxConcurrent) + BigInt(result.memoryReserveBytes) > BigInt(result.memoryLimitBytes)
    || result.maxWallTimeMs < result.maxCpuTimeMs) throw new Error('EXECUTION_PROFILE_INVALID')
  return result
}

export interface JudgeExecutionRequirements {
  problemType: string
  cpuTimeMs: number
  wallTimeMs: number
  memoryBytes: bigint
  taskMemoryBytes: bigint
  outputBytes: bigint
  parallelCommands: number
  languages: string[]
}
const MIB = 1024n ** 2n
function quantity(value: unknown, kind: 'time' | 'memory' | 'output', fallback: number): number {
  if (value === undefined || value === null || value === '') return fallback
  if (typeof value === 'number') {
    const number = kind === 'memory' ? value * 1024 ** 2 : value
    if (!Number.isSafeInteger(number) || number <= 0) throw new Error('EXECUTION_REQUIREMENTS_INVALID')
    return number
  }
  if (typeof value !== 'string') throw new Error('EXECUTION_REQUIREMENTS_INVALID')
  const match = value.trim().match(/^(\d+(?:\.\d+)?)(us|ms|s|B|KB|MB|GB)?$/i)
  if (!match) throw new Error('EXECUTION_REQUIREMENTS_INVALID')
  const unit = (match[2] || (kind === 'time' ? 'ms' : kind === 'memory' ? 'KB' : 'B')).toLowerCase()
  const scale = kind === 'time' ? ({ us: 0.001, ms: 1, s: 1000 } as Record<string, number>)[unit]
    : ({ b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3 } as Record<string, number>)[unit]
  const number = Math.ceil(Number(match[1]) * scale)
  if (!Number.isSafeInteger(number) || number <= 0) throw new Error('EXECUTION_REQUIREMENTS_INVALID')
  return number
}
export function judgeExecutionRequirements(value: unknown, languages: readonly string[] = []): JudgeExecutionRequirements {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('EXECUTION_REQUIREMENTS_INVALID')
  const config = value as Record<string, any>
  // The Judge executes legacy standard problems through its default path.
  const problemType = config.type === 'standard' ? 'default' : config.type ?? 'default'
  if (!TYPES.includes(problemType)) throw new Error('EXECUTION_REQUIREMENTS_INVALID')
  let cpuTimeMs = 60_000, memoryBytes = 512n * MIB, outputBytes = 64n * MIB, userMemoryBytes = 0n, userCpuTimeMs = 0
  const time = quantity(config.time ?? config.timeLimit, 'time', 1000)
  const memory = quantity(config.memory ?? config.memoryLimit, 'memory', 256 * 1024 ** 2)
  const output = quantity(config.output_limit ?? config.outputLimit, 'output', 64 * 1024 ** 2)
  const cases: Record<string, any>[] = [config, ...(config.cases ?? []),
    ...(config.subtasks ?? []).flatMap((subtask: any) => [subtask, ...(subtask.cases ?? []), ...(subtask.groups ?? []).flatMap((group: any) => group.cases ?? [])])]
  for (const item of cases) {
    userCpuTimeMs = Math.max(userCpuTimeMs, quantity(item.time, 'time', time))
    cpuTimeMs = Math.max(cpuTimeMs, userCpuTimeMs)
    const caseMemory = BigInt(quantity(item.memory, 'memory', memory))
    if (caseMemory > userMemoryBytes) userMemoryBytes = caseMemory
    if (caseMemory > memoryBytes) memoryBytes = caseMemory
    outputBytes = outputBytes > BigInt(quantity(item.output_limit ?? item.outputLimit, 'output', output)) ? outputBytes : BigInt(quantity(item.output_limit ?? item.outputLimit, 'output', output))
  }
  const userCount = problemType === 'communication' ? config.num_processes ?? 2 : 1
  if (!Number.isSafeInteger(userCount) || userCount < 1 || userCount > 31) throw new Error('EXECUTION_REQUIREMENTS_INVALID')
  const parallelCommands = ['interactive', 'communication'].includes(problemType) ? userCount + 1 : 1
  const helperMemoryBytes = userMemoryBytes * 2n
  if (parallelCommands > 1) {
    if (helperMemoryBytes > memoryBytes) memoryBytes = helperMemoryBytes
    cpuTimeMs = Math.max(cpuTimeMs, userCpuTimeMs * 2)
  }
  const taskMemoryBytes = parallelCommands > 1 ? BigInt(userCount) * userMemoryBytes + helperMemoryBytes : memoryBytes
  const programLanguages = ['checker', 'interactor', 'manager'].flatMap(kind => config[kind] ? [config[kind].language ?? config[kind].lang ?? 'cpp17'] : [])
  return { problemType, cpuTimeMs, wallTimeMs: Math.max(cpuTimeMs * 3, cpuTimeMs + 2000), memoryBytes,
    taskMemoryBytes: taskMemoryBytes > memoryBytes ? taskMemoryBytes : memoryBytes, outputBytes, parallelCommands, languages: [...new Set([...languages, ...programLanguages])] }
}
export function executionProfileBlocker(profile: JudgeExecutionProfile, need: JudgeExecutionRequirements, occupied = 0): string | null {
  if (!profile.problemTypes.includes(need.problemType)) return 'PROBLEM_TYPE_UNSUPPORTED'
  if (need.languages.some(language => !profile.languages.includes(language))) return 'EXECUTION_LANGUAGE_UNSUPPORTED'
  if (need.cpuTimeMs > profile.maxCpuTimeMs || need.wallTimeMs > profile.maxWallTimeMs
    || need.memoryBytes > BigInt(profile.maxMemoryBytes) || need.taskMemoryBytes > BigInt(profile.maxTaskMemoryBytes)
    || need.outputBytes > BigInt(profile.maxOutputBytes) || need.parallelCommands > profile.maxParallelCommands) return 'EXECUTION_LIMIT_UNSUPPORTED'
  if (occupied >= profile.maxConcurrent || BigInt(profile.memoryAvailableBytes) < need.taskMemoryBytes + BigInt(profile.memoryReserveBytes)
    || BigInt(profile.scratchAvailableBytes) <= BigInt(profile.scratchReserveBytes)) return 'EXECUTION_CAPACITY_BUSY'
  return null
}
