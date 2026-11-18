import { getProblemDetail } from '../src/modules/problem/application/problem-crud.service'
import crypto from 'node:crypto'
import { transferRolloutBlock } from '../src/modules/problem/problem-transfer-policy'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { JwtPayload } from '@oi-manager/shared'
import { prisma } from '../src/prisma'
import { createTestUser } from './helpers/testUser'
import { resolveOrganizationAuthorization } from '../src/modules/authorization/capabilities'
import { requestExportGrant, decideExportGrant } from '../src/modules/problem/problem-transfer-grants'
import {
  previewTransfer,
  createTransfer,
  actOnTransfer,
  transferDetail,
} from '../src/modules/problem/problem-transfer.service'
import { runProblemTransfer } from '../src/modules/problem/problem-transfer-worker'
import { saveProblemHackConfig } from '../src/modules/problem/application/problem-hack-route.service'
import {
  getPlatformAdmission,
  reviewPlatformAdmission,
  qualifyPlatformAdmission,
  approvePlatformAdmission,
} from '../src/modules/problem/platform-problem-admission.service'

const scopes = ['personal', 'organization', 'platform'] as const
type Scope = (typeof scopes)[number]
const directions = scopes.flatMap((source) =>
  scopes
    .filter((s) => s !== source)
    .flatMap((target) => (['COPY', 'MOVE'] as const).map((mode) => ({ source, target, mode }))),
)

async function controller(scope: Scope): Promise<JwtPayload> {
  const { user, organization } = await createTestUser(
    scope === 'organization'
      ? { organization: { role: 'organization_admin' } }
      : scope === 'platform'
        ? { accountRole: 'platform_admin' }
        : {},
  )
  const actor: JwtPayload = { userId: user.id, username: user.username, accountRole: user.accountRole }
  if (organization) {
    const auth = await resolveOrganizationAuthorization(user.id, organization.organizationId)
    Object.assign(actor, {
      organizationId: organization.organizationId,
      organizationMembershipId: organization.membershipId,
      organizationRole: organization.role,
      organizationCapabilities: [...auth!.capabilities],
    })
  }
  return actor
}

