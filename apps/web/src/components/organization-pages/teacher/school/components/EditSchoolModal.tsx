'use client'

import { publicErrorMessage } from '@/lib/humanErrors'
import { useEffect, useState, type ReactNode } from 'react'
import unifiedStyles from './EditSchoolModal.unified.module.css'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import { FormDialog } from '@/components/ui/Dialogs'
import { Button } from '@/components/ui/Button'
import { FormField } from '@/components/ui/FormField'
import { useForm } from '@/hooks/form/useForm'
import { useToast } from '@/components/ui/Toast'
import { updateOrganizationCampus } from '@/features/organization-account'
import { getOrganizationTerms } from '@/lib/organizationTerms'
import { RegionSelector } from '@/components/business/RegionSelector'
import type { CampusSchool } from './HomeTab'

interface EditSchoolModalProps {
  school: CampusSchool
  onClose: () => void
  onSuccess: () => void
  organizationId?: string
  organizationType?: string | null
}

const educationOptions = [
  ['6-3-3', '六三三学制', '小学 6 年 / 初中 3 年 / 高中 3 年'],
  ['5-4-3', '五四三学制', '小学 5 年 / 初中 4 年 / 高中 3 年'],
  ['6-3', '六三学制', '小学 6 年 / 初中 3 年'],
  ['5-4', '五四学制', '小学 5 年 / 初中 4 年'],
  ['custom', '自定义', '按学校实际阶段年数配置']
] as const

type EducationSystem = '6-3-3' | '5-4-3' | '6-3' | '5-4' | 'custom'

function normalizeEducationSystem(value: string | null): EducationSystem {
  return ['6-3-3', '5-4-3', '6-3', '5-4', 'custom'].includes(value || '') ? value as EducationSystem : '6-3-3'
}

function FormSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={unifiedStyles.u1}>
      <h3 className={unifiedStyles.u2}>{title}</h3>
      {children}
    </section>
  )
}

