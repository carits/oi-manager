import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const webSrc = path.resolve(import.meta.dirname, '..')

function walk(directory: string): string[] {
  const result: string[] = []
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name)
    if (entry.isDirectory()) result.push(...walk(full))
    else result.push(full)
  }
  return result
}

describe('前端全局样式、CSS 模块与大依赖按需引入契约', () => {
  const allFiles = walk(webSrc)
  const cssFiles = allFiles.filter(file => file.endsWith('.css'))
  const sourceFiles = allFiles.filter(
    file => /\.(tsx|ts)$/.test(file) && !file.endsWith('.test.tsx') && !file.endsWith('.test.ts'),
  )

  it('globals.css 保护原生 [hidden] 隐藏语义且不破坏全站 position: sticky', () => {
    const globals = fs.readFileSync(path.join(webSrc, 'styles/globals.css'), 'utf8')
    expect(globals).toMatch(/\[hidden\]\s*\{[^}]*display:\s*none\s*!important/)
    expect(globals).toMatch(/html,\s*body\s*\{[^}]*overflow-x:\s*clip/)
    expect(globals).not.toMatch(/html,\s*body\s*\{[^}]*overflow-x:\s*hidden/)
  })

  it('禁止全量导入 highlight.js（必须使用 highlight.js/lib/core 按需注册语言）', () => {
    const offenders: string[] = []
    for (const file of sourceFiles) {
      const content = fs.readFileSync(file, 'utf8')
      if (/from\s+['"]highlight\.js['"]/.test(content)) {
        offenders.push(path.relative(webSrc, file).replaceAll('\\', '/'))
      }
    }
    expect(offenders).toEqual([])
  })

  it('全站 CSS Modules 引用类名均已在对应 .module.css 中定义', () => {
    const missing: string[] = []
    const importCssRe = /import\s+(\w+)\s+from\s+['"]([^'"]+\.module\.css)['"]/g

    for (const file of sourceFiles.filter(item => item.endsWith('.tsx'))) {
      const content = fs.readFileSync(file, 'utf8')
      const dir = path.dirname(file)
      for (const match of content.matchAll(importCssRe)) {
        const varName = match[1]
        const relCss = match[2]
        const cssPath = relCss.startsWith('@/')
          ? path.join(webSrc, relCss.slice(2))
          : path.resolve(dir, relCss)
        if (!fs.existsSync(cssPath)) {
          missing.push(`${path.relative(webSrc, file).replaceAll('\\', '/')} -> missing ${relCss}`)
          continue
        }
        const cssText = fs.readFileSync(cssPath, 'utf8')
        const defined = new Set<string>()
        for (const clsMatch of cssText.matchAll(/\.([a-zA-Z_][a-zA-Z0-9_-]*)/g)) {
          defined.add(clsMatch[1])
        }
        const refRe = new RegExp(`\\b${varName}\\.([a-zA-Z_][a-zA-Z0-9_-]*)`, 'g')
        const seen = new Set<string>()
        for (const refMatch of content.matchAll(refRe)) {
          const cls = refMatch[1]
          if (!defined.has(cls) && !seen.has(cls)) {
            seen.add(cls)
            missing.push(`${path.relative(webSrc, file).replaceAll('\\', '/')} -> ${varName}.${cls}`)
          }
        }
      }
    }

    expect(missing).toEqual([])
  })

  it('全站 CSS 不存在无 fallback 的未定义 CSS 变量引用', () => {
    const definedVars = new Set<string>()
    for (const file of cssFiles) {
      const text = fs.readFileSync(file, 'utf8')
      for (const match of text.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)) definedVars.add(match[1])
    }
    for (const file of sourceFiles) {
      const text = fs.readFileSync(file, 'utf8')
      for (const match of text.matchAll(/['"](--[a-zA-Z0-9_-]+)['"]\s*:/g)) definedVars.add(match[1])
      for (const match of text.matchAll(/cssVariable\(\s*['"](--[a-zA-Z0-9_-]+)['"]/g)) definedVars.add(match[1])
      for (const match of text.matchAll(/setProperty\(\s*['"](--[a-zA-Z0-9_-]+)['"]/g)) definedVars.add(match[1])
    }

    const undefinedVars: string[] = []
    for (const file of cssFiles) {
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/)
      lines.forEach((line, index) => {
        for (const match of line.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)\s*(,)?/g)) {
          const varName = match[1]
          const hasFallback = Boolean(match[2])
          if (!definedVars.has(varName) && !hasFallback) {
            undefinedVars.push(`${path.relative(webSrc, file).replaceAll('\\', '/')}:${index + 1} -> ${varName}`)
          }
        }
      })
    }

    expect(undefinedVars).toEqual([])
  })
})
