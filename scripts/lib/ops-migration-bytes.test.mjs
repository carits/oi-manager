import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { reviewedMigrationBytes } from './ops-migration-bytes.mjs'

const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const lf = Buffer.from('SELECT 1;\nSELECT 2;\n')
const crlf = Buffer.from('SELECT 1;\r\nSELECT 2;\r\n')
const review = { id: '20261009123000_judge_execution_profile', sourceSha256: hash(lf), packagedSha256: hash(crlf), lineEnding: 'CRLF' }

test('只转换明确审核的迁移并保留目标字节', () => {
  assert.deepEqual(reviewedMigrationBytes(review.id, lf, review), crlf)
  assert.deepEqual(reviewedMigrationBytes(review.id, crlf, review), crlf)
  assert.deepEqual(reviewedMigrationBytes('other', lf, review), lf)
})
test('非审核源字节不能以换行规范化掩盖改动', () => {
  assert.throws(() => reviewedMigrationBytes(review.id, Buffer.from('SELECT 3;\n'), review), /源字节/)
  assert.throws(() => reviewedMigrationBytes(review.id, lf, { ...review, packagedSha256: '0'.repeat(64) }), /转换摘要/)
})
