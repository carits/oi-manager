// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProblemHackConfig } from '@oi-manager/contracts'
import { getProblemHackConfig, saveProblemHackConfig } from '../api/problemHackConfigApi'
import { listProblemHackAttempts } from '../api/problemContributionApi'
import { getProblemJudgeSettings, getProblemTestSetWriter, saveProblemJudgeSettings } from '../api/problemJudgeSettingsApi'
import { JudgeSettingsTab } from './JudgeSettingsTab'
import { ProblemContributionAdminPanel } from './ProblemContributionAdminPanel'
import { ProblemHackConfigPanel } from './ProblemHackConfigPanel'

vi.mock('next/navigation', () => ({ usePathname: () => '/platform-admin/problems/42/manage' }))
vi.mock('@/components/navigation/UnsavedChangesProvider', () => ({ useUnsavedChanges: vi.fn() }))
vi.mock('@/components/ui/Toast', () => ({ useToast: () => ({ error: vi.fn() }) }))
vi.mock('./ProblemJudgeAssetsPanel', () => ({ ProblemJudgeAssetsPanel: () => null }))
vi.mock('./ProblemTestGraphPanel', () => ({ ProblemTestGraphPanel: () => null }))
vi.mock('./JudgeTestdataPanel', () => ({ JudgeTestdataPanel: () => null }))
vi.mock('../api/problemJudgeSettingsApi', () => ({
  getProblemJudgeSettings: vi.fn(), getProblemTestSetWriter: vi.fn(), saveProblemJudgeSettings: vi.fn(),
  listProblemCheckers: async () => [],
}))
vi.mock('./ProblemFormalDataPanel', () => ({ ProblemFormalDataPanel: () => null }))
vi.mock('../api/problemHackConfigApi', () => ({ getProblemHackConfig: vi.fn(), saveProblemHackConfig: vi.fn() }))
vi.mock('../api/judgeProgramApi', () => ({ listJudgePrograms: async () => [] }))
vi.mock('../api/problemContributionApi', () => ({
  getProblemContributionReadiness: async () => ({ canContribute: true, canHack: false, blockers: [], wrongCorpus: { mode: 'open' } }),
  listProblemContributions: async () => [],
  listProblemHackAttempts: vi.fn(),
}))

const judgeSettings = {
  problemType: 'default', timeLimit: 1000, memoryLimit: 256, config: { mode: 'acm' as const, type: 'default' },
  updatedAt: '2026-12-10T00:00:00Z', expectedFencingToken: 2,
}
const original: ProblemHackConfig = {
  enabled: true, revision: 2, mode: 'acm', standardSource: 'std', validatorSource: 'validator', classifierSource: '',
}
let host: HTMLDivElement
let root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.resetAllMocks()
  vi.mocked(getProblemHackConfig).mockResolvedValue(original)
  vi.mocked(getProblemJudgeSettings).mockResolvedValue(judgeSettings)
  vi.mocked(listProblemHackAttempts).mockResolvedValue({
    total: 0, page: 1, pageSize: 50, acceptedCount: 0, canManage: true, attempts: [],
  })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

const toggle = () => host.querySelector<HTMLInputElement>('[role="switch"]')!
async function click(label: string) {
  const button = [...host.querySelectorAll('button')].find(item => item.textContent === label)!
  await act(async () => { button.focus(); button.click() })
}
async function pendingSave() {
  vi.mocked(saveProblemHackConfig).mockRejectedValueOnce(new Error('timeout'))
  await act(async () => root.render(<ProblemHackConfigPanel problemId="42" judgeMode="acm" problemType="standard" />))
  await act(async () => toggle().click())
  await click('保存设置')
  expect(toggle().disabled).toBe(true)
  expect(host.textContent).toContain('核对保存结果')
}

