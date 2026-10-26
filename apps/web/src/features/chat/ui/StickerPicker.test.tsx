import fs from 'node:fs'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ButtonProps } from '@/components/ui/Button'
import { StickerPicker, type ChatStickerPack } from './StickerPicker'

const controls = vi.hoisted(() => ({ close: vi.fn(), buttons: [] as ButtonProps[] }))
vi.mock('@/components/ui/OverlayPrimitives', async importOriginal => ({
  ...await importOriginal<typeof import('@/components/ui/OverlayPrimitives')>(),
  Popover: ({ trigger, children }: { trigger: ReactNode; children: ReactNode }) => <>{trigger}{children}</>,
  usePopoverClose: () => controls.close,
}))
vi.mock('@/components/ui/Button', async importOriginal => {
  const original = await importOriginal<typeof import('@/components/ui/Button')>()
  return { ...original, Button: (props: ButtonProps) => {
    controls.buttons.push(props)
    return <original.Button {...props} />
  } }
})

const sticker = { id: 11, label: '测试开心', assetUrl: '/happy.webp', posterUrl: '/happy.png', width: 256, height: 256, animated: true }
const packs: ChatStickerPack[] = [{ id: 1, key: 'test', name: '平台表情', version: 1, stickers: [sticker] }]
const render = (props: Partial<Parameters<typeof StickerPicker>[0]> = {}) => renderToStaticMarkup(<StickerPicker packs={packs} recentIds={[]} onSelect={async () => true} {...props} />)
const stickerButton = () => controls.buttons.find(button => button['aria-label'] === '发送表情：测试开心')!

beforeEach(() => { controls.buttons.length = 0; controls.close.mockClear() })

describe('表情选择器可读性与发送行为', () => {
  it('完整缩略图使用普通按钮，并显示中文标签、可访问名称和静态 poster', () => {
    const html = render()
    expect(stickerButton().iconOnly).toBeUndefined()
    expect(html).toContain('aria-label="发送表情：测试开心"')
    expect(html).toContain('title="测试开心"')
    expect(html).toMatch(/<span[^>]*>测试开心<\/span>/)
    expect(html).toContain('media="(prefers-reduced-motion: reduce)"')
    expect(html).toContain('srcSet="/happy.png"')
    expect(html).toContain('src="/happy.webp"')
    expect(html).toContain('alt=""')
  })

  it('桌面四列、窄屏三列，方形预览铺满且标签不会撑宽按钮', () => {
    const css = fs.readFileSync(new URL('./StickerPicker.module.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.grid\s*\{[^}]*grid-template-columns:\s*repeat\(4, minmax\(0, 1fr\)\)/)
    expect(css).toMatch(/@media\s*\(max-width:\s*420px\)\s*\{\s*\.grid\s*\{[^}]*repeat\(3, minmax\(0, 1fr\)\)/)
    expect(css).toMatch(/\.grid \.stickerButton\s*\{[^}]*width:\s*100%;[^}]*min-width:\s*0/)
    expect(css).toMatch(/\.preview\s*\{[^}]*width:\s*100%;[^}]*aspect-ratio:\s*1/)
    expect(css).toMatch(/\.preview img\s*\{[^}]*width:\s*100%;[^}]*height:\s*100%;[^}]*object-fit:\s*contain/)
    expect(css).toMatch(/\.label\s*\{[^}]*max-width:\s*100%;[^}]*text-overflow:\s*ellipsis/)
    expect(css).toMatch(/button\[aria-selected='true'\]\s*\{[^}]*color:\s*var\(--text-primary\);[^}]*background:\s*var\(--bg-muted\)/)
  })

  it('原样显示 API 包名，不在前端添加或剥除官方字样', () => {
    const html = render({ packs: [{ ...packs[0], name: 'API 官方原名' }] })
    expect(html).toMatch(/role="tab"[^>]*>API 官方原名<\/button>/)
  })

  it('成功后关闭，发送失败时保留选择器以便重试', async () => {
    const onSelect = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    render({ onSelect })
    const click = stickerButton().onClick!
    await click({} as Parameters<typeof click>[0])
    expect(onSelect).toHaveBeenLastCalledWith(sticker)
    expect(controls.close).not.toHaveBeenCalled()
    await click({} as Parameters<typeof click>[0])
    expect(controls.close).toHaveBeenCalledTimes(1)
  })

  it('发送期间禁用选择并显示状态，最近使用过滤无效身份', () => {
    const html = render({ sending: 11, recentIds: [999, 11] })
    expect(stickerButton().disabled).toBe(true)
    expect(html).toContain('发送中')
    expect(html).toMatch(/aria-selected="true"[^>]*>最近<\/button>/)
    expect(controls.buttons.filter(button => button['aria-label']?.startsWith('发送表情：'))).toHaveLength(1)
  })

  it('不可发送时禁用触发器，没有包时不显示入口', () => {
    expect(render({ disabled: true })).toMatch(/disabled=""[^>]*aria-label="选择表情"/)
    expect(render({ packs: [] })).toBe('')
  })
})
