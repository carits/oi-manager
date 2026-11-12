import { describe, expect, it } from 'vitest'
import { LuoguAdapter } from '../src/oj-adapters/luogu'

describe('LuoguAdapter attachment normalization', () => {
  it('skips attachments without download links instead of throwing', () => {
    const adapter = new LuoguAdapter()
    const result = (adapter as any).buildOjProblem({
      pid: 'P9971',
      title: '测试题',
      content: { description: '题面内容' },
      attachments: [
        { filename: 'missing.pdf' },
        { filename: 'valid.pdf', downloadLink: '/file/valid.pdf' },
      ],
    }, 'P9971')

    expect(result.attachments).toEqual([{
      filename: 'valid.pdf',
      downloadLink: 'https://www.luogu.com.cn/file/valid.pdf',
    }])
    expect(result.description).toContain('题面内容')
  })
})
