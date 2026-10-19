import crypto from 'crypto'
import bcrypt from 'bcryptjs'
import sharp from 'sharp'
import type { Request, Response } from 'express'
import type { Prisma } from '@prisma/client'
import { prisma } from '../../prisma'
import { getJwtSecret } from '../../lib/jwtSecret'

const CAPTCHA_COOKIE = 'oi_captcha_context'
const CAPTCHA_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
const CAPTCHA_TTL_MS = 2 * 60_000

export class AuthSecurityError extends Error {
  constructor(public statusCode: number, public code: string, message: string) {
    super(message)
  }
}

function digest(value: string): string {
  return crypto.createHmac('sha256', getJwtSecret()).update(value).digest('hex')
}

function requestCookie(req: Request, name: string): string | null {
  const match = req.headers.cookie?.split(';').map(item => item.trim()).find(item => item.startsWith(name + '='))
  return match ? match.slice(name.length + 1) : null
}

function contextToken(req: Request, res?: Response): string {
  const current = requestCookie(req, CAPTCHA_COOKIE)
  if (current && /^[a-f0-9]{64}$/.test(current)) return current
  if (!res) return ''
  const value = crypto.randomBytes(32).toString('hex')
  res.cookie(CAPTCHA_COOKIE, value, {
    httpOnly: true, sameSite: 'lax', path: '/', maxAge: 24 * 60 * 60_000,
    secure: process.env.COOKIE_SECURE === 'true' || (process.env.COOKIE_SECURE !== 'false' && process.env.APP_ENV === 'production'),
  })
  return value
}

function randomString(length: number): string {
  return Array.from(crypto.randomBytes(length), byte => CAPTCHA_ALPHABET[byte % CAPTCHA_ALPHABET.length]).join('')
}

function escapeSvg(value: string): string {
  return value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char]!)
}

