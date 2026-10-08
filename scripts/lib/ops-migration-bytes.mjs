import { createHash } from 'node:crypto'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')

/** 已应用 SQL 的历史 CRLF 字节仅在明确审核的单个版本上重现。 */
export function reviewedMigrationBytes(id, bytes, review) {
  if (id !== review.id) return bytes
  const actual = sha(bytes)
  if (actual === review.packagedSha256) return bytes
  if (actual !== review.sourceSha256 || review.lineEnding !== 'CRLF') throw new Error('已审迁移源字节与政策不符')
  const output = Buffer.from(bytes.toString('utf8').replace(/\r?\n/g, '\r\n'), 'utf8')
  if (sha(output) !== review.packagedSha256) throw new Error('已审迁移换行转换摘要不符')
  return output
}
