import type { OrganizationType } from '@oi-manager/contracts'

export type OrganizationTerms = {
  organization: string
  organizationInfo: string
  organizationManagement: string
  peopleGroup: string
  learner: string
  coach: string
  owner: string
  announcement: string
  entry: string
  region: string
  specialty: string
}

const schoolTerms: OrganizationTerms = {
  organization: '学校',
  organizationInfo: '学校信息',
  organizationManagement: '学校管理',
  peopleGroup: '学生与团队',
  learner: '学生',
  coach: '教师',
  owner: '学校负责人',
  announcement: '学校公告',
  entry: '学校专属入口',
  region: '所在地区',
  specialty: '学校类型',
}

const trainingInstitutionTerms: OrganizationTerms = {
  organization: '培训机构',
  organizationInfo: '机构信息',
  organizationManagement: '机构管理',
  peopleGroup: '学员与团队',
  learner: '学员',
  coach: '教练',
  owner: '机构负责人',
  announcement: '机构公告',
  entry: '机构专属入口',
  region: '服务地区',
  specialty: '培训方向',
}

const coachStudioTerms: OrganizationTerms = {
  organization: '教练工作室',
  organizationInfo: '工作室信息',
  organizationManagement: '工作室管理',
  peopleGroup: '学员与团队',
  learner: '学员',
  coach: '教练',
  owner: '工作室负责人',
  announcement: '工作室公告',
  entry: '工作室专属入口',
  region: '服务地区',
  specialty: '工作室方向',
}

const genericTerms: OrganizationTerms = {
  organization: '组织',
  organizationInfo: '组织信息',
  organizationManagement: '组织管理',
  peopleGroup: '成员与团队',
  learner: '成员',
  coach: '指导人员',
  owner: '组织负责人',
  announcement: '组织公告',
  entry: '组织专属入口',
  region: '所在地区',
  specialty: '组织方向',
}

export function getOrganizationTerms(type?: OrganizationType | string | null): OrganizationTerms {
  if (type === 'training_institution') return trainingInstitutionTerms
  if (type === 'coach_studio') return coachStudioTerms
  if (type === 'school' || type === undefined || type === null || type === '') return schoolTerms
  return genericTerms
}

export function organizationTypeLabel(type?: OrganizationType | string | null): string {
  return getOrganizationTerms(type).organization
}
