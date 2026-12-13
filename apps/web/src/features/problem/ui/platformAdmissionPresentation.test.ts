import { describe, expect, it } from 'vitest'
import { platformAdmissionStatusPresentation, problemDetailAdmissionAction } from './PlatformAdmissionDialog'

describe('platformAdmissionStatusPresentation', () => {
  it('maps all admission statuses to user-facing Chinese labels without leaking enums', () => {
    expect(platformAdmissionStatusPresentation(null)).toEqual({ label: '尚未申请', variant: 'neutral' })
    expect(platformAdmissionStatusPresentation('NOT_APPLIED')).toEqual({ label: '尚未申请', variant: 'neutral' })
    expect(platformAdmissionStatusPresentation('SUBMITTED')).toEqual({ label: '审核中', variant: 'info' })
    expect(platformAdmissionStatusPresentation('REVIEWING')).toEqual({ label: '审核中', variant: 'info' })
    expect(platformAdmissionStatusPresentation('QUALIFYING')).toEqual({ label: '收录处理中', variant: 'info' })
    expect(platformAdmissionStatusPresentation('NEEDS_WORK')).toEqual({ label: '待修改', variant: 'warning' })
    expect(platformAdmissionStatusPresentation('APPROVED')).toEqual({ label: '已收录', variant: 'success' })
    expect(platformAdmissionStatusPresentation('REJECTED')).toEqual({ label: '已拒绝', variant: 'error' })
    expect(platformAdmissionStatusPresentation('WITHDRAWN')).toEqual({ label: '已撤回', variant: 'neutral' })
  })

  it('maps all 6 detail-page button states accurately', () => {
    expect(problemDetailAdmissionAction(null)).toEqual({ label: '申请平台收录', mode: 'apply' })
    expect(problemDetailAdmissionAction({ id: '1', status: 'SUBMITTED' })).toEqual({ label: '查看申请', mode: 'detail' })
    expect(problemDetailAdmissionAction({ id: '1', status: 'REVIEWING' })).toEqual({ label: '查看申请', mode: 'detail' })
    expect(problemDetailAdmissionAction({ id: '1', status: 'QUALIFYING' })).toEqual({ label: '查看进度', mode: 'detail' })
    expect(problemDetailAdmissionAction({ id: '1', status: 'NEEDS_WORK' })).toEqual({ label: '重新提交', mode: 'resubmit' })
    expect(problemDetailAdmissionAction({ id: '1', status: 'APPROVED', approvedProblemId: 99, approvedProblemPublic: true })).toEqual({ label: '查看平台题目', mode: 'view_platform' })
    expect(problemDetailAdmissionAction({ id: '1', status: 'APPROVED', approvedProblemId: 99, approvedProblemPublic: false })).toEqual({ label: '查看平台题目', mode: 'detail' })
    expect(problemDetailAdmissionAction({ id: '1', status: 'REJECTED' })).toEqual({ label: '重新申请', mode: 'apply' })
    expect(problemDetailAdmissionAction({ id: '1', status: 'WITHDRAWN' })).toEqual({ label: '重新申请', mode: 'apply' })
  })
})
