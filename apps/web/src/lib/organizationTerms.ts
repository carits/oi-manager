import type { OrganizationType } from '@oi-manager/contracts'

export type OrganizationTerms = {
  organization: string
  organizationManagement: string
  organizationInfo: string
  learner: string
  learnerGroup: string
  coach: string
}

export function getOrganizationTerms(type?: OrganizationType | string | null): OrganizationTerms {
  if (type === 'training_institution') return { organization: '培训机构', organizationManagement: '机构管理', organizationInfo: '机构信息', learner: '学员', learnerGroup: '学员与团队', coach: '教练' }
  if (type === 'coach_studio') return { organization: '教练工作室', organizationManagement: '工作室管理', organizationInfo: '工作室信息', learner: '学员', learnerGroup: '学员与团队', coach: '教练' }
  return { organization: '学校', organizationManagement: '学校管理', organizationInfo: '学校信息', learner: '学生', learnerGroup: '学生与团队', coach: '教师' }
}
