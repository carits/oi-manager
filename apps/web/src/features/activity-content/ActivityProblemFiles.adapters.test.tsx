// @vitest-environment jsdom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ContestProblemFiles } from '../contest/ui/components/ContestProblemFiles'
import { TrainingProblemPanel } from '../training-session/ui/TrainingActivityContent'
import { getContestProblemAttachments } from '../contest/api/contestApi'
import { downloadTrainingProblemFile, getTrainingGroupContent, getTrainingProblemContent } from '../training-session/api/trainingSessionApi'
import { Button } from '@/components/ui/Button'

vi.mock('@/features/activity-content', async () => ({
  ActivityProblemFiles: (await import('./ActivityFileList')).ActivityProblemFiles,
  ActivityProblemReader: ({ title, actions }: { title: string; actions: ReactNode }) => <article>{title}<aside>{actions}</aside></article>,
  ActivitySolutionPanel: () => null,
}))
vi.mock('../contest/api/contestApi', () => ({ getContestProblemAttachments: vi.fn(), downloadContestAttachment: vi.fn() }))
vi.mock('../training-session/api/trainingSessionApi', () => ({
  getTrainingGroupContent: vi.fn(), getTrainingProblemContent: vi.fn(),
  downloadTrainingProblemFile: vi.fn(), trainingProblemFileUrl: vi.fn(),
}))
vi.mock('@/components/ui/Toast', () => ({ useToast: () => ({ error: vi.fn() }) }))
vi.mock('@/lib/download', () => ({ saveBlobDownload: vi.fn() }))
let host: HTMLDivElement
let root: Root
async function render(node: ReactNode) { await act(async () => { root.render(node); await Promise.resolve(); await Promise.resolve() }) }
beforeEach(() => {
  vi.clearAllMocks(); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals() })

describe('配套文件的活动适配', () => {
  it('比赛沿用单题附件接口，空文件隐藏，切题取消旧请求且不显示迟到文件', async () => {
    vi.mocked(getContestProblemAttachments).mockResolvedValueOnce([])
    await render(<ContestProblemFiles contestId="12" problemId="1" scopeKey="org:1" />)
    expect(host.textContent).toBe('')
    let resolveOld!: (files: Awaited<ReturnType<typeof getContestProblemAttachments>>) => void
    vi.mocked(getContestProblemAttachments).mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve }))
    await render(<ContestProblemFiles contestId="12" problemId="2" scopeKey="org:1" />)
    const signal = vi.mocked(getContestProblemAttachments).mock.calls.at(-1)![2]!
    vi.mocked(getContestProblemAttachments).mockResolvedValueOnce([])
    await render(<ContestProblemFiles contestId="12" problemId="3" scopeKey="org:1" />)
    expect(signal.aborted).toBe(true)
    await act(async () => { resolveOld([{ id: 'problem:1', fileName: '旧题文件.zip', fileSize: 15, fileUrl: '/api/private', uploadedBy: '1', uploadedAt: '2026-10-27T01:00:00Z' }]); await Promise.resolve() })
    expect(host.textContent).not.toContain('旧题文件')
  })
  it('训练切题复用同一个分组响应，文件只属于当前题且下载保留阶段和分组鉴权', async () => {
    const problem = (id: string, withFile: boolean) => ({
      stageId: '20', groupId: '30', sessionProblemId: id, orderIndex: Number(id) - 1,
      alias: null, title: `题目 ${id}`, source: { platform: 'carits', problemId: '1001' },
      limits: { timeMs: 1000, memoryMb: 256 }, statements: [], solutions: [], canViewSolutions: true,
      attachments: withFile ? [{ id: 'file:1', fileName: '配套样例.zip', fileSize: 1536, description: '额外样例', fileUrl: '/api/files/41/download' }] : [],
    })
    vi.mocked(getTrainingGroupContent).mockResolvedValueOnce({ stageId: '20', groupId: '30', items: [problem('1', true), problem('2', false)] })
    const panel = (selectedId: string) => <TrainingProblemPanel sessionId="12" stageId="20" groupId="30" selectedId={selectedId}
      onSelect={vi.fn()} difficultyValues={{}} actions={() => <><Button>AI</Button><Button>提交代码</Button></>} />
    await render(panel('1'))
    expect(host.textContent).toContain('配套样例.zip')
    expect(host.textContent).toContain('额外样例')
    expect(host.textContent).toContain('1.5 KB')
    expect(host.textContent!.indexOf('提交代码')).toBeLessThan(host.textContent!.indexOf('配套文件'))
    expect(host.textContent).not.toContain('file:1')
    vi.mocked(downloadTrainingProblemFile).mockResolvedValueOnce({ blob: new Blob(['sample']) })
    await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="下载 配套样例.zip"]')!.click(); await Promise.resolve() })
    expect(downloadTrainingProblemFile).toHaveBeenCalledWith('12', '41', { stageId: '20', groupId: '30', sessionProblemId: '1' })
    await render(panel('2'))
    expect(host.textContent).not.toContain('配套文件')
    expect(host.textContent).toContain('提交代码')
    expect(getTrainingGroupContent).toHaveBeenCalledTimes(1)
    expect(getTrainingProblemContent).not.toHaveBeenCalled()
  })
})
