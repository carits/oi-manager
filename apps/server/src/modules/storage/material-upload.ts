import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import multer from 'multer'
import type { RequestHandler } from 'express'
import { STORAGE_ROOT, getSizeLimit } from '../../config/storage'
import { decodeMulterFilename } from '../../lib/storage'

const directory = path.join(STORAGE_ROOT, 'temp/uploads')
const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, callback) => {
      fs.mkdirSync(directory, { recursive: true })
      callback(null, directory)
    },
    filename: (_req, _file, callback) => callback(null, crypto.randomUUID()),
  }),
  limits: { fileSize: getSizeLimit('attachment'), files: 1, fields: 2, fieldSize: 4096 },
}).single('file')

export const materialUpload: RequestHandler = (req, res, next) => upload(req, res, error => {
  if (!error) {
    if (req.file) {
      req.file.originalname = decodeMulterFilename(req.file.originalname)
    }
    return next()
  }
  cleanupMaterialUpload(req.file)
  return res.status(error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE' ? 413 : 422)
    .json({ success: false, message: '资料上传失败，请检查文件大小和上传字段' })
})

export function cleanupMaterialUpload(file?: Express.Multer.File) {
  if (!file?.path) return
  try { fs.rmSync(file.path, { force: true }) } catch { /* 临时清理由已有清理任务兜底。 */ }
}
