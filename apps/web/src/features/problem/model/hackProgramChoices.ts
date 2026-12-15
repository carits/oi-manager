type ProgramPage = {
  id: number
  kind: string
  name: string
  currentVersionId: string | null
  versions: { id: number; lifecycleStatus: string; source: string }[]
  versionPageSize: number
  versionTotal: number
}

export type ProgramChoice = { id: string; kind: string; label: string; source: string }

export async function activeProgramChoices(
  list: (page: number, programId?: number) => Promise<ProgramPage[]>,
): Promise<ProgramChoice[]> {
  const catalog = await list(1)
  const choices: ProgramChoice[] = []
  for (const program of catalog) {
    if (!program.currentVersionId || !['standard', 'validator', 'classifier'].includes(program.kind)) continue
    const matches = (v: ProgramPage['versions'][number]) => String(v.id) === program.currentVersionId
    let current = program.versions.find(matches)
    // 启用中的程序可能早于第一页的草稿。
    const pages = Math.ceil(program.versionTotal / Math.max(1, program.versionPageSize))
    for (let page = 2; !current && page <= pages; page++) {
      const batch = (await list(page, program.id)).find(item => item.id === program.id)
      if (!batch || batch.currentVersionId !== program.currentVersionId) break
      current = batch.versions.find(matches)
    }
    if (current?.lifecycleStatus === 'active') {
      choices.push({ id: program.currentVersionId, kind: program.kind, label: program.name, source: current.source })
    }
  }
  return choices
}

export function onlyUnboundChoice(choices: ProgramChoice[], kind: string, id: string | null | undefined, source: string) {
  if (id || source) return
  const matching = choices.filter(choice => choice.kind === kind)
  return matching.length === 1 ? matching[0].id : undefined
}
