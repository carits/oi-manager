import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createClientUUID } from './uuid'

describe('createClientUUID', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('uses getRandomValues when randomUUID is unavailable on an HTTP page', () => {
    vi.stubGlobal('crypto', {
      getRandomValues(bytes: Uint8Array) {
        bytes.forEach((_, index) => { bytes[index] = index })
        return bytes
      },
    })

    expect(createClientUUID()).toBe('00010203-0405-4607-8809-0a0b0c0d0e0f')
  })

  it('still returns a UUID-shaped id when Web Crypto is unavailable', () => {
    vi.stubGlobal('crypto', undefined)
    expect(createClientUUID()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })

  it('keeps browser features free of secure-context-only UUID calls', () => {
    const files: string[] = []
    const visit = (directory: string) => {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name)
        if (entry.isDirectory()) visit(path)
        else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) files.push(path)
      }
    }
    visit(join(process.cwd(), 'src/features'))
    expect(files.filter(path => /(?:window\.|globalThis\.)?crypto\.randomUUID\s*\(/.test(readFileSync(path, 'utf8')))).toEqual([])
  })
})
