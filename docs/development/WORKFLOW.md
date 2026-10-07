---
status: current
audience: development
last_verified: 2026-10-07
source_of_truth: AGENTS.md, package.json and workspace package manifests
---

# 开发工作流

## 开发分支收口（待整体验收）

本次题目管理验收补充：服务端 vitest.pure.config.ts 纳入完全模拟的本地评测就绪与 AI 原请求恢复测试，不加载数据库初始化；这类测试不能代替隔离数据库接口或浏览器验收。用户要求整体编码后集中测试时，先完成代码与测试编写，再一次性执行门禁并记录真实证据。

类型债务检查通过 TypeScript 语法树统计显式 `any` 类型；HTML 的合法 `step="any"`、字符串和注释不计为类型债务。对应回归检查使用 `node --test scripts/lib/type-any-tokens.test.mjs`，不得通过增加白名单或修改 HTML 小数输入语义绕过检查。

## 工作树依赖来源

每个工作树必须在自身目录执行 `pnpm install --frozen-lockfile`，允许复用包缓存，但禁止将根目录或应用的 `node_modules` 指向另一工作树。Contract、Shared 的 workspace 链接必须落在当前工作树；Server 的类型与运行时使用本树编译产物，Web 与 Vitest 的源码别名也必须指向本树。

`pnpm workspace:check` 校验依赖目录与 workspace 链接，Server/Web 构建前执行该校验。发现旧包来源时修复依赖拓扑，不允许以反复重建掩盖跨树解析。应用源码、依赖或构建配置改变后候选失效；只有这些输入未变时才能复用同一候选。

## 根命令

| 命令 | 用途 |
|------|------|
| `pnpm dev` | 构建 Shared、生成 Prisma Client、检查 `3001/3002`，启动内部 HMR、Server 和 Judge |
| `pnpm dev:dirty` | 生成 Prisma Client、检查 `3001/3002`，不重建 Shared，直接启动工作区 |
| `pnpm preview:build` | 生成供公网检查的优化 Web 构建 |
| `pnpm preview:start` | 由独立 PID 启动 `3000` 优化预览 |
| `pnpm preview:health` | 检查优化预览健康状态 |
| `pnpm run restart` | 重启开发服务 |
| `pnpm stop` | 停止开发服务 |

| `pnpm build` | 构建 Shared、生成 Prisma Client，再构建 Server、Web、Judge |
| `pnpm test` | 依次运行 Server、Web、Judge Vitest |
| `pnpm test:ui:smoke` | Chromium/Firefox UI 冒烟 |
| `pnpm test:ui` | 全量 Playwright |
| `pnpm docs:impact-check -- --base origin/main --head HEAD` | 按代码变化检查领域唯一归属文档；本地未提交变化也会纳入 |
| `pnpm docs:check` | 文档、路由、模型、API、架构和鉴权清单完整检查 |
| `pnpm routes:audit` | 扫描前端跳转表达式并阻断已知不存在路径、缺失动态标识 |
| `pnpm problems:markdown -- --env-file <服务器环境文件>` | 仅审计 Carits 题面/题解格式；受控写入规则见题目领域文档 |
| `pnpm test:problem-markdown` | 验证题目 Markdown 格式化的语义与幂等性 |
| `pnpm ui:state-check` | 拒绝整页等待文案、mounted 门和页面级重复鉴权 |

## 修改流程

1. 根据计划修改的路径查询 `docs/documentation-ownership.json`，识别业务领域并先读取其 `primaryDoc`。
2. 定位页面、API、模型和角色边界，优先复用现有模块、组件、Hooks 和 Shared 类型。
3. 后端先做认证、角色和资源归属校验，再执行业务写入；涉及多个模型的写操作使用 Prisma 事务。
4. 前端明确区分加载、错误、空数据和成功状态。
5. 根据风险补单元测试或 E2E，再运行受影响构建。
6. 检查最终 `git diff`：长期事实变化同步唯一归属文档；用户可见或契约变化更新 CHANGELOG；只有线上状态变化才更新 STATUS。
7. 没有长期影响时，在提交或 PR 中记录 `Documentation-Impact: none` 和具体 `Documentation-Reason`，不要为了过门禁改一句无意义文案。
8. 所有任务运行 `git diff --check` 和 `pnpm docs:impact-check -- --base <基线> --head HEAD`；按风险级别再运行完整 `pnpm docs:check`，然后才能提交、推送或部署。

