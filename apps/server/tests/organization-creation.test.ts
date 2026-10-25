import crypto from 'crypto'
import express from 'express'
import sharp from 'sharp'
import request from 'supertest'
import { beforeEach, describe, expect, it } from 'vitest'
import { organizationCreationRouter } from '../src/modules/organization-creation/organization-creation.routes'
import { getCampus, updateCampus, type OrganizationActor } from '../src/modules/organization/application/organization-member.service'
import { cleanupOrganizationBrandingDrafts } from '../src/modules/organization/application/organization-branding.service'
import { OrganizationProfileSummarySchema } from '@oi-manager/contracts'
import { prisma } from '../src/prisma'
import { generateTestToken } from './helpers/testToken'

const app = express()
app.use(express.json())
app.use('/api', organizationCreationRouter)

let applicantId = 0, applicantToken = '', superAdminToken = '', platformAdminToken = ''
const auth = (token:string) => ({ Cookie: `oi_session=${token}` })
async function payload(userId: number, name=`测试学校 ${crypto.randomUUID()}`) {
  const stamp = crypto.randomUUID()
  const draft = async (kind: 'avatar' | 'logo') => prisma.file.create({ data: {
    relativePath: 'test/organization-branding', fileName: `${stamp}-${kind}.webp`,
    originalName: `${kind}.webp`, mimeType: 'image/webp', fileSize: 128,
    ownerType: 'organization_branding_draft', ownerId: String(userId), category: 'image',
  } })
  const [avatar, logo] = await Promise.all([draft('avatar'), draft('logo')])
  return {
    organizationType:'school', name, shortName:'测试学校', schoolType:'高中', schoolNature:'公办', educationSystem:'6-3-3',
    region:'湖南省/长沙市/岳麓区', applicantRealName:'申请人', applicantTitle:'信息教师', description:'用于本校信息学竞赛课程、日常训练与校内测试管理。', evidenceNote:'可以由学校行政人员核验。',
    avatarFileId: avatar.id, logoFileId: logo.id,
  }
}

async function resetSequences() {
  for (const table of [
    'User',
    'Organization',
    'OrganizationMembership',
    'OrganizationCreationApplication',
    'File',
  ]) {
    await prisma.$executeRawUnsafe(
      `SELECT setval(pg_get_serial_sequence('"${table}"', 'id'), GREATEST((SELECT COALESCE(MAX(id), 0) FROM "${table}"), 1), true)`,
    )
  }
}

beforeEach(async () => {
  await resetSequences()
  const applicant = await prisma.user.create({ data:{ username:`creation-user-${crypto.randomUUID()}`, passwordHash:'test', role:'user', status:'active' } })
  await prisma.personalProfile.create({ data:{ userId:applicant.id } })
  applicantId=applicant.id; applicantToken=generateTestToken({ userId:applicant.id, username:applicant.username, workspaceMode:'personal', accountRole: 'user' })
  const admin = await prisma.user.create({ data:{ username:`creation-admin-${crypto.randomUUID()}`, passwordHash:'test', role:'super_admin', status:'active' } })
  superAdminToken=generateTestToken({ userId:admin.id, username:admin.username, accountRole: 'super_admin' })
  const platformAdmin = await prisma.user.create({ data:{ username:`creation-platform-${crypto.randomUUID()}`, passwordHash:'test', role:'platform_admin', status:'active' } })
  platformAdminToken=generateTestToken({ userId:platformAdmin.id, username:platformAdmin.username, accountRole: 'platform_admin' })
})

