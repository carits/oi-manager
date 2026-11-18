import { Router, type Response } from 'express'
import { OrganizationContracts } from '@oi-manager/contracts'
import { asyncHandler } from '../lib/asyncHandler'
import { parseContractBody, parseContractQuery, sendContractData, sendContractError } from '../lib/api-contract'
import { parsePagination } from '../lib/pagination'
import { authenticate, type AuthRequest } from '../middleware/auth'
import {
  resolveOrganizationAuthorization,
  type OrganizationCapability,
} from '../modules/authorization/capabilities'
import {
  archiveOrganizationStudent,
  restoreOrganizationStudent,
  archiveOrganizationTeacher,
  createOrganizationContest,
  createOrganizationStudent,
  createOrganizationTeacher,
  getCampus,
  listOrganizationActivities,
  listOrganizationStudents,
  getOrganizationLearnerDetail,
  getOrganizationLearnerDetailByMembership,
  listOrganizationTeachers,
  listLearnerCoachAssignments,
  assignLearnerCoach,
  endLearnerCoachAssignment,
  previewOrganizationLearnerImport,
  confirmOrganizationLearnerImport,
  OrganizationActor,
  OrganizationMemberError,
  setOrganizationStudentStatus,
  setOrganizationTeacherStatus,
  transferOrganizationPrincipal,
  listPendingOrganizationPrincipalTransfers,
  acceptOrganizationPrincipalTransfer,
  declineOrganizationPrincipalTransfer,
  updateCampus,
  updateCampusAnnouncement,
  updateOrganizationStudent,
  updateOrganizationTeacher,
} from '../modules/organization/application/organization-member.service'
import { getOrganizationInbox } from '../modules/dashboard/application/organization-inbox.service'
import { memberTransferPermissions } from '../modules/organization/application/member-transfer-permissions'

export const organizationMemberRouter = Router({ mergeParams: true })

async function actor(req: AuthRequest, res: Response, capability: OrganizationCapability): Promise<OrganizationActor | null> {
  const organizationId = req.params.organizationId
  const numericOrganizationId = Number(organizationId)
  if (!organizationId || !Number.isSafeInteger(numericOrganizationId) || !req.user || req.user.organizationId !== numericOrganizationId) {
    res.status(403).json({ success: false, code: 'ORGANIZATION_CONTEXT_REQUIRED', message: '当前组织上下文无效' })
    return null
  }
  const authorization = await resolveOrganizationAuthorization(req.user.userId, numericOrganizationId)
  if (!authorization?.capabilities.has(capability)) {
    res.status(403).json({ success: false, code: 'ORGANIZATION_CAPABILITY_REQUIRED', message: '当前组织身份缺少所需权限' })
    return null
  }
  return { organizationId, userId: String(req.user.userId), organizationMembershipId: String(authorization.membershipId), capabilities: authorization.capabilities }
}

function endpoint(label: string, capability: OrganizationCapability, handler: (req: AuthRequest, res: Response, actor: OrganizationActor) => Promise<unknown>) {
  return asyncHandler(async (req: AuthRequest, res: Response) => {
    const context = await actor(req, res, capability)
    if (!context) return
    try {
      await handler(req, res, context)
    } catch (error) {
      if (sendContractError(error, res)) return
      if (error instanceof OrganizationMemberError) {
        return res.status(error.statusCode).json({ success: false, ...(error.code ? { code: error.code } : {}), message: error.message })
      }
      throw error
    }
  }, label)
}

organizationMemberRouter.get('/campus', authenticate, endpoint('查看组织资料', 'organization.view', async (_req, res, context) => {
  sendContractData(res, OrganizationContracts.campusSummary, await getCampus(context))
}))

organizationMemberRouter.get('/:membershipId/transfer-permissions', authenticate, endpoint('查看题库转移权限', 'organization.settings', async (req, res, context) => {
  sendContractData(res, OrganizationContracts.memberTransferPermissions, await memberTransferPermissions(context, Number(req.params.membershipId)))
}))

organizationMemberRouter.put('/:membershipId/transfer-permissions', authenticate, endpoint('更新题库转移权限', 'organization.settings', async (req, res, context) => {
  const body = parseContractBody(OrganizationContracts.updateMemberTransferPermission, req.body)
  sendContractData(res, OrganizationContracts.updateMemberTransferPermission, await memberTransferPermissions(context, Number(req.params.membershipId), body))
}))

organizationMemberRouter.get('/inbox', authenticate, endpoint('读取组织工作台失败', 'organization.view', async (_req, res, context) => {
  sendContractData(res, OrganizationContracts.organizationInbox, await getOrganizationInbox(context))
}))

organizationMemberRouter.put('/campus', authenticate, endpoint('编辑组织资料', 'organization.settings', async (req, res, context) => {
  await updateCampus(context, parseContractBody(OrganizationContracts.updateCampus, req.body))
  sendContractData(res, OrganizationContracts.updateCampus, { updated: true })
}))

