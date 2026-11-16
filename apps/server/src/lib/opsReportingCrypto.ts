import crypto from 'node:crypto'

const ALGORITHM = 'aes-256-gcm'
const KEY_BYTES = 32
const IV_BYTES = 12

function encryptionKey(): Buffer {
  const raw = process.env.OPS_REPORTING_ENCRYPTION_KEY
  if (!raw) throw new Error('OPS_REPORTING_ENCRYPTION_KEY 未配置')
  const key = Buffer.from(raw, 'hex')
  if (key.length !== KEY_BYTES) throw new Error('OPS_REPORTING_ENCRYPTION_KEY 必须是 64 位十六进制字符串')
  return key
}

export interface EncryptedOpsReportingToken {
  ciphertext: string
  iv: string
  authTag: string
  keyVersion: number
}

export function encryptOpsReportingToken(plaintext: string): EncryptedOpsReportingToken {
  const iv = crypto.randomBytes(IV_BYTES)
  const cipher = crypto.createCipheriv(ALGORITHM, encryptionKey(), iv)
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  return {
    ciphertext: ciphertext.toString('hex'),
    iv: iv.toString('hex'),
    authTag: cipher.getAuthTag().toString('hex'),
    keyVersion: 1,
  }
}

export function decryptOpsReportingToken(input: EncryptedOpsReportingToken): string {
  if (input.keyVersion !== 1) throw new Error('不支持的运维 Token 密钥版本')
  const decipher = crypto.createDecipheriv(ALGORITHM, encryptionKey(), Buffer.from(input.iv, 'hex'))
  decipher.setAuthTag(Buffer.from(input.authTag, 'hex'))
  return Buffer.concat([decipher.update(Buffer.from(input.ciphertext, 'hex')), decipher.final()]).toString('utf8')
}
