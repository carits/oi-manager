// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { formatStageMemberSummary, TrainingStageEditor } from './TrainingStageEditor'
import type { CreateTrainingGroup, TrainingProblemCatalog } from '../model/trainingSetupState'

vi.mock('@/components/ui/Toast', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }))
vi.mock('@/features/problem-selection', () => ({
  ProblemListEditor: () => <div>题目编辑器</div>,
  ProblemReferenceLink: ({ problem }: { problem: { title: string } }) => <span>{problem.title}</span>,
}))
vi.mock('./TrainingParticipantPicker', () => ({ TrainingParticipantPicker: () => <div>学生选择器</div> }))

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

const makeMembers = (count: number) => Array.from({ length: count }, (_, idx) => ({
  userId: `u-${idx + 1}`,
  displayName: idx === 0 ? '张同学' : `学生${idx + 1}`,
  username: `student${String(idx + 1).padStart(2, '0')}`,
  avatar: null,
  className: null,
  teamNames: [],
  action: 'EXISTING' as const,
}))

const baseCatalog: TrainingProblemCatalog = {
  p1: { problem: { id: 'p1', platform: 'carits', problemId: '1000', title: '整数查找' } },
  p2: { problem: { id: 'p2', platform: 'carits', problemId: '1002', title: '【pty2026】鸡腿' } },
}

