import { describe, expect, it } from 'vitest'
import { getOrganizationTerms } from './organizationTerms'

describe('组织类型文案', () => {
  it('为三类组织提供对应资料和成员称谓', () => {
    expect(getOrganizationTerms('school')).toMatchObject({
      organization: '学校', organizationInfo: '学校信息', learner: '学生', coach: '教师', owner: '学校负责人',
    })
    expect(getOrganizationTerms('training_institution')).toMatchObject({
      organization: '培训机构', organizationInfo: '机构信息', learner: '学员', coach: '教练', owner: '机构负责人',
    })
    expect(getOrganizationTerms('coach_studio')).toMatchObject({
      organization: '教练工作室', organizationInfo: '工作室信息', learner: '学员', coach: '教练', owner: '工作室负责人',
    })
  })

  it('未知类型使用安全的组织文案，不降级为学校', () => {
    const terms = getOrganizationTerms('unknown')
    expect(terms.organization).toBe('组织')
    expect(terms.organizationInfo).toBe('组织信息')
    expect(terms.owner).toBe('组织负责人')
  })
})
