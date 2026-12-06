export type SubmissionIo = { inputFilename: string | null; outputFilename: string | null }
export type StandardProgramFileIo = { inputFile: string | null; outputFile: string | null }
const SAFE_FILENAME = /^[A-Za-z0-9_.-]{1,128}$/
const RESERVED_FILENAMES = new Set([
  '.', '..', 'main', 'main.c', 'main.cpp', 'main.py', 'stdin', 'stdout', 'stderr', 'checker', 'answer', 'user_out',
])

export class SubmissionIoError extends Error {
  constructor(
    public readonly code: 'INVALID_SUBMISSION_IO' | 'SUBMISSION_IO_UNSUPPORTED',
    message: string,
  ) {
    super(message)
    this.name = 'SubmissionIoError'
  }
}

function normalizeFilename(value: unknown, label: string): string | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value !== 'string') throw new SubmissionIoError('INVALID_SUBMISSION_IO', `${label}必须是文件名`)
  const filename = value.trim()
  if (!filename) return null
  if (!SAFE_FILENAME.test(filename) || filename.includes('..') || RESERVED_FILENAMES.has(filename.toLowerCase())) {
    throw new SubmissionIoError(
      'INVALID_SUBMISSION_IO',
      `${label}只能使用 1～128 位字母、数字、点、下划线或连字符，且不能是路径或沙箱保留名`,
    )
  }
  return filename
}

export function normalizeSubmissionIo(input: {
  inputFilename?: unknown
  outputFilename?: unknown
  problemType?: unknown
}) {
  const inputFilename = normalizeFilename(input.inputFilename, '输入文件名')
  const outputFilename = normalizeFilename(input.outputFilename, '输出文件名')
  if (inputFilename && outputFilename && inputFilename === outputFilename) {
    throw new SubmissionIoError('INVALID_SUBMISSION_IO', '输入文件名和输出文件名不能相同')
  }
  const problemType = typeof input.problemType === 'string' ? input.problemType : 'default'
  if ((inputFilename || outputFilename) && !['default', 'standard'].includes(problemType)) {
    throw new SubmissionIoError('SUBMISSION_IO_UNSUPPORTED', '当前题型不支持提交级文件输入输出')
  }
  return { inputFilename, outputFilename, ioAdapterVersion: 1 as const }
}

export function requireStandardSubmissionIo(input: { inputFilename?: unknown; outputFilename?: unknown }) {
  const io = normalizeSubmissionIo(input)
  if (io.inputFilename || io.outputFilename) {
    throw new SubmissionIoError('SUBMISSION_IO_UNSUPPORTED', '当前提交仅支持标准输入输出，文件输入输出仅限 OI 比赛')
  }
  return io
}

export function resolveNewContestSubmissionIo(format: string, configured: SubmissionIo, input: {
  inputFilename?: unknown; outputFilename?: unknown
}, problemType?: unknown) {
  if (format !== 'oi') return requireStandardSubmissionIo(input)
  const expected = normalizeSubmissionIo({ ...configured, problemType })
  const requested = normalizeSubmissionIo({ ...input, problemType })
  if ((input.inputFilename !== undefined && requested.inputFilename !== expected.inputFilename)
    || (input.outputFilename !== undefined && requested.outputFilename !== expected.outputFilename)) {
    throw new SubmissionIoError('INVALID_SUBMISSION_IO', '提交的输入输出方式与比赛题目设置不一致，请刷新题目后重试')
  }
  return expected
}

export function legacySubmissionIoSuggestion(config: any) {
  if (!config || (config.type && !['default', 'standard'].includes(config.type)) || typeof config.filename !== 'string') return null
  const prefix = config.filename.trim()
  if (!prefix) return null
  try {
    return normalizeSubmissionIo({ inputFilename: `${prefix}.in`, outputFilename: `${prefix}.out`, problemType: 'default' })
  } catch {
    return null
  }
}

export function resolveSubmissionIoSnapshot(
  snapshot: { inputFilename?: string | null; outputFilename?: string | null; ioAdapterVersion?: number | null },
  config: any,
) {
  if ((snapshot.ioAdapterVersion ?? 0) >= 1) {
    return {
      inputFile: snapshot.inputFilename || null,
      outputFile: snapshot.outputFilename || null,
      ioAdapterVersion: 1 as const,
    }
  }
  const legacy = legacySubmissionIoSuggestion(config)
  return {
    inputFile: legacy?.inputFilename || null,
    outputFile: legacy?.outputFilename || null,
    ioAdapterVersion: 0 as const,
  }
}

export function submissionIoDto(inputFilename?: string | null, outputFilename?: string | null) {
  return {
    input: inputFilename ? { type: 'file' as const, filename: inputFilename } : { type: 'stdin' as const },
    output: outputFilename ? { type: 'file' as const, filename: outputFilename } : { type: 'stdout' as const },
  }
}

/** 从评测程序版本配置读取标准程序的文件输入输出，缺失时保持 stdin/stdout。 */
export function standardProgramFileIo(protocolConfig: unknown): StandardProgramFileIo | undefined {
  if (!protocolConfig || typeof protocolConfig !== 'object' || Array.isArray(protocolConfig)) return undefined
  const io = (protocolConfig as Record<string, unknown>).io
  if (!io || typeof io !== 'object' || Array.isArray(io)) return undefined
  const inputFile = typeof (io as any).inputFile === 'string' && (io as any).inputFile ? (io as any).inputFile : null
  const outputFile = typeof (io as any).outputFile === 'string' && (io as any).outputFile ? (io as any).outputFile : null
  return { inputFile, outputFile }
}
