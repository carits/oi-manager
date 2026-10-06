import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')

describe('普通题目阅读空间', () => {
  it('单题面直接阅读，多题面使用紧凑选择器，管理按需打开', () => {
    const source = read('./StatementVersionWorkspace.tsx')
    const css = read('./StatementVersionWorkspace.unified.module.css')
    expect(source).not.toContain('<aside')
    expect(css).not.toContain('300px minmax')
    expect(source).toContain('versions.length > 1')
    expect(source).toContain('aria-label="题面版本"')
    expect(source).toContain('<DetailDialog isOpen={managementOpen}')
    expect(source).toContain('<FormDialog isOpen={createOpen}')
    expect(source).toContain('selected?.isMine')
    expect(source).toContain('updateProblemStatementVersionContent')
    expect(source).toContain('updateProblemStatementVersionMetadata')
    expect(source).toContain('uploadProblemStatementVersionPdf')
    expect(source).toContain('deleteProblemStatementVersion')
    expect(source).toContain('initialSelectionRevision !== selectionRevision.current')
    expect(source).toContain('requestRevision !== loadRevision.current')
    expect(source).toContain("url.searchParams.delete('statementVersion')")
    expect(css).toContain('max-width: 1050px')
    expect(css).toContain('padding: 1.25rem 1.5rem')
  })

  it('只调整题目阅读范围，保留右栏宽度、提交弹窗和内容入口', () => {
    const source = read('./ProblemDetail.tsx')
    const css = read('./ProblemDetail.unified.module.css')
    expect(css).toContain('max-width: 1500px')
    expect(css).toContain('width: 180px')
    expect(css).toContain('@media (max-width: 600px)')
    expect(css).toContain('flex-direction: column')
    expect(css).toContain('position: static')
    expect(source).toContain("label: '管理题面'")
    expect(source).toContain('managementOpen={statementManagerOpen}')
    expect(source).toContain('AI 工具')
    expect(source).toContain('写思路')
    expect(source).toContain('isOpen={submitOpen}')
    expect(source).toContain('draftKey={`${user?.userId || \'account\'}:problem:${problem.id}`}')
  })
})
