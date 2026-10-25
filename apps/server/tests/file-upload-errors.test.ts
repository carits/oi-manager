import express from 'express'
import request from 'supertest'
import { describe, expect, it, vi } from 'vitest'
import { asyncHandler, classifyClientError } from '../src/lib/asyncHandler'
import { validateMimeForExtension, validateUploadedFileContent } from '../src/lib/file-security'

vi.mock('../src/lib/logger', () => ({ default: { warn: vi.fn(), error: vi.fn() } }))

describe('文件上传校验错误', () => {
  it.each([
    ['File type not allowed: application/octet-stream', '不支持的文件类型，请检查文件格式'],
    ['File extension not allowed: .exe', '不支持的文件类型，请检查文件格式'],
    ['File MIME does not match extension: .md', '文件类型与扩展名不匹配'],
    ['File content does not match extension: .pdf', '文件内容与扩展名不匹配'],
    ['File size exceeds limit: 100 > 50', '文件大小超出限制'],
  ])('将 %s 返回为 400，而不是 500', async (detail, message) => {
    const app = express()
    app.post('/attachments', asyncHandler(async () => { throw new Error(detail) }))
    const response = await request(app).post('/attachments')
    expect(response.status).toBe(400)
    expect(response.body).toEqual({ success: false, message })
    expect(response.body.message).not.toContain(detail)
  })

  it('实际 MIME 校验失败通过相同边界返回 400', async () => {
    const app = express()
    app.post('/attachments', asyncHandler(async () => {
      validateMimeForExtension('samples.md', 'application/octet-stream')
    }))
    const response = await request(app).post('/attachments')
    expect(response.status).toBe(400)
    expect(response.body.message).toBe('文件类型与扩展名不匹配')
  })

  it('伪装为 PDF 的文本仍被拒绝', async () => {
    const app = express()
    app.post('/attachments', asyncHandler(async () => {
      validateUploadedFileContent(Buffer.from('not a pdf'), 'samples.pdf')
    }))
    const response = await request(app).post('/attachments')
    expect(response.status).toBe(400)
    expect(response.body.message).toBe('文件内容与扩展名不匹配')
  })

  it('合法 Markdown 仍通过原校验', () => {
    expect(() => {
      validateMimeForExtension('samples.md', 'text/plain')
      validateUploadedFileContent(Buffer.from('# 样例说明\n'), 'samples.md')
    }).not.toThrow()
  })

  it.each(['database unavailable', 'EACCES: permission denied', 'File upload failed'])('真实服务故障保持 500：%s', async message => {
    expect(classifyClientError(new Error(message))).toBeNull()
    const app = express()
    app.post('/attachments', asyncHandler(async () => { throw new Error(message) }))
    const response = await request(app).post('/attachments')
    expect(response.status).toBe(500)
    expect(response.body).toEqual({ success: false, message: '服务器错误' })
  })
})
