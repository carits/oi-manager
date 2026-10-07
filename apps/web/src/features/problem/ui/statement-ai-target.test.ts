import { describe, expect, it } from 'vitest'
import type { ProblemStatementVersion } from '@oi-manager/contracts'
import { officialStatementAiId } from './statement-ai-target'

const version: ProblemStatementVersion = {
  id: 'en', key: 'canonical:en', name: 'Official English', language: 'en',
  format: 'markdown', isOfficial: true, visibility: 'public', content: 'English',
}
const statements = [{ id: 'zh', format: 'markdown' }, { id: 'en', format: 'markdown' }, { id: 'pdf', format: 'pdf' }]

describe('可见题面与 AI 目标', () => {
  it('切换官方题面后使用可见版本，不回到第一条记录', () => {
    expect(officialStatementAiId(version, statements)).toBe('en')
    expect(officialStatementAiId({ ...version, id: 'zh', language: 'zh' }, statements)).toBe('zh')
  })
  it.each([
    null,
    { ...version, isOfficial: false, isMine: true },
    { ...version, isOfficial: false, isMine: false },
    { ...version, id: 'description' },
    { ...version, id: 'missing' },
    { ...version, id: 'pdf', format: 'pdf' as const },
  ])('未载入、个人、公开、兜底、失效和 PDF 版本不猜测官方目标: %j', visible => {
    expect(officialStatementAiId(visible, statements)).toBeNull()
  })
})