describe('个人、组织、平台的双向题库转移', () => {
  beforeEach(() => {
    for (const key of [
      'OI_PERSONAL_LIBRARY_ENABLED',
      'OI_PROBLEM_TRANSFERS_ENABLED',
      'OI_PROBLEM_MOVES_ENABLED',
      'OI_PLATFORM_INBOUND_MOVES_ENABLED',
      'OI_PLATFORM_OUTBOUND_MOVES_ENABLED',
    ])
      vi.stubEnv(key, '1')
  })
  afterEach(() => vi.unstubAllEnvs())
  it('平台入库与迁出可分别停止，私人和组织迁移继续运行', () => {
    vi.stubEnv('OI_PLATFORM_INBOUND_MOVES_ENABLED', '0')
    expect(transferRolloutBlock('MOVE', 'personal', 'platform')).toBeTruthy()
    expect(transferRolloutBlock('MOVE', 'platform', 'organization')).toBeNull()
    vi.stubEnv('OI_PLATFORM_OUTBOUND_MOVES_ENABLED', '0')
    expect(transferRolloutBlock('MOVE', 'platform', 'personal')).toBeTruthy()
    expect(transferRolloutBlock('MOVE', 'personal', 'organization')).toBeNull()
    expect(transferRolloutBlock('COPY', 'personal', 'platform')).toBeNull()
  })
  it.each(directions)(
    '$source → $target / $mode',
    async ({ source, target, mode }) => {
      const actor = await controller(source),
        receiver = await controller(target),
        reviewer = await controller('platform')
      // Platform sources here represent historical, already-visible statements. Incoming candidates must qualify independently.
      const original = await prisma.problem.create({
        data: {
          platform: 'luogu',
          problemId: crypto.randomUUID(),
          title: '跨库验收用题',
          description: '输入两个整数。',
          status: source === 'platform' ? 'published' : 'draft',
          publishedAt: source === 'platform' ? new Date() : null,
          visibility: source === 'platform' ? 'public' : 'private',
          ownerId: actor.userId,
          ownerType: source === 'platform' ? 'admin' : source === 'organization' ? 'teacher' : 'user',
          libraryScope: source === 'organization' ? 'school' : source,
          organizationId: actor.organizationId ?? null,
          personalOwnerUserId: source === 'personal' ? actor.userId : null,
          libraryKey: source === 'platform' ? source : source + ':' + (actor.organizationId ?? actor.userId),
        },
      })
      const profile = mode === 'MOVE' ? ('AUTHORING_FULL' as const) : ('CONTENT_ONLY' as const)
      const intent = {
        sourceProblemId: original.id,
        mode,
        profile,
        targetScope: target,
        ...(target === 'personal'
          ? { targetUserId: receiver.userId }
          : target === 'organization'
            ? { targetOrganizationId: receiver.organizationId }
            : {}),
      }
      expect((await previewTransfer(actor, intent)).allowed).toBe(false)
      const grant = await requestExportGrant(actor, original.id, {
        ...intent,
        actorUserId: actor.userId,
        expectedAssetRevision: original.assetRevision,
        rightsBasis: 'original',
        rightsEvidence: '本用例的原创授权仅覆盖所选题库及清单。',
        expiresAt: new Date(Date.now() + 86400_000).toISOString(),
      })
      await decideExportGrant(reviewer, original.id, grant.id, 'review')
      const preview = await previewTransfer(actor, intent)
      expect(preview.blockers).toEqual([])
      const task = await createTransfer(actor, {
        ...intent,
        manifestHash: preview.manifestHash,
        clientRequestId: crypto.randomUUID(),
      })
      await runProblemTransfer(task.id)
      const incoming = await transferDetail(receiver, task.id)
      expect(incoming.allowedActions).toContain('accept')
      await actOnTransfer(receiver, task.id, 'accept', incoming.revision)
      if (source === 'platform' && mode === 'MOVE') {
        const pending = await transferDetail(reviewer, task.id)
        expect(pending.allowedActions).toContain('approve')
        expect((await transferDetail(actor, task.id)).allowedActions).not.toContain('approve')
        await actOnTransfer(reviewer, task.id, 'approve', pending.revision)
      }
      await runProblemTransfer(task.id)
      const delivery = await transferDetail(receiver, task.id)
      const pending = await prisma.problem.findFirstOrThrow({ where: { targetPendingTransferId: task.id } })
      expect(pending).toMatchObject({
        sourceProblemId: original.id,
        description: original.description,
        status: 'draft',
        visibility: 'private',
      })
      if (target === 'platform') {
        expect(delivery.status, delivery.issue ?? '').toBe('WAITING_TARGET_ACTION')
        expect(delivery.allowedActions).not.toContain('commit')
        // Program selection can be prepared before the first platform writer creates STABLE.
        const initialConfig = await saveProblemHackConfig({
          user: receiver, problemId: String(pending.id), body: { enabled: false, expectedRevision: 0 },
        })
        expect(initialConfig.config).toMatchObject({ enabled: false, revision: 1 })
        expect(await prisma.problemTestSetSlot.count({ where: { problemId: pending.id } })).toBe(0)
        await expect(saveProblemHackConfig({
          user: receiver, problemId: String(pending.id), body: { enabled: true, expectedRevision: 1 },
        })).rejects.toMatchObject({ code: 'TEST_SET_REQUIRED' })
        const latestAdmission = await getPlatformAdmission(receiver, delivery.platformAdmissionId!)
        const admission = await reviewPlatformAdmission(receiver, latestAdmission.id, {
          decision: 'advance',
          expectedRevision: latestAdmission.revision,
        })
        const checked = await qualifyPlatformAdmission(receiver, admission.id, admission.revision)
        await expect(approvePlatformAdmission(receiver, admission.id, checked.revision)).rejects.toMatchObject({
          code: 'PLATFORM_ADMISSION_NOT_QUALIFIED',
        })
        expect((await prisma.problem.findUniqueOrThrow({ where: { id: original.id } })).migratedToProblemId).toBeNull()
        const latest = await transferDetail(actor, task.id)
        await actOnTransfer(actor, task.id, 'cancel', latest.revision)
        expect((await prisma.problem.findUniqueOrThrow({ where: { id: original.id } })).status).toBe(original.status)
        return
      }
      expect(delivery.status, delivery.issue ?? '').toBe('AWAITING_COMMIT')
      const done = await actOnTransfer(receiver, task.id, 'commit', delivery.revision)
      expect(done.status).toBe('COMPLETED')
      expect(await prisma.problem.findUniqueOrThrow({ where: { id: pending.id } })).toMatchObject({
        libraryKey: target + ':' + (receiver.organizationId ?? receiver.userId),
        targetPendingTransferId: null,
        personalOwnerUserId: target === 'personal' ? receiver.userId : null,
        organizationId: receiver.organizationId ?? null,
        status: 'draft',
      })
      expect(await prisma.problem.findUniqueOrThrow({ where: { id: original.id } })).toMatchObject({
        status: mode === 'MOVE' ? 'archived' : original.status,
        migratedToProblemId: mode === 'MOVE' ? pending.id : null,
        transferWriteFence: null,
      })
      if (mode === 'MOVE') {
        const historical = await getProblemDetail(actor, String(original.id))
        expect(historical.migration).toEqual({ targetProblemId: null })
        expect(historical.permissions.canSubmit).toBe(false)
        expect(historical.permissions.canEdit).toBe(false)
        if (source === 'platform') {
          const linked = await getProblemDetail(receiver, String(original.id))
          expect(linked.migration).toEqual({ targetProblemId: pending.id })
        } else {
          await expect(getProblemDetail(receiver, String(original.id))).rejects.toMatchObject({ code: 'PROBLEM_NOT_FOUND' })
        }
      }
    },
    60_000,
  )
})
