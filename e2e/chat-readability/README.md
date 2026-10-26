# 聊天表情可读性浏览器专项

使用真实 `StickerPicker`、`ChatWorkspace`、`ChatProvider` 和 SSE 客户端，以轻量 esbuild harness 验证界面与异步刷新行为。API 数据和 SSE 服务均由本目录的内存夹具提供，不连接数据库或生产服务，不需要完整 Web 构建。

## 环境与未提交夹具

需要仓库依赖已安装、Node.js、pnpm 和 Playwright Chromium 可用。`server.mjs` 按 `Web → Vitest → Vite` 的依赖链解析 esbuild，不要求新增全局 esbuild。缺少 Chromium 时可在准备环境阶段运行 `pnpm exec playwright install chromium`。

以下两个文件必须自行准备在**工作树根目录**的 `test-results/chat-readability/fixtures/`，不是本目录的 `test-results/`。它们属于未提交、被 Git 忽略的本地验收夹具，不随源码分发：

| 文件 | 本次验收来源 | 用途 |
| --- | --- | --- |
| `fox-001.webp` | 用户提供的 `E:/表情/Carits小狐官方表情包-发布版-20261026/fox-001.webp`，原图为 512×512 | 验证真实表情解码、缩略图尺寸与布局，不使用占位图 |
| `chinese.ttf` | 验收机器已有的 `C:/Windows/Fonts/simhei.ttf`，复制后重命名 | 仅用于测试浏览器显示中文，避免缺字方框；不作为应用字体发布 |

其他机器可使用自行合法取得、包含测试所需中文字形且浏览器可加载的 TTF 字体，并命名为 `chinese.ttf`。图片和字体均须遵守各自授权，不要提交或随制品分发。

本次目标服务器上的准备示例：

```bash
cd /data/oi-manager/chat-sticker-readability-20261026
mkdir -p test-results/chat-readability/fixtures
```

从持有原始夹具的 Windows 机器复制：

```powershell
scp -i "$env:USERPROFILE/.ssh/id_ed25519" "E:/表情/Carits小狐官方表情包-发布版-20261026/fox-001.webp" "root@120.48.150.34:/data/oi-manager/chat-sticker-readability-20261026/test-results/chat-readability/fixtures/fox-001.webp"
scp -i "$env:USERPROFILE/.ssh/id_ed25519" "C:/Windows/Fonts/simhei.ttf" "root@120.48.150.34:/data/oi-manager/chat-sticker-readability-20261026/test-results/chat-readability/fixtures/chinese.ttf"
```

`fixtures.ts` 使用正式发布 v2 的包名 `Carits 小狐`，80 个布局项复用这张真实图片；该夹具不代表已覆盖全部 80 张正式素材。

## 重跑

在工作树根目录执行，确保回环端口 `3197` 空闲：

```bash
pnpm exec playwright test --config=e2e/chat-readability/playwright.config.ts
```

只验表情选择器：

```bash
pnpm exec playwright test --config=e2e/chat-readability/playwright.config.ts picker.spec.ts
```

配置使用单 worker，自动启动和停止 `127.0.0.1:3197` 的隔离 harness。不要改用仓库根 Playwright 配置或 `test:ui:prepare`；它们不是本专项入口，可能启动完整构建或数据库准备。

Chromium 视口为桌面 1440×900、手机 390×844。现有完整 harness 共 12 条用例，覆盖桌面四列/手机三列、缩略图宽度至少 90px/80px、中文名称、内部滚动、弹层及页面无横溢、发送后关闭、Escape、归档 UI 移除，以及真实 SSE 清理/重同步后的旧响应隔离与草稿保留。

## 证据输出

所有产物位于**工作树根目录**下，均不应提交：

- `test-results/chat-readability/screenshots/`：选择器、工作台弹层、操作菜单及清理后状态的桌面/手机截图。
- `test-results/chat-readability/results.json`：Playwright 结果；`thumbnail-metrics` 附件保存本次实际缩略图尺寸。
- `test-results/chat-readability/browser/`：失败截图和 Trace。
- `test-results/chat-readability/site/`：临时 esbuild 输出。

截图使用 `fullPage`，因此 PNG 高度可能超过配置的视口高度。`size-report.json` 是本次验收从现有结果另行整理的尺寸报告，不由标准重跑命令自动更新；重跑后以新 `results.json` 中的尺寸附件为准。带 `-before` 的截图是修复前留档，不是最终验收图。

本专项证明真实组件在隔离夹具下的视觉和刷新行为，不替代正式 API、账号授权、隔离数据库或生产端到端验证。
