import { test } from 'node:test'
import assert from 'node:assert/strict'
import { countAnyTypes } from './type-any-tokens.mjs'

test('统计显式类型、断言、泛型中的 any', () => {
  assert.equal(countAnyTypes('let a: any; const b = input as any; type T = Record<string, any>'), 3)
})

test('不将 HTML 属性值、注释和业务字符串视为类型', () => {
  assert.equal(countAnyTypes('const input = <input step="any" />; const text = "any"; /* any */'), 0)
})

test('合法 HTML 属性不会掩盖同文件的 any 类型', () => {
  assert.equal(countAnyTypes('const input = <input step="any" />; let value: any'), 1)
})