organizationMemberRouter.put('/campus/announcement', authenticate, endpoint('编辑组织公告', 'organization.settings', async (req, res, context) => {
  const body = parseContractBody(OrganizationContracts.updateCampusAnnouncement, req.body)
  await updateCampusAnnouncement(context, body.announcement)
  sendContractData(res, OrganizationContracts.updateCampusAnnouncement, { updated: true })
}))

organizationMemberRouter.get('/activities/homeworks', authenticate, endpoint('获取作业列表失败', 'organization.view', async (_req, res, context) => {
  res.json({ success: true, data: await listOrganizationActivities(context, 'homework') })
}))

organizationMemberRouter.get('/activities/contests', authenticate, endpoint('获取比赛列表失败', 'organization.view', async (_req, res, context) => {
  res.json({ success: true, data: await listOrganizationActivities(context, 'contest') })
}))

organizationMemberRouter.post('/activities/contests', authenticate, endpoint('创建比赛失败', 'contest.manage', async (req, res, context) => {
  res.status(201).json({ success: true, data: await createOrganizationContest(context, req.body) })
}))

organizationMemberRouter.get('/students', authenticate, endpoint('获取学生列表失败', 'membership.view.students', async (req, res, context) => {
  const query = parseContractQuery(OrganizationContracts.studentOptions, req.query)
  const { page, pageSize } = parsePagination(query)
  sendContractData(res, OrganizationContracts.studentOptions, await listOrganizationStudents(context, query, page, pageSize))
}))

organizationMemberRouter.get('/students/:profileId/detail', authenticate, endpoint('获取学生档案失败', 'membership.view.students', async (req, res, context) => {
  sendContractData(res, OrganizationContracts.learnerDetail, await getOrganizationLearnerDetail(context, req.params.profileId))
}))

organizationMemberRouter.get('/learners/:membershipId/detail', authenticate, endpoint('获取学员档案失败', 'membership.view.students', async (req, res, context) => {
  sendContractData(res, OrganizationContracts.learnerDetail, await getOrganizationLearnerDetailByMembership(context, req.params.membershipId))
}))

organizationMemberRouter.get('/teachers', authenticate, endpoint('获取教师列表失败', 'membership.view.teachers', async (req, res, context) => {
  const query = parseContractQuery(OrganizationContracts.teacherOptions, req.query)
  const { page, pageSize } = parsePagination(query)
  sendContractData(res, OrganizationContracts.teacherOptions, await listOrganizationTeachers(context, query, page, pageSize))
}))

organizationMemberRouter.get('/learners/:membershipId/coaches', authenticate, endpoint('获取学员教练归属失败', 'membership.view.students', async (req, res, context) => {
  const query = parseContractQuery(OrganizationContracts.learnerCoachAssignments, { learnerMembershipId: Number(req.params.membershipId) })
  sendContractData(res, OrganizationContracts.learnerCoachAssignments, await listLearnerCoachAssignments(context, query.learnerMembershipId))
}))

organizationMemberRouter.post('/learners/:membershipId/coaches', authenticate, endpoint('调整学员教练归属失败', 'membership.manage.students', async (req, res, context) => {
  const body = parseContractBody(OrganizationContracts.assignLearnerCoach, req.body)
  if (String(body.learnerMembershipId) !== String(req.params.membershipId)) {
    return res.status(400).json({ success: false, code: 'LEARNER_MEMBERSHIP_MISMATCH', message: '学员成员与路径不一致' })
  }
  sendContractData(res.status(201), OrganizationContracts.assignLearnerCoach, await assignLearnerCoach(context, body))
}))

organizationMemberRouter.delete('/learners/:membershipId/coaches/:assignmentId', authenticate, endpoint('结束学员教练归属失败', 'membership.manage.students', async (req, res, context) => {
  const body = parseContractBody(OrganizationContracts.endLearnerCoach, req.body)
  const result = await endLearnerCoachAssignment(context, req.params.assignmentId, body, req.params.membershipId)
  sendContractData(res, OrganizationContracts.endLearnerCoach, result)
}))

organizationMemberRouter.post('/students/import/preview', authenticate, endpoint('预览学员导入失败', 'membership.manage.teachers', async (req, res, context) => {
  const body = parseContractBody(OrganizationContracts.learnerImportPreview, req.body)
  sendContractData(res, OrganizationContracts.learnerImportPreview, await previewOrganizationLearnerImport(context, body))
}))

organizationMemberRouter.post('/students/import/confirm', authenticate, endpoint('确认学员导入失败', 'membership.manage.teachers', async (req, res, context) => {
  const body = parseContractBody(OrganizationContracts.learnerImportConfirm, req.body)
  sendContractData(res, OrganizationContracts.learnerImportConfirm, await confirmOrganizationLearnerImport(context, body))
}))

