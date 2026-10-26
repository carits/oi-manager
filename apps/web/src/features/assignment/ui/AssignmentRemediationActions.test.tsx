import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { AssignmentRemediationActions } from './AssignmentRemediationActions'
import type { Assignment } from '../model/types'
import { assignmentRosterUserIds } from '../model/types'
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/components/ui/Toast', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }))
vi.mock('@/components/ui/Dialogs', () => ({ FormDialog: () => null }))
const assignment = { id: '12', organizationId: '42', statusRevision: 0, status: 'OPEN', title: '原作业', Problems: [] } as unknown as Assignment
const html = (ids: number[], disabled = false, status: Assignment['status'] = 'OPEN') => renderToStaticMarkup(<AssignmentRemediationActions assignment={{ ...assignment, status }} recipientIds={ids} disabled={disabled} onComplete={() => {}} />)
describe('教师补救入口的明确范围', () => {
  it('数字名单与选择器选项使用相同身份，保存回显不会制造虚假脏状态', () => {
    const initial = assignmentRosterUserIds([{ userId: 319 }, { userId: 320 }])
    const options = assignmentRosterUserIds([{ userId: '319' }, { userId: '320' }])
    expect(initial).toEqual(['319', '320'])
    expect(new Set(initial)).toEqual(new Set(options))
  })
  it('没有明确选择时两条写入口均禁用，不暗示全体操作', () => {
    const result = html([])
    expect(result.replace(/<!-- -->/g, '')).toContain('已选 0 人')
    expect((result.match(/disabled=""/g) || []).length).toBe(2)
    expect(result).not.toContain('全部通过')
  })
  it('存在明确名单时显示所选人数并开放两种不同动作', () => {
    const result = html([8, 9]).replace(/<!-- -->/g, '')
    expect(result).toContain('已选 2 人')
    expect(result).toContain('布置原题订正')
    expect(result).toContain('创建巩固草稿')
    expect(result).not.toContain('disabled=""')
  })
  it('筛选加载、失败或刷新期间禁止写入', () => {
    expect((html([8], true).match(/disabled=""/g) || []).length).toBe(2)
  })
  it('归档只允许以历史来源创建新草稿，不再布置原题订正', () => {
    expect((html([8], false, 'ARCHIVED').match(/disabled=""/g) || []).length).toBe(1)
  })
  it('取消的作业不提供有效补救动作', () => {
    expect((html([8], false, 'CANCELLED').match(/disabled=""/g) || []).length).toBe(2)
  })
})
