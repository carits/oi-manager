import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const srcRoot = fileURLToPath(new URL('..', import.meta.url))

function walkTsxFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walkTsxFiles(full, acc)
    else if (entry.name.endsWith('.tsx') && !entry.name.includes('.test.')) acc.push(full)
  }
  return acc
}

describe('navigation and rendering performance guards', () => {
  it('provides route-level loading.tsx for all authenticated workspace layouts', () => {
    const required = [
      'app/org/[organizationId]/loading.tsx',
      'app/personal/loading.tsx',
      'app/platform-admin/loading.tsx',
      'app/admin/loading.tsx',
      'app/account/loading.tsx',
    ]
    for (const rel of required) {
      expect(fs.existsSync(path.join(srcRoot, rel)), `missing ${rel}`).toBe(true)
    }
  })

  it('splits organization catch-all hub routes via next/dynamic instead of static page imports', () => {
    const moduleRoute = fs.readFileSync(path.join(srcRoot, 'app/org/[organizationId]/[module]/page.tsx'), 'utf8')
    const segmentsRoute = fs.readFileSync(path.join(srcRoot, 'app/org/[organizationId]/[module]/[...segments]/page.tsx'), 'utf8')

    expect(moduleRoute).toContain("import dynamic from 'next/dynamic'")
    expect(moduleRoute).not.toMatch(/^import\s+\w+\s+from\s+'@\/components\/organization-pages\//m)
    expect(segmentsRoute).toContain("import dynamic from 'next/dynamic'")
    expect(segmentsRoute).not.toMatch(/^import\s+\{\s*(?:ProblemForm|ProblemDetail|ContestDetailPage|TrainingSessionWorkspace|AssignmentWorkspace)\s*\}/m)
  })

  it('disables automatic viewport prefetch on next/link usages to prevent HTTP/1.1 RSC storms', () => {
    const violations: string[] = []
    for (const file of walkTsxFiles(srcRoot)) {
      const source = fs.readFileSync(file, 'utf8')
      if (!source.includes('next/link')) continue
      const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
      let linkLocalName: string | null = null
      for (const stmt of sf.statements) {
        if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier) && stmt.moduleSpecifier.text === 'next/link') {
          linkLocalName = stmt.importClause?.name?.text ?? null
        }
      }
      if (!linkLocalName) continue
      const visit = (node: ts.Node) => {
        if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && ts.isIdentifier(node.tagName) && node.tagName.text === linkLocalName) {
          const hasPrefetch = node.attributes.properties.some(
            prop => ts.isJsxAttribute(prop) && ts.isIdentifier(prop.name) && prop.name.text === 'prefetch',
          )
          if (!hasPrefetch) {
            const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf))
            violations.push(`${path.relative(srcRoot, file).replace(/\\/g, '/')}:${line + 1}`)
          }
        }
        ts.forEachChild(node, visit)
      }
      visit(sf)
    }
    expect(violations).toEqual([])
  })

  it('keeps ProblemList free of serial directory-to-list waterfalls and keepPreviousData resets', () => {
    const source = fs.readFileSync(path.join(srcRoot, 'features/problem/ui/ProblemList.tsx'), 'utf8')
    expect(source).not.toContain('keepPreviousData: false')
    expect(source).not.toContain('loading={directory.isLoading')
  })
})