涉及路由、按钮、菜单、通知、返回链接或工作区切换时，除构建外必须运行 `pnpm routes:audit`，并使用 E2E 固定身份实际点击受影响入口。不要通过 Prisma、SQL 或临时脚本直接修改默认数据库来制造验收数据；应补受权限保护的 API 和 API/E2E 测试。

## 实现方法

1. 改动既有接口、数据结构或行为前，先确认调用方、存量数据和发布流程是否要求兼容。需要兼容时才设计兼容窗口、迁移和回退；明确不需要兼容时可以直接切换，但不得自行删除已批准的迁移、备份或恢复路径。
2. 采用能够完整满足当前需求的最简单方案。先做出可以从入口走到结果、可以验证和回滚的最小闭环，再根据真实需求扩展；不要为尚未出现的场景增加抽象、配置或中间层。
3. 增加代码或依赖前，先检查项目已经安装的库、共享类型、领域服务和通用组件，并阅读其文档、类型或源码。成熟依赖能够明显降低复杂度或提高可靠性时优先采用，没有明确收益时不增加依赖。
4. 组件、模块和服务保持单一且可说明的职责。相关代码进入已有业务所有者，跨领域行为经过公开边界，不建立没有明确所有者的共享层。
5. 架构选择同时考虑当前闭环和后续维护：既不为了赶进度采用已知很快会推倒的方案，也不以长期性为名提前建设没有真实消费者的能力。
6. 设计前查看成熟产品和主流工程如何解决同类问题，结合当前业务、权限、数据和运维条件取舍；参考经过验证的模式，但不机械照搬。

## 风险分级完成门禁

所有任务都必须保证代码、测试、活动文档和对外报告互相一致，但验证与记录成本按风险分级，
不再把完整文档门禁强加给每个局部改动。

| 级别 | 适用范围 | 必须记录 | 必须验证 |
|---|---|---|---|
| 1：局部实现 | CSS/UI、小缺陷、内部重构、测试补充；不改变公开契约、权限、Schema、部署流程或运行状态 | 只有既有活动文档会失真时才更新；不强制 CHANGELOG、STATUS 或 last_verified | 受影响测试/构建和 `git diff --check`；视觉、路由或交互按对应专项门禁验证 |
| 2：行为与契约 | API/Runtime Contract、用户可见行为、权限/隐私规则、运维命令语义 | 归属文档与 `docs/CHANGELOG.md`；只刷新实际改动或复核文档的 last_verified | 模块测试、类型/构建和定向 API/浏览器验证；触及路由、模型、API 或架构库存时运行 `pnpm docs:check` |
| 3：架构、数据与发布 | 架构边界、Prisma/数据迁移、安全边界、部署回滚、生产状态、跨系统变更 | 归属文档与 CHANGELOG；当前能力、限制、拓扑、验证或 rollout 变化时更新 STATUS | `pnpm docs:check`、相关架构/迁移检查、按爆炸半径执行广泛测试或 E2E；部署时验证并记录真实运行证据 |

共同规则：

1. 代码、配置、测试和活动文档描述必须一致；任务使既有文档失真时，无论级别都必须更新。
2. 一个长期事实只有一个 `primaryDoc`；其他文档只能链接，不得复制形成第二份 current。归属以 `docs/documentation-ownership.json` 为准。
3. 排查未形成长期项目事实时无需制造文档记录；形成长期事实时写入唯一归属文档。无影响必须留下可审计原因。
4. 每个代码任务都运行 `docs:impact-check`；该门禁失败时不得宣布完成。二级和三级任务继续运行完整 `docs:check`。
5. `docs/architecture-progress.json` 只由生成脚本维护，禁止手工改数字。
6. 未执行或失败的验证必须如实标明；未发生的推送、合并、部署或上线不能写成完成。
7. 敏感值不得进入文档、日志样例、变更记录或测试证据。

