import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { matchesPage, routeFromPage } from './web-navigation-routes.mjs'

const root = path.resolve('apps/web/src/app')
const route = (...segments) => routeFromPage(path.join(root, ...segments, 'page.tsx'), root)

test('连续动态段均匹配，真实组织作业详情不会误报', () => {
  const pattern = route('org', '[organizationId]', '[module]', '[...segments]')
  assert.equal(pattern, '/org/:dynamic/:dynamic/:catchAll')
  assert.equal(matchesPage('/org/42/homeworks/12', [pattern]), true)
  assert.equal(matchesPage('/org/42/homeworks/12/result', [pattern]), true)
  assert.equal(matchesPage('/org//homeworks/12', [pattern]), false)
})
test('必需捕获段不能冒充缺少详情标识的父路径', () => {
  const pattern = route('org', '[organizationId]', '[module]', '[...segments]')
  assert.equal(matchesPage('/org/42/homeworks', [pattern]), false)
  assert.equal(matchesPage('/org/42/homeworks/', [pattern]), false)
})
test('可选捕获段允许零段或多段，单动态段只允许一段', () => {
  const optional = route('docs', '[[...slug]]')
  assert.equal(matchesPage('/docs', [optional]), true)
  assert.equal(matchesPage('/docs/api/problems', [optional]), true)
  assert.equal(matchesPage('/profile/user/319/detail', ['/profile/user/:dynamic']), false)
})
test('分组和平行槽不构成 URL，根页面保持准确匹配', () => {
  assert.equal(route('(app)', '@main', 'personal'), '/personal')
  assert.equal(route('(app)'), '/')
  assert.equal(matchesPage('/', ['/']), true)
  assert.equal(matchesPage('/missing', ['/']), false)
})
test('静态段按字面匹配，不放过真正缺失路径或多余段', () => {
  assert.equal(matchesPage('/teacher/school/contests', ['/personal/contests']), false)
  assert.equal(matchesPage('/personal/problem-lists/12', ['/personal/problems/:dynamic']), false)
  assert.equal(matchesPage('/v1x0', ['/v1.0']), false)
  assert.equal(matchesPage('/v1.0', ['/v1.0']), true)
  assert.equal(matchesPage('/org/42/homeworks/12/undefined', ['/personal']), false)
})
