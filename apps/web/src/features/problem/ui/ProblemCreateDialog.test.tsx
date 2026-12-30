import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { ProblemCreateDialog } from './ProblemCreateDialog'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }))
vi.mock('@/components/ui/Dialogs', () => ({
  FormDialog: ({ children }: { children: ReactNode }) => <form>{children}</form>,
}))

it.each(['/personal', '/org/42', '/platform-admin'])('%s 新建题目只填写名称', prefix => {
  const html = renderToStaticMarkup(<ProblemCreateDialog prefix={prefix} onClose={vi.fn()} />)
  expect(html).toContain('请输入题目名称')
  expect(html.match(/<input\b/g)).toHaveLength(1)
  expect(html).not.toMatch(/<select|题号|来源平台|HDU|POJ/)
})
