/**
 * 评测记录共享常量
 * 评测结果、编程语言等下拉选项，全局唯一。
 */

export interface SelectOption {
  value: string
  label: string
}

/** 评测结果选项 */
export const JUDGE_RESULT_OPTIONS: readonly SelectOption[] = [
  { value: '', label: '全部结果' },
  { value: 'accepted', label: 'Accepted' },
  { value: 'pe', label: 'Presentation Error' },
  { value: 'wa', label: 'Wrong Answer' },
  { value: 'tle', label: 'Time Limit Exceeded' },
  { value: 'mle', label: 'Memory Limit Exceeded' },
  { value: 'ole', label: 'Output Limit Exceeded' },
  { value: 're', label: 'Runtime Error' },
  { value: 'ce', label: 'Compile Error' },
  { value: 'pending', label: 'Pending' },
  { value: 'remote_unavailable', label: 'Remote OJ Unavailable' },
  { value: 'judge_failed', label: 'Judge Failed' },
  { value: 'unknown_error', label: 'Unknown Error' },
  { value: 'submit_failed', label: 'Submit Failed' },
  { value: 'queuing', label: 'Queuing' },
  { value: 'judging', label: 'Judging' },
] as const

/** 编程语言选项 */
export const LANGUAGE_OPTIONS: readonly SelectOption[] = [
  { value: '', label: '全部语言' },
  { value: 'c', label: 'C' },
  { value: 'cpp', label: 'C++' },
  { value: 'cpp98', label: 'C++98' },
  { value: 'cpp11', label: 'C++11' },
  { value: 'cpp14', label: 'C++14' },
  { value: 'cpp17', label: 'C++17' },
  { value: 'cpp20', label: 'C++20' },
  { value: 'cpp23', label: 'C++23' },
  { value: 'csharp', label: 'C#' },
  { value: 'csharp_mono', label: 'C# Mono' },
  { value: 'd', label: 'D' },
  { value: 'go', label: 'Go' },
  { value: 'haskell', label: 'Haskell' },
  { value: 'java', label: 'Java' },
  { value: 'java8', label: 'Java 8' },
  { value: 'java21', label: 'Java 21' },
  { value: 'javascript', label: 'JavaScript' },
  { value: 'kotlin', label: 'Kotlin' },
  { value: 'lua', label: 'Lua' },
  { value: 'nodejs', label: 'Node.js' },
  { value: 'objectivec', label: 'Objective-C' },
  { value: 'ocaml', label: 'OCaml' },
  { value: 'pascal', label: 'Pascal' },
  { value: 'perl', label: 'Perl' },
  { value: 'php', label: 'PHP' },
  { value: 'python', label: 'Python' },
  { value: 'python2', label: 'Python 2' },
  { value: 'python3', label: 'Python 3' },
  { value: 'ruby', label: 'Ruby' },
  { value: 'rust', label: 'Rust' },
  { value: 'scala', label: 'Scala' },
  { value: 'swift', label: 'Swift' },
  { value: 'julia', label: 'Julia' },
  { value: 'other', label: 'Other' },
] as const

/** 评测结果 value → label 映射 */
export const JUDGE_RESULT_LABEL_MAP: Record<string, string> = Object.fromEntries(
  JUDGE_RESULT_OPTIONS.map(o => [o.value, o.label]),
)

/** 语言 value → label 映射 */
export const LANGUAGE_LABEL_MAP: Record<string, string> = Object.fromEntries(
  LANGUAGE_OPTIONS.map(o => [o.value, o.label]),
)

// HDU 平台语言 ID 映射
export const HDU_LANGUAGE_MAP: Record<string, string> = {
  '0': 'G++',
  '1': 'GCC',
  '2': 'C++',
  '3': 'C',
  '4': 'Pascal',
  '5': 'Java',
  '6': 'C#',
}

// 洛谷语言映射
export const LUOGU_LANGUAGE_MAP: Record<string, string> = {
  // 带 O2 版本（新格式）
  'cpp11_o2': 'C++11 (O2)',
  'cpp14_o2': 'C++14 (O2)',
  'cpp17_o2': 'C++17 (O2)',
  'cpp20_o2': 'C++20 (O2)',
  // 旧格式（假设为 O2 版本，洛谷默认推荐）
  'cpp11': 'C++11 (O2)',
  'cpp14': 'C++14 (O2)',
  'cpp17': 'C++17 (O2)',
  'cpp20': 'C++20 (O2)',
  // 无 O2 版本（无后缀）
  'cpp11_noo2': 'C++11',
  'cpp14_noo2': 'C++14',
  'cpp17_noo2': 'C++17',
  'cpp20_noo2': 'C++20',
  // 基础语言
  'c': 'C',
  'cpp': 'C++',
  'c89': 'C89',
  'c99': 'C99',
  'c11': 'C11',
  // Python 系列
  'python2': 'Python 2',
  'python3': 'Python 3',
  'pypy2': 'PyPy 2',
  'pypy3': 'PyPy 3',
  // 其他语言
  'go': 'Go',
  'rust': 'Rust',
  'java': 'Java',
  'pascal': 'Pascal',
  'ruby': 'Ruby',
  'haskell': 'Haskell',
  'kotlin': 'Kotlin',
  'javascript': 'JavaScript',
  'typescript': 'TypeScript',
}