describe('TrainingStageEditor 统一布局与精简展示', () => {
  it('人数统计口径去除 0 人本次新增 / 0 人保存后邀请等机械表述', () => {
    expect(formatStageMemberSummary(71, 0, true)).toBe('71 人')
    expect(formatStageMemberSummary(68, 3, true)).toBe('68 人已加入 · 3 人待接受')
    expect(formatStageMemberSummary(71, 0, false)).toBe('71 人拟加入')
    expect(formatStageMemberSummary(0, 0, true)).toBe('暂未添加学生')
  })

  it('单分组只读查看：时长换算为 7 天、默认折叠 71 人名单、去除重复别名与多余单组摘要', async () => {
    const group: CreateTrainingGroup = {
      clientKey: 'g-1',
      id: '1',
      name: '全校学生',
      format: 'OI',
      members: makeMembers(71),
      problemIds: ['p1', 'p2'],
      problemAliases: { p1: '整数查找', p2: '鸡腿' },
    }

    await act(async () => {
      root.render(
        <TrainingStageEditor
          mode="view"
          readOnly
          persisted
          stageName="第一阶段"
          durationMinutes={10080}
          visibility={{ problemIdVisible: null, solutionReleasePolicy: null, includeAdminInRanking: null }}
          sessionDefaults={{ problemIdVisible: true, solutionReleasePolicy: 'AFTER_STAGE', includeAdminInRanking: false }}
          groups={[group]}
          catalog={baseCatalog}
          blockedByGroup={{}}
          candidateScope={{ sessionId: '7', organizationId: '42' }}
          onStageNameChange={vi.fn()}
          onDurationChange={vi.fn()}
          onVisibilityChange={vi.fn()}
          onGroupsChange={vi.fn()}
          onCatalogChange={vi.fn()}
          onBlockedChange={vi.fn()}
        />,
      )
    })

    const text = host.textContent || ''
    expect(text).toContain('7 天')
    expect(text).toContain('查看名单（71 人）')
    expect(text).toContain('训练题目（2）')
    expect(text).not.toContain('0 人本次新增')
    expect(text).not.toContain('0 人保存后邀请')
    expect(text).not.toContain('分组1 组')
    expect(host.querySelector('[role="tablist"]')).toBeNull()

    // 规则与名单默认折叠
    const details = Array.from(host.querySelectorAll('details'))
    expect(details.every(item => !item.open)).toBe(true)

    // 题目表格：相同别名显示 —，不同别名独立分列显示
    const rows = Array.from(host.querySelectorAll('table tbody tr'))
    const problemRows = rows.filter(row => row.textContent?.includes('整数查找') || row.textContent?.includes('鸡腿'))
    expect(problemRows).toHaveLength(2)
    expect(problemRows[0].querySelectorAll('td')[4]?.textContent).toBe('—')
    expect(problemRows[1].querySelectorAll('td')[4]?.textContent).toBe('鸡腿')
  })

  it('多分组编辑态：显示分组标签切换、直接展示实际规则选项（不暴露继承文案）与右侧分组安排', async () => {
    const groups: CreateTrainingGroup[] = [
      { clientKey: 'g-1', name: '基础组', format: 'IOI', members: makeMembers(2), problemIds: ['p1'], problemAliases: {} },
      { clientKey: 'g-2', name: '提高组', format: 'OI', members: makeMembers(1), problemIds: ['p2'], problemAliases: {} },
    ]

    await act(async () => {
      root.render(
        <TrainingStageEditor
          mode="edit"
          persisted
          stageName="第二阶段"
          durationMinutes={90}
          visibility={{ problemIdVisible: null, solutionReleasePolicy: null, includeAdminInRanking: null }}
          sessionDefaults={{ problemIdVisible: true, solutionReleasePolicy: 'AFTER_STAGE', includeAdminInRanking: false }}
          groups={groups}
          catalog={baseCatalog}
          blockedByGroup={{}}
          candidateScope={{ sessionId: '7', organizationId: '42' }}
          onStageNameChange={vi.fn()}
          onDurationChange={vi.fn()}
          onVisibilityChange={vi.fn()}
          onGroupsChange={vi.fn()}
          onCatalogChange={vi.fn()}
          onBlockedChange={vi.fn()}
        />,
      )
    })

    const text = host.textContent || ''
    const selects = [...host.querySelectorAll('select')]
    expect(host.querySelector('[role="tablist"]')).not.toBeNull()
    expect(text).toContain('基础组（2）')
    expect(text).toContain('提高组（1）')
    expect(text).toContain('1 小时 30 分钟')
    expect(text).not.toContain('继承训练设置')
    expect(selects.some(select => select.value === 'AFTER_STAGE')).toBe(true)
    expect(text).toContain('分组安排')
    expect(text).not.toContain('（去重）')
  })

  it('多分组支持双向调配：既可在本组移出到其他组，也可直接从其他组单个或批量调入本组', async () => {
    const initialGroups: CreateTrainingGroup[] = [
      {
        clientKey: 'g-1',
        name: '基础组',
        format: 'OI',
        members: [
          { userId: 101, displayName: '张一', username: 'zhang1', avatar: null, className: null, teamNames: [], action: 'EXISTING' },
          { userId: 102, displayName: '李二', username: 'li2', avatar: null, className: null, teamNames: [], action: 'EXISTING' },
        ],
        problemIds: ['p1'],
        problemAliases: {},
      },
      {
        clientKey: 'g-2',
        name: '提高组',
        format: 'IOI',
        members: [
          { userId: 103, displayName: '王三', username: 'wang3', avatar: null, className: null, teamNames: [], action: 'EXISTING' },
        ],
        problemIds: ['p2'],
        problemAliases: {},
      },
    ]

    let latestGroups = initialGroups
    const renderEditor = async (groups: CreateTrainingGroup[]) => {
      await act(async () => {
        root.render(
          <TrainingStageEditor
            mode="edit"
            persisted
            stageName="第二阶段"
            durationMinutes={90}
            visibility={{ problemIdVisible: null, solutionReleasePolicy: null, includeAdminInRanking: null }}
            sessionDefaults={{ problemIdVisible: true, solutionReleasePolicy: 'AFTER_STAGE', includeAdminInRanking: false }}
            groups={groups}
            catalog={baseCatalog}
            blockedByGroup={{}}
            candidateScope={{ sessionId: '7', organizationId: '42' }}
            onStageNameChange={vi.fn()}
            onDurationChange={vi.fn()}
            onVisibilityChange={vi.fn()}
            onGroupsChange={next => { latestGroups = next }}
            onCatalogChange={vi.fn()}
            onBlockedChange={vi.fn()}
          />,
        )
      })
    }

    await renderEditor(latestGroups)

    // 打开管理学生面板
    const manageBtn = Array.from(host.querySelectorAll('button')).find(btn => btn.textContent?.includes('管理学生'))
    expect(manageBtn).toBeTruthy()
    await act(async () => { manageBtn!.click() })

    // 切换到「提高组」时管理面板应保持展开，且能看到「从其他组调入本组」中的张一、李二
    const tab2 = Array.from(host.querySelectorAll<HTMLButtonElement>('button[role="tab"]')).find(btn => btn.textContent?.includes('提高组'))
    expect(tab2).toBeTruthy()
    await act(async () => { tab2!.click() })
    expect(host.textContent).toContain('从其他组调入本组（2 人）')
    expect(host.textContent).toContain('来自 基础组')

    // 1. 单个一键「移入」：把张一从基础组直接拉入提高组
    const pullBtn = Array.from(host.querySelectorAll('button')).find(btn => btn.textContent?.trim() === '移入')
    expect(pullBtn).toBeTruthy()
    await act(async () => { pullBtn!.click() })
    await renderEditor(latestGroups)

    expect(latestGroups.find(g => g.clientKey === 'g-1')?.members.map(m => m.userId)).toEqual([102])
    expect(latestGroups.find(g => g.clientKey === 'g-2')?.members.map(m => m.userId)).toEqual([103, 101])

    // 2. 反向从本组（提高组）移出到基础组（双分组自动预选目标组，无需手选下拉）
    const wangCheck = host.querySelector('input[aria-label="选择王三"]') as HTMLInputElement | null
    expect(wangCheck).toBeTruthy()
    await act(async () => { wangCheck!.click() })
    const moveOutBtn = Array.from(host.querySelectorAll('button')).find(btn => btn.textContent?.includes('移到“基础组”'))
    expect(moveOutBtn).toBeTruthy()
    await act(async () => { moveOutBtn!.click() })
    await renderEditor(latestGroups)

    expect(latestGroups.find(g => g.clientKey === 'g-1')?.members.map(m => m.userId)).toEqual([102, 103])
    expect(latestGroups.find(g => g.clientKey === 'g-2')?.members.map(m => m.userId)).toEqual([101])
  })
})
