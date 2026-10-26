export interface LearnerProfileDraft {
  name: string
  gender: string
  enrollmentYear: string
  targetContest: string
  tags: string
  notes: string
}

export function learnerProfileDraft(value: { name: string; gender?: string | null; enrollmentYear?: number | null; targetContest?: string | null; tags: string[]; notes?: string | null }): LearnerProfileDraft {
  return { name: value.name, gender: value.gender || '', enrollmentYear: value.enrollmentYear ? String(value.enrollmentYear) : '', targetContest: value.targetContest || '', tags: value.tags.join('、'), notes: value.notes || '' }
}

export function learnerProfileErrors(draft: LearnerProfileDraft) {
  const errors: Partial<Record<'name' | 'enrollmentYear', string>> = {}
  if (!draft.name.trim()) errors.name = '请填写姓名'
  const year = draft.enrollmentYear.trim() ? Number(draft.enrollmentYear) : null
  if (year !== null && (!Number.isInteger(year) || year < 1900 || year > 2200)) errors.enrollmentYear = '入学年份须为 1900 至 2200 的整数'
  return errors
}