export async function issueCaptcha(req: Request, res: Response, input: {
  purpose: 'register' | 'login' | 'recovery'
  organizationId?: number | null
  accessible?: boolean
}) {
  const token = contextToken(req, res)
  const id = crypto.randomUUID()
  const left = crypto.randomInt(3, 20)
  const right = crypto.randomInt(3, 20)
  const answer = input.accessible ? String(left + right) : randomString(5)
  const accessiblePrompt = input.accessible ? `请计算 ${left} + ${right} 的结果` : undefined
  const expiresAt = new Date(Date.now() + CAPTCHA_TTL_MS)
  await prisma.authCaptchaChallenge.create({ data: {
    id, purpose: input.purpose, organizationId: input.organizationId || null,
    answerHash: digest('captcha:' + id + ':' + answer.toUpperCase()),
    contextHash: digest('context:' + token), expiresAt,
  } })
  let imageDataUrl: string | undefined
  if (!input.accessible) {
    const text = answer.split('').map((char, index) =>
      `<text x="${25 + index * 40}" y="${49 + crypto.randomInt(-5, 5)}" transform="rotate(${crypto.randomInt(-12, 13)} ${25 + index * 40} 49)" font-size="38" font-family="sans-serif" font-weight="700" fill="#24406e">${escapeSvg(char)}</text>`).join('')
    const noise = Array.from({ length: 12 }, () =>
      `<line x1="${crypto.randomInt(0, 230)}" y1="${crypto.randomInt(0, 64)}" x2="${crypto.randomInt(0, 230)}" y2="${crypto.randomInt(0, 64)}" stroke="#9bb4d4" stroke-width="1"/>`).join('')
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="230" height="64"><rect width="230" height="64" fill="#f1f6fe"/>${noise}${text}</svg>`
    imageDataUrl = 'data:image/png;base64,' + (await sharp(Buffer.from(svg)).png().toBuffer()).toString('base64')
  }
  return { challengeId: id, expiresAt: expiresAt.toISOString(), imageDataUrl, accessiblePrompt }
}

export async function consumeCaptcha(req: Request, input: {
  challengeId: string
  answer: string
  purpose: 'register' | 'login' | 'recovery'
  organizationId?: number | null
}): Promise<void> {
  const token = contextToken(req)
  if (!token) throw new AuthSecurityError(422, 'CAPTCHA_INVALID', '请刷新验证码后重试')
  let result: boolean
  try {
    result = await prisma.$transaction(async tx => {
    const challenge = await tx.authCaptchaChallenge.findUnique({ where: { id: input.challengeId } })
    const now = new Date()
    if (!challenge || challenge.purpose !== input.purpose ||
      challenge.organizationId !== (input.organizationId || null) ||
      challenge.contextHash !== digest('context:' + token) ||
      challenge.consumedAt || challenge.expiresAt <= now || challenge.failCount >= 3) return false
    const given = digest('captcha:' + challenge.id + ':' + input.answer.trim().toUpperCase())
    const matched = crypto.timingSafeEqual(Buffer.from(given, 'hex'), Buffer.from(challenge.answerHash, 'hex'))
    if (!matched) {
      await tx.authCaptchaChallenge.updateMany({
        where: { id: challenge.id, consumedAt: null, failCount: { lt: 3 } },
        data: { failCount: { increment: 1 } },
      })
      return false
    }
    const consumed = await tx.authCaptchaChallenge.updateMany({
      where: { id: challenge.id, consumedAt: null, failCount: { lt: 3 }, expiresAt: { gt: now } },
      data: { consumedAt: now },
    })
    return consumed.count === 1
    }, { isolationLevel: 'Serializable' })
  } catch (cause: any) {
    if (cause?.code === 'P2034' || (cause?.code === 'P2010' && cause?.meta?.code === '40001')) {
      throw new AuthSecurityError(422, 'CAPTCHA_INVALID', '验证码已被处理，请重新获取')
    }
    throw cause
  }
  if (!result) throw new AuthSecurityError(422, 'CAPTCHA_INVALID', '验证码错误或已失效，请重新获取')
}

function bucketWindow(ms: number): Date {
  return new Date(Math.floor(Date.now() / ms) * ms)
}

export async function incrementAuthBucket(action: string, key: string, windowMs: number): Promise<number> {
  const keyHash = digest('rate:' + action + ':' + key)
  const windowStart = bucketWindow(windowMs)
  const row = await prisma.authRateBucket.upsert({
    where: { action_keyHash_windowStart: { action, keyHash, windowStart } },
    create: { action, keyHash, windowStart, count: 1 },
    update: { count: { increment: 1 } },
  })
  return row.count
}

export async function enforceAuthRate(action: string, key: string, max: number, windowMs: number): Promise<void> {
  if ((await incrementAuthBucket(action, key, windowMs)) > max) {
    throw new AuthSecurityError(429, 'AUTH_RATE_LIMITED', '操作过于频繁，请稍后重试')
  }
}

export async function authBucketCount(action: string, key: string, windowMs: number): Promise<number> {
  const row = await prisma.authRateBucket.findUnique({
    where: { action_keyHash_windowStart: { action, keyHash: digest('rate:' + action + ':' + key), windowStart: bucketWindow(windowMs) } },
    select: { count: true },
  })
  return row?.count || 0
}

export function clientNetwork(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown'
}

export async function createRecoveryCodes(tx: Prisma.TransactionClient, userId: number): Promise<string[]> {
  const codes = Array.from({ length: 8 }, () => crypto.randomBytes(15).toString('base64url').toUpperCase())
  await tx.accountRecoveryCode.createMany({ data: codes.map(code => ({
    userId, codeHash: digest('recovery:' + code),
  })) })
  return codes
}

export async function consumeRecoveryCode(tx: Prisma.TransactionClient, userId: number, code: string): Promise<boolean> {
  const codeHash = digest('recovery:' + code.trim().toUpperCase())
  const consumed = await tx.accountRecoveryCode.updateMany({
    where: { userId, codeHash, usedAt: null },
    data: { usedAt: new Date() },
  })
  return consumed.count === 1
}

export async function recoverAccountPassword(
  username: string, recoveryCode: string, newPassword: string,
): Promise<boolean> {
  const passwordHash = await bcrypt.hash(newPassword, 12)
  try {
    return await prisma.$transaction(async tx => {
      const user = await tx.user.findUnique({ where: { username }, select: { id: true, status: true } })
      if (!user || user.status !== 'active') return false
      if (!await consumeRecoveryCode(tx, user.id, recoveryCode)) return false
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash, sessionVersion: { increment: 1 } },
      })
      await tx.platformAuditLog.create({ data: {
        actorUserId: user.id, action: 'account_recovery_code_used',
        targetType: 'user', targetId: String(user.id),
      } })
      return true
    }, { isolationLevel: 'Serializable' })
  } catch (cause: any) {
    if (cause?.code === 'P2034' || (cause?.code === 'P2010' && cause?.meta?.code === '40001')) return false
    throw cause
  }
}

export async function cleanupAuthSecurityRecords() {
  const old = new Date(Date.now() - 24 * 60 * 60_000)
  await prisma.authCaptchaChallenge.deleteMany({ where: { expiresAt: { lt: old } } })
  await prisma.authRateBucket.deleteMany({ where: { windowStart: { lt: old } } })
}