架构工作开始前读取 `docs/architecture-progress.json` 的显式退出条件。旧传输调用必须为零，
有意保留的原始传输必须登记；功能模块内部传输是观察指标，不要求归零。优先处理真实的
边界违规或兼容不变量，不得只为降低调用数增加空包装层。比赛运行时和评测兼容计数仍是
真实未完成迁移，只能在业务迁移与证据齐备后清零。

任务结果不能只存在于聊天、提交信息、终端输出或个人笔记中。根目录 `AGENTS.md`
将本节作为项目级执行约束。

## 代码组织

- 测试数据文件角色与唯一配对的共享契约位于 `packages/contracts/src/problem-testdata-pairs.ts`，归属题目领域文档；前后端使用同一规则，不得各自重复猜测输入/答案角色。
- 新业务优先进入现有 `apps/server/src/modules/<domain>`，避免继续扩张单文件路由。
- `routes/` 只允许请求解析、DTO 校验、认证上下文、application service 调用和响应映射；禁止新增 Prisma、事务、文件操作、Judge 操作、状态转换或业务权限判断。
- 核心状态只能通过 domain transition 函数修改；禁止在 route 或无状态机保护的 service 中直接写状态字符串。
- 领域重构先确认兼容要求。需要连续兼容时采用“扩展 → 双写 → 切换写入 → 切换读取 → 清理”；明确不保留兼容时按已批准的直接迁移方案执行，但仍要保留适当的备份、验证和回退条件。
- 页面只负责组合和交互；跨角色业务 UI 放在 `apps/web/src/components`。
- 跨领域但语义稳定的业务展示层必须有明确消费者与文档归属；比赛和训练核心内容共同使用 `apps/web/src/features/activity-content`，领域模块只保留 DTO、权限和命令适配，不复制第二套呈现实现。
- 数据获取优先使用 `hooks/data`，特殊调用使用 `apiClient`。
- JWT、角色和跨应用 DTO 在 `packages/shared/src` 定义。
- Prisma Schema 是数据库字段与关系的唯一事实来源。

根目录 `pnpm dev`、`pnpm dev:dirty` 和 `pnpm build` 都会在 Server 启动或编译前执行
`prisma generate`；直接执行 `pnpm --filter server build` 时，Server 的 `prebuild` 也会
构建 Shared 并生成 Prisma Client。因此干净检出和 Schema 更新后无需依赖旧工作树中的
生成产物。

## 隔离测试的工作区契约

Server Vitest 显式解析本工作树的 contracts 源入口，避免复用依赖目录时读取另一工作树的旧生成契约。
运行应用和类型检查仍先构建当前工作树的 contracts；测试与运行必须使用同一基线，不能把字段被旧包
裁剪产生的失败误认为业务权限错误，也不能修改正在部署的包来让分支测试通过。

## 数据库变化

共享开发、预览和正式环境只使用版本化 Prisma migration；先确认 DATABASE_URL 的数据库和 schema，再执行 pnpm --filter server exec prisma migrate deploy。一次性数据修复只能通过仓库内受控离线任务，不得用浏览器接口或临时 SQL 写入。临时本地实验如需 prisma db push，必须使用独立 disposable 数据库，不能把该命令写进发布流程。测试只能使用 test 或 e2e schema。

历史 migration 及其校验和不可修改。新增迁移必须同时验证全新空库与最新正式备份恢复库，二者规范结构签名一致后才允许部署。生产迁移前必须生成并校验备份。

## 版本控制

- 不提交 `.env`、运行时上传、Playwright 输出、截图和真实平台凭据。
- 统一使用根目录 `pnpm-lock.yaml`。
- 不提交 Shared 源目录中的生成 JS/DTS。
- 文档移动使用 `git mv`，同时更新仓库内引用。
