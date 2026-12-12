import { describe, expect, it } from 'vitest'
import { platformAdmissionStatusPresentation } from './PlatformAdmissionDialog'

describe('platformAdmissionStatusPresentation', () => {
  it('maps all admission statuses to user-facing Chinese labels without leaking enums', () => {
    expect(platformAdmissionStatusPresentation(null)).toEqual({ label: '尚未申请', variant: 'neutral' })
    expect(platformAdmissionStatusPresentation('NOT_APPLIED')).toEqual({ label: '尚未申请', variant: 'neutral' })
    expect(platformAdmissionStatusPresentation('SUBMITTED')).toEqual({ label: '审核中', variant: 'info' })
    expect(platformAdmissionStatusPresentation('REVIEWING')).toEqual({ label: '审核中', variant: 'info' })
    expect(platformAdmissionStatusPresentation('QUALIFYING')).toEqual({ label: '收录处理中', variant: 'info' })
    expect(platformAdmissionStatusPresentation('NEEDS_WORK')).toEqual({ label: '等待补充', variant: 'warning' })
    expect(platformAdmissionStatusPresentation('APPROVED')).toEqual({ label: '已收录', variant: 'success' })
    expect(platformAdmissionStatusPresentation('REJECTED')).toEqual({ label: '未通过', variant: 'error' })
    expect(platformAdmissionStatusPresentation('WITHDRAWN')).toEqual({ label: '已撤回', variant: 'neutral' })
  })
})
