import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { assignNumericTestdataNames, validateZipEntryCompression, MAX_ZIP_COMPRESSION_RATIO, TESTDATA_DIR, testdataFileMatches } from '../src/modules/testdata/testdata-storage'
import { fileManifestHash } from '../src/modules/testdata/application/testdata-import.service'
import { inspectTestdataPairs } from '@oi-manager/contracts'

describe('评测数据批次编号', () => {
  it('同一批次的输入和答案共享编号，并从 1 开始递增', () => {
    expect(assignNumericTestdataNames([
      { filename: 'sample.in' },
      { filename: 'sample.out' },
      { filename: 'extra.in' },
    ], [])).toEqual([
      { filename: '1.in' },
      { filename: '1.out' },
      { filename: '2.in' },
    ])
  })

  it('不会因为旧文件或重复上传回到 0，也不会复用已有编号', () => {
    expect(assignNumericTestdataNames([
      { filename: 'new.in' },
      { filename: 'new.out' },
    ], ['1.in', '1.out', '4.in'])).toEqual([
      { filename: '5.in' },
      { filename: '5.out' },
    ])
  })

  it('按相对目录配对，不能把不同目录的同名文件拍平', () => {
    const result = inspectTestdataPairs([
      'subtask1/1.in', 'subtask1/1.out',
      'subtask2/1.in', 'subtask2/1.out',
    ])
    expect(result.issues).toEqual([])
    expect(result.pairs).toEqual([
      { input: 'subtask1/1.in', output: 'subtask1/1.out' },
      { input: 'subtask2/1.in', output: 'subtask2/1.out' },
    ])
  })

  it('对同一逻辑输入的多个答案报告歧义，不自动猜测', () => {
    const result = inspectTestdataPairs(['subtask/1.in', 'subtask/1.out', 'subtask/1.ans'])
    expect(result.pairs).toEqual([])
    expect(result.issues).toEqual([{ key: 'subtask/1', kind: 'ambiguous', filenames: ['subtask/1.in', 'subtask/1.ans', 'subtask/1.out'] }])
  })

  it('拒绝异常压缩比，避免单个 ZIP 条目绕过解压资源上限', () => {
    expect(() => validateZipEntryCompression(1, MAX_ZIP_COMPRESSION_RATIO + 1)).toThrow()
    expect(() => validateZipEntryCompression(0, 1)).toThrow()
    expect(() => validateZipEntryCompression(1, MAX_ZIP_COMPRESSION_RATIO)).not.toThrow()
    expect(() => validateZipEntryCompression(0, 0)).not.toThrow()
  })

  it('同一请求键只接受同一份清单，顺序变化幂等，内容变化可识别', () => {
    const first = [
      { filename: 'B.OUT', size: 4, sha256: 'ABC' },
      { filename: 'a.in', size: 2, sha256: 'def' },
    ]
    const reordered = [...first].reverse()
    const changed = [{ ...first[0], size: 5 }, first[1]]
    expect(fileManifestHash(first)).toBe(fileManifestHash(reordered))
    expect(fileManifestHash(first)).not.toBe(fileManifestHash(changed))
  })

  it('物理文件被修改后不能继续作为已登记对象', async () => {
    const problemId = `storage-unit-${process.pid}-${Date.now()}`
    const directory = path.join(TESTDATA_DIR, problemId)
    const filename = '1.in'
    const content = Buffer.from('expected\n')
    const sha256 = crypto.createHash('sha256').update(content).digest('hex')
    await fs.mkdir(directory, { recursive: true })
    try {
      await fs.writeFile(path.join(directory, filename), content)
      await expect(testdataFileMatches(problemId, { filename, size: content.length, sha256 })).resolves.toBe(true)
      await fs.writeFile(path.join(directory, filename), Buffer.from('changed\n'))
      await expect(testdataFileMatches(problemId, { filename, size: content.length, sha256 })).resolves.toBe(false)
    } finally {
      await fs.rm(directory, { recursive: true, force: true })
    }
  })
})