describe('organization creation applications', () => {
  it('accepts only valid avatar and horizontal logo image uploads', async () => {
    const square = await sharp({ create: {
      width: 256, height: 256, channels: 3, background: '#2f6fff',
    } }).png().toBuffer()
    const horizontal = await sharp({ create: {
      width: 640, height: 240, channels: 3, background: '#f59b35',
    } }).png().toBuffer()
    const avatar = await request(app).post('/api/organization-branding/drafts/avatar')
      .set(auth(applicantToken)).attach('file', square, 'avatar.png')
    expect(avatar.status).toBe(201)
    expect(avatar.body.data).toMatchObject({ kind: 'avatar' })
    const logo = await request(app).post('/api/organization-branding/drafts/logo')
      .set(auth(applicantToken)).attach('file', horizontal, 'logo.png')
    expect(logo.status).toBe(201)
    expect(logo.body.data).toMatchObject({ kind: 'logo' })
    const invalidLogo = await request(app).post('/api/organization-branding/drafts/logo')
      .set(auth(applicantToken)).attach('file', square, 'square.png')
    expect(invalidLogo.status).toBe(422)
    expect(invalidLogo.body.code).toBe('ORGANIZATION_BRANDING_INVALID')
    const preview = await request(app).get(avatar.body.data.previewUrl).set(auth(applicantToken))
    expect(preview.status).toBe(200)
    expect(preview.headers['content-type']).toMatch(/image\/webp/)
  })

  it('creates an application and atomically promotes the applicant to principal without changing global role', async () => {
    const schoolName = 'Ａ　示例学校 ' + crypto.randomUUID().slice(0, 8)
    const created=await request(app).post('/api/organization-creation-applications').set(auth(applicantToken)).send(await payload(applicantId, schoolName))
    expect(created.status).toBe(201)
    const mine=await request(app).get('/api/me/organization-creation-applications').set(auth(applicantToken))
    expect(mine.body.data.items).toEqual([expect.objectContaining({id:created.body.data.id,status:'pending'})])
    const approved=await request(app).post(`/api/platform/organization-creation-applications/${created.body.data.id}/approve`).set(auth(superAdminToken)).send({decisionMessage:'资料齐全'})
    expect(approved.status).toBe(200)
    const application=await prisma.organizationCreationApplication.findUniqueOrThrow({where:{id:created.body.data.id}})
    expect(application.status).toBe('approved')
    const school=await prisma.school.findUniqueOrThrow({where:{id:application.createdOrganizationId!}})
    expect(school.nameKey).toBe('a 示例学校 ' + schoolName.slice(-8))
    const membership=await prisma.organizationMembership.findUniqueOrThrow({where:{organizationId_userId:{organizationId:application.createdOrganizationId!,userId:applicantId}},include:{RoleAssignments:true}})
    expect(membership).toMatchObject({memberRole:'school_principal',relationType:'employee',status:'active'})
    expect(membership.RoleAssignments.map(item=>item.roleKey)).toEqual(['school_principal'])
    expect((await prisma.user.findUniqueOrThrow({where:{id:applicantId}})).role).toBe('user')
    expect(await prisma.organizationTeacherProfile.count({where:{membershipId:membership.id}})).toBe(1)
    expect(await prisma.platformAuditLog.count({where:{targetId:String(application.id)}})).toBeGreaterThanOrEqual(2)
  })

  it('enforces pending uniqueness, cancellation and same-name rejection cooldown', async () => {
    const conflictingName = '冲突学校 ' + crypto.randomUUID().slice(0, 8)
    const first=await request(app).post('/api/organization-creation-applications').set(auth(applicantToken)).send(await payload(applicantId, conflictingName))
    expect(first.status).toBe(201)
    expect((await request(app).post('/api/organization-creation-applications').set(auth(applicantToken)).send(await payload(applicantId, '另一学校 ' + crypto.randomUUID().slice(0, 8)))).status).toBe(409)
    expect((await request(app).post(`/api/organization-creation-applications/${first.body.data.id}/cancel`).set(auth(applicantToken)).send({})).status).toBe(200)
    const second=await request(app).post('/api/organization-creation-applications').set(auth(applicantToken)).send(await payload(applicantId, conflictingName))
    expect(second.status).toBe(201)
    expect((await request(app).post(`/api/platform/organization-creation-applications/${second.body.data.id}/reject`).set(auth(superAdminToken)).send({decisionMessage:'学校名称待核实'})).status).toBe(200)
    const cooled=await request(app).post('/api/organization-creation-applications').set(auth(applicantToken)).send(await payload(applicantId, conflictingName))
    expect(cooled.status).toBe(429)
    expect(cooled.body.code).toBe('ORGANIZATION_CREATION_NAME_COOLDOWN')
  })

  it('allows only super administrators to review applications', async () => {
    const created=await request(app).post('/api/organization-creation-applications').set(auth(applicantToken)).send(await payload(applicantId))
    expect((await request(app).get('/api/platform/organization-creation-applications').set(auth(platformAdminToken))).status).toBe(403)
    expect((await request(app).post(`/api/platform/organization-creation-applications/${created.body.data.id}/approve`).set(auth(platformAdminToken)).send({})).status).toBe(403)
    expect((await request(app).get('/api/me/organization-creation-applications').set(auth(superAdminToken))).status).toBe(403)
  })


  it('processes concurrent approvals only once', async () => {
    const created=await request(app).post('/api/organization-creation-applications').set(auth(applicantToken)).send(await payload(applicantId))
    const responses=await Promise.all([1,2].map(()=>request(app).post(`/api/platform/organization-creation-applications/${created.body.data.id}/approve`).set(auth(superAdminToken)).send({})))
    expect(responses.filter(item=>item.status===200)).toHaveLength(1)
    expect(responses.filter(item=>item.status===409)).toHaveLength(1)
    expect(await prisma.organizationMembership.count({where:{userId:applicantId,memberRole:'school_principal'}})).toBe(1)
  })

  it('supports generic organization campus details without reading the school table', async () => {
    const stamp = crypto.randomUUID().slice(0, 8)
    const body = await payload(applicantId, '占位学校 ' + stamp)
    const generic = { ...body, organizationType: 'training_institution', name: '阶段训练机构 ' + stamp, schoolType: undefined, schoolNature: undefined, region: '湖南省/长沙市/岳麓区', educationSystem: undefined }
    const created = await request(app).post('/api/organization-creation-applications').set(auth(applicantToken)).send(generic)
    expect(created.status).toBe(201)
    const approved = await request(app).post('/api/platform/organization-creation-applications/' + created.body.data.id + '/approve').set(auth(superAdminToken)).send({})
    expect(approved.status).toBe(200)
    const application = await prisma.organizationCreationApplication.findUniqueOrThrow({ where: { id: created.body.data.id } })
    const membership = await prisma.organizationMembership.findUniqueOrThrow({ where: { organizationId_userId: { organizationId: application.createdOrganizationId!, userId: applicantId } } })
    const actor: OrganizationActor = { organizationId: String(application.createdOrganizationId), userId: String(applicantId), organizationMembershipId: String(membership.id), capabilities: new Set(['organization.settings']) }
    const campus = await getCampus(actor)
    expect(campus).toMatchObject({ id: application.createdOrganizationId, name: generic.name, shortName: generic.shortName, organizationType: 'training_institution', profile: { type: 'training_institution', educationFocus: null } })
    expect(OrganizationProfileSummarySchema.safeParse(campus).success).toBe(true)
    expect(campus).not.toHaveProperty('schoolType')
    expect(campus).not.toHaveProperty('educationSystem')
    expect(await prisma.school.findUnique({ where: { id: application.createdOrganizationId! } })).toBeNull()
    await updateCampus(actor, { name: generic.name + ' 新', shortName: '阶段训练', description: '更新后的阶段训练机构说明', region: '北京市/海淀区/中关村', contactPerson: '负责人' })
    const updated = await getCampus(actor)
    expect(updated).toMatchObject({ name: generic.name + ' 新', shortName: '阶段训练', description: '更新后的阶段训练机构说明', region: '北京市/海淀区/中关村', contactPerson: '负责人', organizationType: 'training_institution', profile: { type: 'training_institution', educationFocus: null } })
    expect(OrganizationProfileSummarySchema.safeParse(updated).success).toBe(true)
    expect(updated).not.toHaveProperty('schoolType')
    expect(updated).not.toHaveProperty('educationSystem')
  })

  it('approves a generic organization with banner-only branding', async () => {
    const body = await payload(applicantId, '横幅机构 ' + crypto.randomUUID().slice(0, 8))
    const banner = await prisma.file.create({ data: {
      relativePath: 'test/organization-branding', fileName: crypto.randomUUID() + '-banner.webp',
      originalName: 'banner.webp', mimeType: 'image/webp', fileSize: 128,
      ownerType: 'organization_branding_draft', ownerId: String(applicantId), category: 'image',
    } })
    const generic = {
      ...body, organizationType: 'coach_studio', schoolType: undefined, schoolNature: undefined,
      educationSystem: undefined, logoFileId: undefined, bannerFileId: banner.id,
      name: '测试教练工作室 ' + crypto.randomUUID().slice(0, 8),
    }
    const created = await request(app).post('/api/organization-creation-applications')
      .set(auth(applicantToken)).send(generic)
    expect(created.status).toBe(201)
    const approved = await request(app)
      .post('/api/platform/organization-creation-applications/' + created.body.data.id + '/approve')
      .set(auth(superAdminToken)).send({})
    expect(approved.status).toBe(200)
    const application = await prisma.organizationCreationApplication.findUniqueOrThrow({
      where: { id: created.body.data.id },
    })
    const branding = await prisma.organizationBranding.findUniqueOrThrow({
      where: { organizationId: application.createdOrganizationId! },
    })
    expect(branding.bannerFileId).toBe(banner.id)
    expect(branding.logoFileId).toBeNull()
  })

  it('blocks a new application that matches a legacy school without nameKey', async () => {
    const legacyName = 'ｌｅｇａｃｙ　Ｓｃｈｏｏｌ ' + crypto.randomUUID().slice(0, 8)
    const organization=await prisma.organization.create({data:{name:'历史 学校',type:'school'}})
    await prisma.school.create({data:{id:organization.id,name:legacyName,nameKey:null}})
    const response=await request(app).post('/api/organization-creation-applications').set(auth(applicantToken)).send(await payload(applicantId, 'legacy school ' + legacyName.slice(-8)))
    expect(response.status).toBe(409)
    expect(response.body.code).toBe('ORGANIZATION_NAME_CONFLICT')
  })
  it('可单独更换学校头像或横向 LOGO，旧版本不能覆盖新品牌', async () => {
    const submitted = await request(app).post('/api/organization-creation-applications')
      .set(auth(applicantToken)).send(await payload(applicantId))
    expect(submitted.status).toBe(201)
    const approved = await request(app)
      .post(`/api/platform/organization-creation-applications/${submitted.body.data.id}/approve`)
      .set(auth(superAdminToken)).send({})
    expect(approved.status).toBe(200)
    const organizationId = (await prisma.organizationCreationApplication.findUniqueOrThrow({
      where: { id: submitted.body.data.id },
    })).createdOrganizationId!
    const before = await prisma.organizationBranding.findUniqueOrThrow({ where: { organizationId } })
    const upload = async (kind: 'avatar' | 'logo') => {
      const image = await sharp({ create: {
        width: kind === 'avatar' ? 512 : 1600, height: kind === 'avatar' ? 512 : 400,
        channels: 3, background: '#2f6fff',
      } }).webp().toBuffer()
      return request(app).post(`/api/organization-branding/drafts/${kind}`)
        .set(auth(applicantToken)).attach('file', image, `${kind}.webp`)
    }
    const avatar = await upload('avatar')
    expect(avatar.status).toBe(201)
    const changedAvatar = await request(app).patch(`/api/organizations/${organizationId}/branding`)
      .set(auth(applicantToken)).send({ avatarFileId: avatar.body.data.id, expectedVersion: before.version })
    expect(changedAvatar.status).toBe(200)
    expect(changedAvatar.body.data.logoUrl).toBe(before.logoFileId ? `/api/files/${before.logoFileId}/public` : null)
    const afterAvatar = await prisma.organizationBranding.findUniqueOrThrow({ where: { organizationId } })
    expect(afterAvatar.logoFileId).toBe(before.logoFileId)
    expect(afterAvatar.avatarFileId).toBe(avatar.body.data.id)
    const stale = await request(app).patch(`/api/organizations/${organizationId}/branding`)
      .set(auth(applicantToken)).send({ logoFileId: before.logoFileId, expectedVersion: before.version })
    expect(stale.status).toBe(409)
    const logo = await upload('logo')
    expect(logo.status).toBe(201)
    const changedLogo = await request(app).patch(`/api/organizations/${organizationId}/branding`)
      .set(auth(applicantToken)).send({ logoFileId: logo.body.data.id, expectedVersion: afterAvatar.version })
    expect(changedLogo.status).toBe(200)
    const afterLogo = await prisma.organizationBranding.findUniqueOrThrow({ where: { organizationId } })
    expect(afterLogo.avatarFileId).toBe(avatar.body.data.id)
    expect(afterLogo.logoFileId).toBe(logo.body.data.id)
    expect((await prisma.file.findUniqueOrThrow({ where: { id: avatar.body.data.id } })).status).toBe('active')
    expect((await prisma.file.findUniqueOrThrow({ where: { id: before.avatarFileId! } })).status).toBe('deleted')
  })

  it('does not recycle a banner referenced by a pending application', async () => {
    const body = await payload(applicantId, '待审核横幅 ' + crypto.randomUUID().slice(0, 8))
    const banner = await prisma.file.create({ data: {
      relativePath: 'test/organization-branding', fileName: crypto.randomUUID() + '-pending-banner.webp',
      originalName: 'pending-banner.webp', mimeType: 'image/webp', fileSize: 128,
      ownerType: 'organization_branding_draft', ownerId: String(applicantId), category: 'image',
    } })
    const pendingPayload = { ...body, organizationType: 'coach_studio', schoolType: undefined, schoolNature: undefined, educationSystem: undefined, logoFileId: undefined, bannerFileId: banner.id, name: '待审核工作室 ' + crypto.randomUUID().slice(0, 8) }
    const created = await request(app).post('/api/organization-creation-applications').set(auth(applicantToken)).send(pendingPayload)
    expect(created.status).toBe(201)
    await prisma.file.update({ where: { id: banner.id }, data: { createdAt: new Date(Date.now() - 49 * 60 * 60 * 1000) } })
    await cleanupOrganizationBrandingDrafts(1000)
    expect((await prisma.file.findUniqueOrThrow({ where: { id: banner.id } })).status).toBe('active')
    expect((await request(app).post('/api/organization-creation-applications/' + created.body.data.id + '/cancel').set(auth(applicantToken)).send({})).status).toBe(200)
    await cleanupOrganizationBrandingDrafts(1000)
    expect((await prisma.file.findUniqueOrThrow({ where: { id: banner.id } })).status).toBe('deleted')
  })
})
