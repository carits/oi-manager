import test from 'node:test'
import assert from 'node:assert/strict'
import { dimensions, foundationTags, legacyMappings, generatePilotTags, selectPilot } from './seed-problem-tags-v1.mjs'

test('基础字典六维语义独立且定义完整', () => {
  assert.deepEqual(dimensions.map(item => item[1]), ['知识', '问题结构', '解题技术', '思维模式', '任务类型', '学习用途'])
  assert.equal(new Set(foundationTags.map(tag => tag.code)).size, foundationTags.length)
  for (const [dimension] of dimensions) assert.ok(foundationTags.some(tag => tag.dimension === dimension))
  for (const tag of foundationTags) {
    for (const key of ['definition', 'inclusionCriteria', 'exclusionCriteria']) assert.ok(tag[key].length >= 10, tag.code + ':' + key)
    assert.ok(tag.examples.length > 0)
    assert.equal(tag.code[0], tag.dimension)
  }
})
test('旧标签只按显式映射，不猜测未知内容', () => {
  assert.equal(legacyMappings.get('dp'), 'K.DP')
  assert.equal(legacyMappings.get('思维'), undefined)
  assert.equal(legacyMappings.get('hard'), undefined)
})
test('试点只调用自动生成 API，不再提交候选或伪造审核', async () => {
  const calls = []
  const rows = await generatePilotTags(async (path, body) => { calls.push([path, body]); return { generated: ['Q.COUNT'], unchanged: [], skipped: [], ruleVersion: 'statement-v2' } }, [{ id: 8, title: '计数', status: 'published', libraryScope: 'platform', platform: 'carits' }])
  assert.deepEqual(calls, [['/api/problems/8/tags/auto-generate', {}]])
  assert.deepEqual(rows[0].generated, ['Q.COUNT'])
})
test('试点稳定抽样，排除草稿与校园私有题', () => {
  const items = Array.from({ length: 70 }, (_, index) => ({ id: index + 1, status: 'published', libraryScope: 'platform', platform: index < 60 ? 'carits' : 'usaco', difficulty: index % 3 }))
  const selected = selectPilot([...items, { id: 99, status: 'draft', libraryScope: 'platform' }, { id: 100, status: 'published', libraryScope: 'school' }])
  assert.equal(selected.length, 50)
  assert.equal(new Set(selected.map(item => item.id)).size, 50)
  assert.ok(selected.some(item => item.platform === 'usaco'))
  assert.deepEqual(selectPilot([...items].reverse()), selected)
})
