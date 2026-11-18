import { describe, expect, it } from 'vitest'
import { createTestApp, createAuthenticatedRequest } from './helpers/testRequest'
import { createTestSchoolWithPrincipal, createTestUser } from './helpers/testUser'
import { generateTestToken } from './helpers/testToken'
import { controlsLibrary } from '../src/modules/problem/problem-transfer-policy'
import { resolveOrganizationAuthorization } from '../src/modules/authorization/capabilities'
import { prisma } from '../src/prisma'

describe('组织题库接收与迁出能力', () => {
  it('负责人分别授予和撤销，使用时重新读取同一能力事实，其他组织和普通教师不可代授', async () => {
    const { school, principal } = await createTestSchoolWithPrincipal()
    const { school: other, principal: outsider } = await createTestSchoolWithPrincipal()
    const teacher = await createTestUser({organization:{organizationId:school.id,role:'teacher'}})
    const app = createTestApp()
    const client = (id: number, username: string, org: number) => createAuthenticatedRequest(app, generateTestToken({userId:id,username,accountRole:'user'}), {organizationId:String(org)})
    const owner = client(principal.userId,principal.username,school.id)
    const member = client(teacher.userId,teacher.user.username,school.id)
    const endpoint = (org: number, membership: number) => '/api/organizations/' + org + '/members/' + membership + '/transfer-permissions'
    const membership = teacher.organization!.membershipId
    const url = endpoint(school.id,membership)
    expect((await owner.get(url)).body.data).toEqual({receive:false,moveOut:false,inherited:false})
    expect((await member.put(url).send({capability:'moveOut',enabled:true})).status).toBe(403)
    expect((await client(outsider.userId,outsider.username,other.id).get(endpoint(other.id,membership))).status).toBe(404)
    expect((await owner.put(url).send({capability:'organization.settings',enabled:true})).status).toBe(422)
    expect((await owner.put(url).send({capability:'receive',enabled:true})).body.data).toEqual({receive:true,moveOut:false,inherited:false})
    expect((await resolveOrganizationAuthorization(teacher.userId,school.id))?.capabilities.has('problem.transfer.receive')).toBe(true)
    expect(await controlsLibrary(prisma,'organization',teacher.userId,school.id,null,'receive')).toBe(true)
    expect(await controlsLibrary(prisma,'organization',teacher.userId,school.id,null,'release')).toBe(false)
    expect((await owner.put(url).send({capability:'moveOut',enabled:true})).body.data.moveOut).toBe(true)
    expect(await controlsLibrary(prisma,'organization',teacher.userId,school.id,null,'release')).toBe(true)
    expect((await owner.put(url).send({capability:'receive',enabled:false})).body.data).toEqual({receive:false,moveOut:true,inherited:false})
    expect(await controlsLibrary(prisma,'organization',teacher.userId,school.id,null,'receive')).toBe(false)
    expect((await owner.get(endpoint(school.id,principal.membershipId))).body.data).toEqual({receive:true,moveOut:true,inherited:true})
    expect((await owner.put(endpoint(school.id,principal.membershipId)).send({capability:'receive',enabled:false})).status).toBe(409)
    expect(await prisma.platformAuditLog.count({where:{targetType:'OrganizationMembership',targetId:String(membership),actorUserId:principal.userId}})).toBe(3)
  })
})
