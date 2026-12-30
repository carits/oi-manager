import { readFileSync } from 'node:fs'
import path from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ProblemAttachments } from './ProblemAttachments'
import { ProblemContentVersions } from './ProblemContentVersions'
import { ProblemVisibilityControl } from './ProblemVisibilityControl'
import { ProblemPublishingSettings } from './ProblemPublishingSettings'

vi.mock('@/components/ui/Toast', () => ({
  useToast: () => ({
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  }),
}))

describe('题目编辑模块子组件 UI/UX 契约', () => {
  it('题面与题解版本编辑器均提供独立的版本标签、编辑/预览切换与可见性状态', () => {
    const statementHtml = renderToStaticMarkup(
      <ProblemContentVersions
        kind="statement"
        mode="edit"
        problemId="42"
        items={[
          { format: 'markdown', language: 'zh', content: '# 题面\n$a+b$', fileUrl: null, isVisible: true },
          { format: 'markdown', language: 'en', content: '# Statement', fileUrl: null, isVisible: false },
        ]}
        onUpdate={vi.fn()}
        onRemove={vi.fn()}
        onAdd={vi.fn()}
        onUploadPdf={vi.fn()}
      />,
    )
    expect(statementHtml).toContain('中文 Markdown')
    expect(statementHtml).toContain('英文 Markdown')
    expect(statementHtml).toContain('（隐藏）')
    expect(statementHtml).toContain('切换题面编辑与预览')
    expect(statementHtml).toContain('删除版本')

    const solutionHtml = renderToStaticMarkup(
      <ProblemContentVersions
        kind="solution"
        mode="edit"
        problemId="42"
        items={[
          { format: 'markdown', language: 'zh', content: '使用二分求解。', fileUrl: null, isVisible: true },
        ]}
        onUpdate={vi.fn()}
        onRemove={vi.fn()}
        onAdd={vi.fn()}
        onUploadPdf={vi.fn()}
      />,
    )
    expect(solutionHtml).toContain('切换题解编辑与预览')
    expect(solutionHtml).toContain('中文 Markdown')
    expect(solutionHtml).toContain('对外可见')
  })

  it('空版本时展示一键添加入口，PDF 版本展示上传与错误重试状态', () => {
    const emptyHtml = renderToStaticMarkup(
      <ProblemContentVersions
        kind="statement"
        mode="edit"
        problemId="42"
        items={[]}
        onUpdate={vi.fn()}
        onRemove={vi.fn()}
        onAdd={vi.fn()}
        onUploadPdf={vi.fn()}
      />,
    )
    expect(emptyHtml).toContain('+ 中文 Markdown')
    expect(emptyHtml).toContain('+ 英文 Markdown')
    expect(emptyHtml).toContain('+ 上传 PDF')

    const pdfErrorHtml = renderToStaticMarkup(
      <ProblemContentVersions
        kind="solution"
        mode="edit"
        problemId="42"
        items={[{ format: 'pdf', language: null, content: null, fileUrl: '/api/files/1', isVisible: true }]}
        pdfError={{ index: 0, userMessage: '上传超时', file: new File(['%PDF'], 'sol.pdf', { type: 'application/pdf' }) }}
        onUpdate={vi.fn()}
        onRemove={vi.fn()}
        onAdd={vi.fn()}
        onUploadPdf={vi.fn()}
        onDownloadPdf={vi.fn()}
      />,
    )
    expect(pdfErrorHtml).toContain('PDF 已上传')
    expect(pdfErrorHtml).toContain('下载当前 PDF')
    expect(pdfErrorHtml).toContain('上传超时')
    expect(pdfErrorHtml).toContain('重试上传')
  })

  it('附件管理区分本地与远程附件，支持本地下载与上传失败重试', () => {
    const html = renderToStaticMarkup(
      <ProblemAttachments
        attachments={[{ id: 1, fileName: 'statement.zip', fileSize: 2048, fileUrl: '/api/files/10' }]}
        remoteAttachments={[{ filename: 'sample.in', downloadLink: 'https://oj.example/sample.in' }]}
        loading={false}
        uploading={false}
        uploadError={{ file: new File(['x'], 'big.zip'), userMessage: '文件超过 50MB 限制' }}
        downloadingFilename={null}
        onUpload={vi.fn()}
        onRetryUpload={vi.fn()}
        onDownloadLocal={vi.fn()}
        onDelete={vi.fn()}
        onDownloadRemote={vi.fn()}
      />,
    )
    expect(html).toContain('本地附件')
    expect(html).toContain('statement.zip')
    expect(html).toContain('2.0 KB')
    expect(html).toContain('下载')
    expect(html).toContain('远程 OJ 附件')
    expect(html).toContain('sample.in')
    expect(html).toContain('转存到本系统')
    expect(html).toContain('文件超过 50MB 限制')
    expect(html).toContain('重试上传')
    expect(html).not.toContain('📥')
  })

  it('已发布的私有平台题未通过质量检查时，公开选项不可用且显示原因', () => {
    const render = (blocked: boolean) => renderToStaticMarkup(
      <ProblemVisibilityControl problemId="10" libraryScope="platform" status="published"
        visibility="private" canManageVisibility publicSwitchBlocked={blocked} />,
    )
    expect(render(true)).toMatch(/<button[^>]+disabled[^>]*>[^<]*公开/)
    expect(render(true)).toContain('请先通过发布前质量检查')
    expect(render(false)).not.toContain('请先通过发布前质量检查')
    expect(render(false)).not.toMatch(/<button[^>]+disabled[^>]*>[^<]*公开/)
  })

  it('平台题内容区仅展示可见范围和发布入口，组织题及个人题保留公开与私有切换', () => {
    const platformHtml = renderToStaticMarkup(
      <ProblemPublishingSettings
        problemId="10"
        libraryScope="platform"
        showStatus={false}
        status="published"
        visibility="public"
        canManageVisibility
        onManagePublication={vi.fn()}
        bindings={[]}
        onStatusChange={vi.fn()}
        onRemove={vi.fn()}
        onAdd={vi.fn()}
      />,
    )
    expect(platformHtml).toContain('关联来源')
    expect(platformHtml).toContain('添加来源')
    expect(platformHtml).not.toContain('拉取')
    expect(platformHtml).not.toContain('不参与题号检索')
    expect(platformHtml).toContain('平台题库')
    expect(platformHtml).toContain('公开')
    expect(platformHtml).toContain('前往检查与发布')
    expect(platformHtml).not.toContain('切换平台题目可见范围')
    expect(platformHtml).not.toContain('仅授权使用')
    expect(platformHtml).not.toContain('当前设置')

    const schoolHtml = renderToStaticMarkup(
      <ProblemPublishingSettings
        problemId="11"
        libraryScope="organization"
        showStatus={false}
        status="published"
        visibility="private"
        canManageVisibility
        bindings={[]}
        onStatusChange={vi.fn()}
        onRemove={vi.fn()}
        onAdd={vi.fn()}
      />,
    )
    expect(schoolHtml).toContain('>组织内可见</button>')
    expect(schoolHtml).not.toContain('>公开</button>')
    expect(schoolHtml).toContain('私有')
    expect(schoolHtml).toContain('仅创建者及有管理权限的组织管理员可访问。')
    expect(schoolHtml).toContain('切换组织题目可见范围')
    expect(schoolHtml).not.toContain('关闭公开')
    expect(schoolHtml).not.toContain('组织内公开')
    expect(schoolHtml).not.toContain('当前设置')
    expect(schoolHtml).not.toContain('申请收录至平台题库')

    const readonlySchoolHtml = renderToStaticMarkup(
      <ProblemPublishingSettings
        problemId="11"
        libraryScope="organization"
        showStatus={false}
        status="published"
        visibility="private"
        canManageVisibility={false}
        bindings={[]}
        onStatusChange={vi.fn()}
        onRemove={vi.fn()}
        onAdd={vi.fn()}
      />,
    )
    expect(readonlySchoolHtml).toContain('私有')
    expect(readonlySchoolHtml).not.toContain('切换组织题目可见范围')

    const personalHtml = renderToStaticMarkup(
      <ProblemPublishingSettings
        problemId="12"
        libraryScope="personal"
        showStatus={false}
        status="active"
        visibility="public"
        canManageVisibility
        bindings={[]}
        onStatusChange={vi.fn()}
        onRemove={vi.fn()}
        onAdd={vi.fn()}
      />,
    )
    expect(personalHtml).toContain('公开')
    expect(personalHtml).toContain('私有')
    expect(personalHtml).toContain('切换个人题目可见范围')
    expect(personalHtml).not.toContain('仅自己可见')
    expect(personalHtml).not.toContain('当前设置')
    expect(personalHtml).not.toContain('前往申请平台收录')
  })

  it('切页隐藏约束：题目内容容器与全局 [hidden] 均显式隐藏，避免被 display:grid 覆盖', () => {
    const formCss = readFileSync(path.resolve(import.meta.dirname, 'ProblemForm.unified.module.css'), 'utf8')
    const globalsCss = readFileSync(path.resolve(import.meta.dirname, '../../../styles/globals.css'), 'utf8')
    expect(formCss).toMatch(/\.contentStack\[hidden\]\s*\{[^}]*display:\s*none/)
    expect(globalsCss).toMatch(/\[hidden\]\s*\{[^}]*display:\s*none\s*!important/)
  })
})
