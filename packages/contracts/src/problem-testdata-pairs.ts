export type TestdataPairIssue = { key: string; kind: 'missing_input' | 'missing_output' | 'ambiguous'; filenames: string[] }

export function testdataFileRole(filename: string): 'input' | 'output' | null {
  const name = filename.split('\\').join('/').toLowerCase()
  const extension = name.split('.').pop()
  if (!extension || !['in', 'out', 'ans', 'txt'].includes(extension)) return null
  if (name.startsWith('input/')) return 'input'
  if (name.startsWith('output/') || name.startsWith('answer/')) return 'output'
  return extension === 'in' ? 'input' : ['out', 'ans'].includes(extension) ? 'output' : null
}

/** 自动配对只接受唯一输入与唯一答案，歧义必须由用户明确处理。 */
export function inspectTestdataPairs(filenames: readonly string[]) {
  const groups = new Map<string, { inputs: string[]; outputs: string[] }>()
  const sorted = [...filenames].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  for (const filename of sorted) {
    const normalized = filename.split('\\').join('/')
    const lower = normalized.toLowerCase()
    const fileRole = testdataFileRole(filename)
    if (!fileRole) continue
    const role = fileRole === 'input' ? 'inputs' : 'outputs'
    const name = lower.startsWith('input/') ? normalized.slice(6) : lower.startsWith('output/') || lower.startsWith('answer/') ? normalized.slice(7) : normalized
    const key = name.slice(0, name.lastIndexOf('.')).toLowerCase()
    const group = groups.get(key) ?? { inputs: [], outputs: [] }
    group[role].push(filename)
    groups.set(key, group)
  }
  const pairs: Array<{ input: string; output: string }> = []
  const issues: TestdataPairIssue[] = []
  for (const [key, group] of groups) {
    if (group.inputs.length === 1 && group.outputs.length === 1) pairs.push({ input: group.inputs[0], output: group.outputs[0] })
    else issues.push({ key, kind: !group.inputs.length ? 'missing_input' : !group.outputs.length ? 'missing_output' : 'ambiguous', filenames: [...group.inputs, ...group.outputs] })
  }
  return { pairs, issues }
}