organizationMemberRouter.post('/students', authenticate, endpoint('创建学生失败', 'membership.manage.students', async (req, res, context) => {
  const body = parseContractBody(OrganizationContracts.createStudent, req.body)
  sendContractData(res.status(201), OrganizationContracts.createStudent, await createOrganizationStudent(context, body))
}))

organizationMemberRouter.put('/students/:profileId', authenticate, endpoint('更新学生失败', 'membership.manage.students', async (req, res, context) => {
  await updateOrganizationStudent(context, req.params.profileId, parseContractBody(OrganizationContracts.updateStudent, req.body))
  sendContractData(res, OrganizationContracts.updateStudent, { updated: true })
}))

organizationMemberRouter.put('/students/:profileId/status', authenticate, endpoint('更新学生状态失败', 'membership.manage.students', async (req, res, context) => {
  const body = parseContractBody(OrganizationContracts.updateStudentStatus, req.body)
  await setOrganizationStudentStatus(context, req.params.profileId, body.status)
  sendContractData(res, OrganizationContracts.updateStudentStatus, { updated: true })
}))

organizationMemberRouter.delete('/students/:profileId', authenticate, endpoint('移出学生失败', 'membership.manage.students', async (req, res, context) => {
  await archiveOrganizationStudent(context, req.params.profileId)
  sendContractData(res, OrganizationContracts.archiveStudent, { archived: true })
}))

organizationMemberRouter.post('/students/:profileId/restore', authenticate, endpoint('恢复学生失败', 'membership.manage.students', async (req, res, context) => {
  await restoreOrganizationStudent(context, req.params.profileId)
  sendContractData(res, OrganizationContracts.restoreStudent, { restored: true })
}))

organizationMemberRouter.post('/principal-transfer', authenticate, endpoint('转移组织负责人失败', 'membership.manage.teachers', async (req, res, context) => {
  const body = parseContractBody(OrganizationContracts.transferPrincipal, req.body)
  sendContractData(res, OrganizationContracts.transferPrincipal, await transferOrganizationPrincipal(context, body.newPrincipalMembershipId))
}))

organizationMemberRouter.get('/principal-transfer/pending', authenticate, endpoint('读取负责人交接失败', 'organization.view', async (_req, res, context) => {
  sendContractData(res, OrganizationContracts.pendingPrincipalTransfers, await listPendingOrganizationPrincipalTransfers(context))
}))

organizationMemberRouter.post('/principal-transfer/:transferId/accept', authenticate, endpoint('接受负责人交接失败', 'organization.view', async (req, res, context) => {
  parseContractBody(OrganizationContracts.acceptPrincipalTransfer, req.body || {})
  sendContractData(res, OrganizationContracts.acceptPrincipalTransfer, await acceptOrganizationPrincipalTransfer(context, req.params.transferId))
}))

organizationMemberRouter.post('/principal-transfer/:transferId/decline', authenticate, endpoint('拒绝负责人交接失败', 'organization.view', async (req, res, context) => {
  parseContractBody(OrganizationContracts.declinePrincipalTransfer, req.body || {})
  sendContractData(res, OrganizationContracts.declinePrincipalTransfer, await declineOrganizationPrincipalTransfer(context, req.params.transferId))
}))

organizationMemberRouter.post('/teachers', authenticate, endpoint('创建教师失败', 'membership.manage.teachers', async (req, res, context) => {
  const body = parseContractBody(OrganizationContracts.createTeacher, req.body)
  sendContractData(res.status(201), OrganizationContracts.createTeacher, await createOrganizationTeacher(context, body))
}))

organizationMemberRouter.put('/teachers/:profileId', authenticate, endpoint('更新教师失败', 'membership.manage.teachers', async (req, res, context) => {
  await updateOrganizationTeacher(context, req.params.profileId, parseContractBody(OrganizationContracts.updateTeacher, req.body))
  sendContractData(res, OrganizationContracts.updateTeacher, { updated: true })
}))

organizationMemberRouter.put('/teachers/:profileId/status', authenticate, endpoint('更新教师状态失败', 'membership.manage.teachers', async (req, res, context) => {
  const body = parseContractBody(OrganizationContracts.updateTeacherStatus, req.body)
  await setOrganizationTeacherStatus(context, req.params.profileId, body.status)
  sendContractData(res, OrganizationContracts.updateTeacherStatus, { updated: true })
}))

organizationMemberRouter.delete('/teachers/:profileId', authenticate, endpoint('移出教师失败', 'membership.manage.teachers', async (req, res, context) => {
  await archiveOrganizationTeacher(context, req.params.profileId)
  sendContractData(res, OrganizationContracts.archiveTeacher, { archived: true })
}))