const JUDGE_RESULT_ALIASES: Record<string, string> = {
  accepted: 'accepted',
  ac: 'accepted',
  ok: 'accepted',
  wrong_answer: 'wa',
  wa: 'wa',
  presentation_error: 'pe',
  pe: 'pe',
  time_limit_exceed: 'tle',
  time_limit_exceeded: 'tle',
  tle: 'tle',
  memory_limit_exceed: 'mle',
  memory_limit_exceeded: 'mle',
  mle: 'mle',
  output_limit_exceed: 'ole',
  output_limit_exceeded: 'ole',
  ole: 'ole',
  runtime_error: 're',
  re: 're',
  compilation_error: 'ce',
  compile_error: 'ce',
  ce: 'ce',
  pending: 'pending',
  queuing: 'queuing',
  queued: 'queuing',
  judging: 'judging',
  running: 'judging',
  waiting: 'pending',
  pending_review: 'pending',
  remote_unavailable: 'remote_unavailable',
  remote_oj_unavailable: 'remote_unavailable',
  judge_failed: 'judge_failed',
  unknown_error: 'unknown_error',
  submit_failed: 'submit_failed',
  system_error: 'system_error',
  unaccepted: 'unaccepted',
  partial: 'partial',
  partial_accepted: 'partial',
}

export type JudgeResultTone = 'success' | 'error' | 'warning' | 'neutral' | 'pending'

export function canonicalizeJudgeResult(result: string | null | undefined): string | null {
  if (!result || !result.trim()) return null
  const normalized = result.trim().toLowerCase().replace(/[\s-]+/g, '_')
  return JUDGE_RESULT_ALIASES[normalized] || null
}

const JUDGE_RESULT_EXTRA_LABELS: Record<string, string> = {
  system_error: '系统错误',
  unaccepted: '未通过',
  partial: '部分通过',
}

export function judgeResultLabel(result: string | null | undefined): string {
  const canonical = canonicalizeJudgeResult(result)
  if (!canonical) return result && result.trim() ? '未知结果' : '-'
  const primaryLabel = JUDGE_RESULT_LABEL_MAP[canonical]
  if (primaryLabel) return primaryLabel
  const extraLabel = JUDGE_RESULT_EXTRA_LABELS[canonical]
  if (extraLabel) return extraLabel
  return '未知结果'
}

export function judgeResultVariant(result: string | null | undefined): JudgeResultTone {
  const canonical = canonicalizeJudgeResult(result)
  if (!canonical) return 'neutral'
  if (canonical === 'accepted') return 'success'
  if (['tle', 'mle', 'ole', 'partial'].includes(canonical)) return 'warning'
  if (['pending', 'queuing', 'judging'].includes(canonical)) return 'pending'
  if (['wa', 'pe', 're', 'ce', 'remote_unavailable', 'judge_failed', 'unknown_error', 'submit_failed', 'system_error', 'unaccepted'].includes(canonical)) return 'error'
  return 'neutral'
}

// 获取语言显示名称（支持 HDU、洛谷等平台语言 ID）
export function getLanguageLabel(lang: string | null | undefined): string {
  if (!lang) return '其他语言'
  return LANGUAGE_LABEL_MAP[lang]
    || LUOGU_LANGUAGE_MAP[lang]
    || HDU_LANGUAGE_MAP[lang]
    || '其他语言'
}


export function judgeFailureSummary(result: string | null | undefined): string {
  const normalized = result?.trim().toLowerCase()
  if (normalized === 'ce' || normalized === 'compile error' || normalized === 'compilation error') {
    return '编译未通过，请检查代码和所选语言。'
  }
  if (normalized === 're' || normalized === 'runtime error') return '程序运行时发生错误，请检查代码。'
  if (normalized === 'tle' || normalized === 'time limit exceed' || normalized === 'time limit exceeded') return '程序运行超出时间限制。'
  if (normalized === 'mle' || normalized === 'memory limit exceed' || normalized === 'memory limit exceeded') return '程序使用的内存超出限制。'
  if (normalized === 'judge_failed' || normalized === 'remote_unavailable' || normalized === 'submit_failed') return '评测暂时未完成，请稍后重试。'
  return '本次评测未通过，请根据评测结果检查代码。'
}
