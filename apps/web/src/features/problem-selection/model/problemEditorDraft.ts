type ProblemEditorDraft = {
  status: string
  problemId: string
  alias: string
  problem?: unknown
}

/** 连续录题自动创建的空白尾行只是输入入口，不是待保存的题目。 */
export function problemEditorHasBlockingRows(rows: readonly ProblemEditorDraft[]): boolean {
  let end = rows.length
  while (end > 0) {
    const row = rows[end - 1]
    if (row.status !== 'editing' || row.problem || row.problemId.trim() || row.alias.trim()) break
    end -= 1
  }
  return rows.slice(0, end).some(row => row.status !== 'ready')
}
