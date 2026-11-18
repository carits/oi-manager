import { prisma } from '../../../prisma'
import { Prisma } from '@prisma/client'
import { resolveOrganizationAuthorization } from '../../authorization/capabilities'
import { OrganizationMemberError, type OrganizationActor } from './organization-member.service'

const keys = { receive: 'problem.transfer.receive', moveOut: 'problem.transfer.move.out' } as const
const inherited = (roles: ReadonlySet<string>) => roles.has('school_principal') || roles.has('organization_admin')

export async function memberTransferPermissions(
  actor: OrganizationActor, membershipId: number, change?: {capability: keyof typeof keys; enabled: boolean},
) {
  if (!Number.isSafeInteger(membershipId) || membershipId <= 0) throw new OrganizationMemberError(400, '无效的成员编号')
  const org = Number(actor.organizationId), userId = Number(actor.userId)
  return prisma.$transaction(async tx => {
    const manager = await resolveOrganizationAuthorization(userId, org, tx)
    if (!manager || !inherited(manager.roleKeys)) throw new OrganizationMemberError(403, '仅组织负责人可以配置题库转移权限')
    const member = await tx.organizationMembership.findFirst({ where:{id:membershipId, organizationId:org, status:'active'}, select:{userId:true} })
    const target = member && await resolveOrganizationAuthorization(member.userId, org, tx)
    if (!target) throw new OrganizationMemberError(404, '未找到当前组织的有效成员')
    const data = {receive:target.capabilities.has(keys.receive), moveOut:target.capabilities.has(keys.moveOut), inherited:inherited(target.roleKeys)}
    if (!change || data[change.capability] === change.enabled) return data
    if (data.inherited) throw new OrganizationMemberError(409, '组织负责人通过岗位获得此权限')
    const capabilityKey = keys[change.capability]
    if (change.enabled) {
      await tx.organizationMembershipCapability.upsert({where:{membershipId_capabilityKey:{membershipId,capabilityKey}},update:{},
        create:{membershipId,capabilityKey,source:'organization_admin',grantedBy:String(userId)}})
    } else {
      await tx.organizationMembershipCapability.deleteMany({where:{membershipId,capabilityKey}})
    }
    await tx.platformAuditLog.create({data:{actorUserId:userId,action:change.enabled?'problem_transfer_permission_granted':'problem_transfer_permission_revoked',
      targetType:'OrganizationMembership',targetId:String(membershipId),metadata:{organizationId:org,capabilityKey}}})
    return {...data, [change.capability]:change.enabled}
  }, {isolationLevel:'Serializable'}).catch(error => {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
      throw new OrganizationMemberError(409, '成员权限刚刚发生变化，请重新读取')
    }
    throw error
  })
}