export default function EditSchoolModal({ school, onClose, onSuccess, organizationId, organizationType }: EditSchoolModalProps) {
  const toast = useToast()
  const terms = getOrganizationTerms(organizationType)
  const resolvedOrganizationType = organizationType || school.organizationType
  const isSchool = resolvedOrganizationType === 'school'
  const organizationProfile = school.profile
  const [submitting, setSubmitting] = useState(false)
  const [province, setProvince] = useState('')
  const [city, setCity] = useState('')
  const [district, setDistrict] = useState('')
  const [customYears, setCustomYears] = useState({
    primaryYears: (organizationProfile.type === 'school' ? organizationProfile.educationSystemDetail?.primaryYears : undefined) ?? 6,
    middleYears: (organizationProfile.type === 'school' ? organizationProfile.educationSystemDetail?.middleYears : undefined) ?? 3,
    highYears: (organizationProfile.type === 'school' ? organizationProfile.educationSystemDetail?.highYears : undefined) ?? 3
  })

  useEffect(() => {
    const parts = school.region?.split('/') || []
    setProvince(parts[0] || '')
    setCity(parts[1] || '')
    setDistrict(parts[2] || '')
  }, [school.region])

  const form = useForm(
    {
      name: school.name,
      shortName: school.shortName || '',
      description: school.description || '',
      schoolType: organizationProfile.type === 'school' ? organizationProfile.schoolType || '' : '',
      schoolNature: organizationProfile.type === 'school' ? organizationProfile.schoolNature || '' : '',
      educationSystem: normalizeEducationSystem(organizationProfile.type === 'school' ? organizationProfile.educationSystem : null),
      contactPerson: school.contactPerson || '',
      contactPhone: school.contactPhone || '',
      contactEmail: school.contactEmail || '',
      educationFocus: organizationProfile.type === 'training_institution' ? organizationProfile.educationFocus || '' : '',
      focus: organizationProfile.type === 'coach_studio' ? organizationProfile.focus || '' : ''
    },
    async values => {
      setSubmitting(true)
      try {
        const region = [province, city, district].filter(Boolean).join('/')
        if (!organizationId) throw new Error('当前组织暂时无法保存资料，请刷新后重试')
        await updateOrganizationCampus(organizationId, {
          name: values.name,
          shortName: values.shortName || null,
          description: values.description || null,
          region: region || null,
          schoolType: values.schoolType || null,
          schoolNature: values.schoolNature || null,
          educationSystem: normalizeEducationSystem(values.educationSystem),
          educationSystemDetail: values.educationSystem === 'custom' ? customYears : null,
          educationFocus: values.educationFocus || null,
          focus: values.focus || null,
          contactPerson: values.contactPerson || null,
          contactPhone: values.contactPhone || null,
          contactEmail: values.contactEmail || null
        })
        onSuccess()
        onClose()
      } catch (error) {
        toast.error(publicErrorMessage(error, '保存失败'))
      } finally {
        setSubmitting(false)
      }
    }
  )

  return (
    <FormDialog isOpen onClose={onClose} title={"编辑" + terms.organization + "信息"} size="lg">
      <form onSubmit={form.handleSubmit} className={unifiedStyles.u3}>
        <FormSection title="基本资料">
          <FormField label={terms.organization + "名称"} required><Input value={form.values.name} onChange={event => form.handleChange('name', event.target.value)} required /></FormField>
          <FormField label={terms.organization + "简称"}><Input value={form.values.shortName} onChange={event => form.handleChange('shortName', event.target.value)} /></FormField>
          <div className={unifiedStyles.formFieldGroup}><span className={unifiedStyles.formFieldLabel}>所在地区</span><RegionSelector province={province} city={city} district={district} onProvinceChange={setProvince} onCityChange={setCity} onDistrictChange={setDistrict} /></div>
          {isSchool && <><FormField label={terms.organization + "类型"}><Select value={form.values.schoolType} onChange={event => form.handleChange('schoolType', event.target.value)}><option value="">请选择</option><option value="小学">小学</option><option value="初中">初中</option><option value="高中">高中</option><option value="小学+初中">小学+初中（九年一贯制）</option><option value="初中+高中">初中+高中（完全中学）</option><option value="小学+初中+高中">小学+初中+高中（十二年一贯制）</option></Select></FormField>
          <FormField label="办学性质"><Select value={form.values.schoolNature} onChange={event => form.handleChange('schoolNature', event.target.value)}><option value="">请选择</option><option value="公办">公办</option><option value="民办">民办</option><option value="其他">其他</option></Select></FormField></>}
          {!isSchool && <FormField label={terms.specialty}><Input value={resolvedOrganizationType === 'training_institution' ? form.values.educationFocus : form.values.focus} onChange={event => form.handleChange(resolvedOrganizationType === 'training_institution' ? 'educationFocus' : 'focus', event.target.value)} placeholder={'请输入' + terms.specialty} /></FormField>}
          <FormField label={terms.organization + "简介"}><Textarea value={form.values.description} onChange={event => form.handleChange('description', event.target.value)} className={unifiedStyles.descriptionInput} /></FormField>
        </FormSection>

        {isSchool && <FormSection title="学制">
          <div className={unifiedStyles.u4}>
            {educationOptions.map(([value, title, description]) => (
              <label key={value} className={unifiedStyles.educationOption} data-selected={form.values.educationSystem === value}>
                <Input type="radio" name="educationSystem" checked={form.values.educationSystem === value} onChange={() => form.handleChange('educationSystem', value)} />
                <span><strong>{title}</strong><small className={unifiedStyles.u5}>{description}</small></span>
              </label>
            ))}
          </div>
          {form.values.educationSystem === 'custom' && (
            <div className={unifiedStyles.u6}>
              {(['primaryYears', 'middleYears', 'highYears'] as const).map((key, index) => (
                <FormField key={key} label={`${['小学', '初中', '高中'][index]}年数`}>
                  <Input type="number" min="0" max="9" value={customYears[key]} onChange={event => setCustomYears(current => ({ ...current, [key]: Number(event.target.value) }))} />
                </FormField>
              ))}
            </div>
          )}
        </FormSection>}

        <FormSection title="联系信息">
          <FormField label="联系人"><Input value={form.values.contactPerson} onChange={event => form.handleChange('contactPerson', event.target.value)} /></FormField>
          <FormField label="联系电话"><Input type="tel" value={form.values.contactPhone} onChange={event => form.handleChange('contactPhone', event.target.value)} /></FormField>
          <FormField label="联系邮箱"><Input type="email" value={form.values.contactEmail} onChange={event => form.handleChange('contactEmail', event.target.value)} /></FormField>
        </FormSection>

        <div className={unifiedStyles.u7}>
          <Button type="button" variant="secondary" onClick={onClose}>取消</Button>
          <Button type="submit" disabled={submitting}>{submitting ? '保存中...' : '保存修改'}</Button>
        </div>
      </form>
    </FormDialog>
  )
}
