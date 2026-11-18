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


/** 仅清理取消目标的独立本地对象，登记文件须已撤下。 */
export async function dropUnreferencedTransferObject(tx: Prisma.TransactionClient, problemId: number, transferId: string, objectId: number) {
    const target = await tx.problem.findFirst({where:{id:problemId,status:'archived',targetPendingTransferId:transferId},select:{id:true}})
    const transfer = await tx.problemTransfer.findFirst({where:{id:transferId,status:'CANCELLED',targetProblemId:problemId},select:{id:true}})
    if (!target || !transfer) throw new Error('CLEANUP_TARGET_CHANGED')
    const obj = await tx.testdataObject.findFirst({where:{id:objectId,problemId}})
    if (!obj) return
    if (!/^[a-f0-9]{64}$/.test(obj.sha256) || obj.storageKey !== 'objects/'+obj.sha256 ||
      await tx.testdataFile.count({where:{problemId,sha256:obj.sha256}})) throw new Error('CLEANUP_OBJECT_REFERENCED')
    // 先检查外键保护。重试始终使用同一题目和对象摘要。
    await tx.testdataObject.delete({where:{id:obj.id}})
    await getTestdataBlobStore().delete(problemBlobKey(String(problemId),obj.storageKey))
}