describe('贡献设置与记录', () => {
  const onTimeLimitChange = vi.fn()
  const onMemoryLimitChange = vi.fn()
  function showSection(section: 'judge' | 'contributions', timeLimit = '1000') {
    return act(async () => root.render(
      <JudgeSettingsTab problemId="42" timeLimit={timeLimit} memoryLimit="256"
        onTimeLimitChange={onTimeLimitChange} onMemoryLimitChange={onMemoryLimitChange} managementSection={section} />,
    ))
  }

  it('评测分区不读取 Hack 设置，进入贡献分区仅挂载一次并保留切换前的修改', async () => {
    await showSection('judge')
    expect(getProblemHackConfig).not.toHaveBeenCalled()
    await showSection('contributions')
    expect(getProblemHackConfig).toHaveBeenCalledTimes(1)
    expect(host.querySelectorAll('[aria-label="Hack 设置"]')).toHaveLength(1)
    await act(async () => toggle().click())
    await showSection('judge')
    expect(toggle().closest('[hidden]')).not.toBeNull()
    await showSection('contributions')
    expect(toggle().checked).toBe(false)
    await click('取消')
    expect(toggle().checked).toBe(true)
    expect(saveProblemHackConfig).not.toHaveBeenCalled()
  })

  it('排队后锁定重复保存，查询失败可重试，核对成功不覆盖后续编辑', async () => {
    vi.mocked(saveProblemJudgeSettings).mockResolvedValue({
      ok: true, status: 200, data: {
        ...judgeSettings, id: 42,
        mutation: { status: 'queued', operationId: 'original', message: '排队中', expectedFencingToken: 2 },
      },
    })
    vi.mocked(getProblemTestSetWriter).mockRejectedValueOnce(new Error('offline')).mockResolvedValue({
      id: 'original', problemId: 42, slot: 'STABLE', sourceType: 'admin_edit', status: 'SUCCEEDED',
      requestedAt: judgeSettings.updatedAt, startedAt: null, finishedAt: null, errorCode: null, errorMessage: null,
    })
    await showSection('judge')
    await showSection('judge', '2300')
    await click('保存评测配置')
    const save = [...host.querySelectorAll('button')].find(item => item.textContent === '保存评测配置')!
    expect(save.disabled).toBe(true)
    await click('保存评测配置')
    await click('查看更新状态')
    expect(save.disabled).toBe(true)
    expect(host.textContent).toContain('暂时无法查看更新状态')
    await showSection('judge', '3500')
    vi.mocked(getProblemJudgeSettings).mockResolvedValue({ ...judgeSettings, expectedFencingToken: 3, timeLimit: 2300 })
    await click('查看更新状态')
    expect(getProblemTestSetWriter).toHaveBeenLastCalledWith('42', 'original')
    expect(saveProblemJudgeSettings).toHaveBeenCalledTimes(1)
    expect(host.textContent).toContain('后续修改尚未保存')
    expect(host.querySelector<HTMLInputElement>('input[type=number]')?.value).toBe('3500')
    expect(save.disabled).toBe(false)
  })

  it('响应丢失但已写入时，仅核对原保存结果', async () => {
    await pendingSave()
    vi.mocked(getProblemHackConfig).mockResolvedValue({ ...original, revision: 3, enabled: false })
    await click('核对保存结果')
    expect(host.textContent).toContain('Hack 设置已保存')
    expect(toggle().checked).toBe(false)
    expect(toggle().disabled).toBe(false)
    expect(saveProblemHackConfig).toHaveBeenCalledTimes(1)
  })

  it.each([[2, '尚未读到本次保存'], [4, '服务器上的设置已更新']] as const)(
    '服务器修订为 %i 时保留草稿，确认放弃后才采用最新结果',
    async (revision, hint) => {
      await pendingSave()
      vi.mocked(getProblemHackConfig).mockResolvedValue({ ...original, revision })
      await click('核对保存结果')
      expect(host.textContent).toContain(hint)
      await click('放弃未保存的修改并载入最新设置')
      await click('取消')
      expect(toggle().checked).toBe(false)
      expect(document.activeElement?.textContent).toBe('放弃未保存的修改并载入最新设置')
      await click('放弃未保存的修改并载入最新设置')
      vi.mocked(getProblemHackConfig).mockRejectedValueOnce(new Error('offline'))
      await click('放弃修改并载入')
      expect(toggle().checked).toBe(false)
      expect(host.textContent).toContain('未保存的修改已保留')
      await click('放弃未保存的修改并载入最新设置')
      await click('放弃修改并载入')
      expect(toggle().checked).toBe(true)
      expect(toggle().disabled).toBe(false)
      expect(saveProblemHackConfig).toHaveBeenCalledTimes(1)
    },
  )

  it('使用服务端总数，键盘切到 Hack 后可翻到第 51 条', async () => {
    vi.mocked(listProblemHackAttempts).mockImplementation(async (_, { page = 1 }) => ({
      total: 51, page, pageSize: 50, acceptedCount: 1, canManage: true,
      attempts: Array.from({ length: page === 1 ? 50 : 1 }, (_, index) => ({
        id: (page - 1) * 50 + index + 1, problemId: '42', userId: 7, username: page === 1 ? '新记录' : '较早记录',
        contributionOrganizationId: null, contributionOrganizationName: null, affectedSubtaskIds: [],
        status: page === 1 ? 'rejected' : 'accepted', canonicalStatus: page === 1 ? null : 'promoted',
        inputMode: 'data', hackLanguage: 'cpp17', createdAt: '2026-12-10T00:00:00Z', updatedAt: '2026-12-10T00:00:00Z',
      })),
    }))
    await act(async () => root.render(<ProblemContributionAdminPanel problemId="42" active judgeMode="acm" problemType="standard" />))
    const tabs = host.querySelectorAll<HTMLButtonElement>('[role="tab"]')
    expect(tabs[1].textContent).toContain('51')
    expect(host.textContent).not.toContain('待更新记录')
    await act(async () => {
      tabs[0].focus()
      tabs[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    })
    expect(document.activeElement).toBe(tabs[1])
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="下一页"]')!.click())
    expect(listProblemHackAttempts).toHaveBeenLastCalledWith('42', { page: 2, pageSize: 50 })
    expect(host.textContent).toContain('较早记录')
    expect(host.textContent).toContain('等待更新')
    expect(tabs[1].textContent).toContain('51')
  })
})
