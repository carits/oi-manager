import crypto from 'node:crypto'
import { prisma } from '../../../prisma'
import type { Prisma } from '@prisma/client'
import { getTestdataBlobStore, problemBlobKey } from '../../storage/blob-store'

/**
 * Canonical object write primitives. Routes and slot services may validate
 * input, but they must use these functions for object creation so the
 * content-addressed object row and blob are created with one idempotent key.
 */
export async function ingestTestdataObject(problemId: number, content: Buffer) {
  const sha256 = crypto.createHash('sha256').update(content).digest('hex')
  const storageKey = `objects/${sha256}`
  await getTestdataBlobStore().put(problemBlobKey(String(problemId), storageKey), content, { ifAbsent: true })
  try {
    return await prisma.testdataObject.upsert({
      where: { problemId_sha256: { problemId, sha256 } },
      update: { size: content.length, storageKey },
      create: { problemId, sha256, size: content.length, storageKey },
    })
  } catch (error: any) {
    if (error?.code !== 'P2002') throw error
    return prisma.testdataObject.findUniqueOrThrow({ where: { problemId_sha256: { problemId, sha256 } } })
  }
}

export async function ensureJudgeLocalTestdataObject(problemId: number, sha256: string, size: number) {
  if (!/^[a-f0-9]{64}$/.test(sha256) || !Number.isSafeInteger(size) || size < 0) throw new Error('TESTDATA_METADATA_INVALID')
  return prisma.testdataObject.upsert({
    where: { problemId_sha256: { problemId, sha256 } },
    update: { size, storageKey: `judge-local/${sha256}` },
    create: { problemId, sha256, size, storageKey: `judge-local/${sha256}` },
  })
}

export async function upsertTestdataObjectRecord(tx: Prisma.TransactionClient, problemId: number, sha256: string, size: number, storageKey: string) {
  return tx.testdataObject.upsert({
    where: { problemId_sha256: { problemId, sha256 } },
    update: { size, storageKey },
    create: { problemId, sha256, size, storageKey },
  })
}

