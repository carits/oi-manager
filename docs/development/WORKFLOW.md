---
status: current
audience: development
last_verified: 2026-10-08
source_of_truth: AGENTS.md, package.json and workspace package manifests
---

# 开发工作流

## 协作规则入口

根目录 `AGENTS.md` 是唯一仓库协作入口；本文件承接执行方法，领域细节由文档归属表指向唯一主文档。
文档 CI 在运行 `docs:check` 前执行 `pnpm install --frozen-lockfile`。架构契约审计会从 Web 工作区
解析 TypeScript，不能在未安装工作区依赖的 GitHub Runner 上运行；依赖缺失是环境错误，不得通过
关闭架构门禁处理。
第一方目录规则只能通过适用范围内的 `AGENTS.md` 补充，不再维护第二份工具专属规则文件。

新增 Contract 时必须登记文档归属，并核对唯一领域主文档；不能因并行任务的文件进入 main 而漏登记。运维上报 Contract 归入 platform_system，配置地址与 Token 的主机应用证据仍须单独在 BOE 验证中记录。BOE 验证和其他服务器的结果分别记录，禁止跨环境复用数据库迁移、启动或发布成功证据。

文档路由前缀表登记 `chatStorageAdminRouter → /api/platform/chat-storage`，与组合根实际挂载保持一致；GET/PATCH 容量管理只归平台管理员，不把账号聊天权限当作管理权限。聊天容量迁移按空库安装和备份升级双路径演练，正文清理行为使用专用测试库，不在正式库制造超限消息。

组织品牌 Feature 的文档归属已登记到 `docs/documentation-ownership.json`，唯一领域主文档是 `docs/architecture/modules/ORGANIZATION.md`。新增入口或素材字段时，同时核对认证上下文、文件生命周期、API 契约和变更记录，不能只修改页面品牌图。

## 运行身份脚本归属

清单生成、可信清单安装、同 PID launcher 和定向测试归部署领域，已登记 documentation-ownership。修改时同步部署手册并执行 `node --test scripts/lib/runtime-identity.test.mjs`。Judge 同格式脚本在独立仓库验证。生产身份只读取启动时核验的实际制品，不能把磁盘 HEAD 或后来生成的文件当成运行身份。


## 开发分支收口（待整体验收）

本次题目管理验收补充：服务端 vitest.pure.config.ts 纳入完全模拟的本地评测就绪与 AI 原请求恢复测试，不加载数据库初始化；这类测试不能代替隔离数据库接口或浏览器验收。用户要求整体编码后集中测试时，先完成代码与测试编写，再一次性执行门禁并记录真实证据。

类型债务检查通过 TypeScript 语法树统计显式 `any` 类型；HTML 的合法 `step="any"`、字符串和注释不计为类型债务。对应回归检查使用 `node --test scripts/lib/type-any-tokens.test.mjs`，不得通过增加白名单或修改 HTML 小数输入语义绕过检查。

## 工作树依赖来源

活动资料的 Contract 登记在比赛领域文档归属中，独立比赛和训练资料 Router 均登记 `/api` 文档前缀并逐路由声明认证。附件权限回归使用 `apps/server/scripts/test-activity-materials.ts <可信环境文件>` 创建并清理专用隔离测试库；迁移另外执行空库安装和备份恢复升级对账，不在正式库运行测试初始化。

每个工作树必须在自身目录执行 `pnpm install --frozen-lockfile`，允许复用包缓存，但禁止将根目录或应用的 `node_modules` 指向另一工作树。Contract、Shared 的 workspace 链接必须落在当前工作树；Server 的类型与运行时使用本树编译产物，Web 与 Vitest 的源码别名也必须指向本树。

`pnpm workspace:check` 校验依赖目录与 workspace 链接，Server/Web 构建前执行该校验。发现旧包来源时修复依赖拓扑，不允许以反复重建掩盖跨树解析。应用源码、依赖或构建配置改变后候选失效；只有这些输入未变时才能复用同一候选。

## 根命令

Actions artifact 上传失败时，同一 `release-package` job 才可在已启用不可变发布的仓库中，将已验证的准确包发布为 GitHub Release 资产；此 job 独有 `contents:write`，回退失败仍使整个 job 失败。Release 资产使用独立来源证明和 ID，不复用 Actions artifact 身份。

Ops 制品 CI 的本地配合源码位于 `.github/workflows/ops-release.yml`；文档归属已登记。release-contracts/tests/package 是准确制品的三个固定门禁，不能用其它 workflow 的绿勾或跳过的 job 替代。release-tests 还须在独立空库执行冻结 Baseline 与后续迁移，并将数据库最终已应用迁移与仓库中按排序得到的最新迁移逐字核对；失败时不得生成可用生产制品。这些 job 只在 CI 中生成制品，不调用生产 SSH 或业务初始化。具体包布局、依赖和前置条件见 [部署文档](../operations/DEPLOYMENT.md#ops-准确制品-ci源码新增尚未运行)。

2026-10-18 起 release-tests 的 Server 定向集包含 `tests/ops-api-routes.test.ts`，核对注册路由模板、动态参数不进入快照，以及完整五分钟窗口的状态和延迟桶。逐路由生产快照仍需按[部署文档](../operations/DEPLOYMENT.md#api-逐路由只读快照2026-10-18)单独安装本机定时器，并从 Ops 中心回读；CI 通过不代表 timer 已在主机启用。

`release-contracts` 还运行 `scripts/tests/test_ops_main_service_identities.py`，验证固定服务身份采集器在进程重启、摘要不符或 cwd 越界时不会声称已加载版本。生产侧仍须单独核对 systemd 最小权限和 Agent 实际读取结果。

应用组合根通过 `routeRegistry.mount(app, ...)` 保留原 `app.use` 的中间件顺序；`audit-api-auth.mjs` 与 `audit-domain-boundaries.mjs` 同时识别这两个固定挂载形式。更换挂载形式时必须先证明 595 条路由的鉴权分类没有变化，再运行完整文档及架构门禁；静态审计不识别新形式时不能把受保护路由当作真实公开接口加入政策白名单。

| 命令 | 用途 |
|------|------|
| `pnpm dev` | 构建 Contracts/Shared、生成 Prisma Client、检查 `3001/3002`，启动主工作区内部 HMR 与 Server，不启动独立 Judge |
| `pnpm dev:dirty` | 生成 Prisma Client、检查 `3001/3002`，不重建 Shared，直接启动工作区 |
| `pnpm preview:build` | 生成供公网检查的优化 Web 构建 |
| `pnpm preview:start` | 由独立 PID 启动 `3000` 优化预览 |
| `pnpm preview:health` | 检查优化预览健康状态 |
| `pnpm run restart` | 重启开发服务 |
| `pnpm stop` | 停止开发服务 |

| `pnpm build` | 构建 Contracts/Shared、生成 Prisma Client，再构建 Server、Web，不构建独立 Judge |
| `pnpm test` | 依次运行协议包、Server、Web 测试，不运行独立 Judge 测试 |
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
6. 新交互或新架构缺少项目内参考时，再查看成熟产品和主流工程的做法；已有明确方案或现成能力时直接复用，不为局部修复重新进行产品调研或技术选型。

## 任务启动与范围固定

单点修复不强制新建计划文件。跨模块或长任务优先复用已有方案的实施记录；没有现成记录时，
使用一份工作树本地短记录，并遵守项目现有忽略规则，不把过程流水写入 `docs/STATUS.md`。
记录只需要包含：

```text
目标与必交付项：
明确不做项：
工作树 / 分支 / 起始提交：
允许写入的目录与资源：
验收路径 / 风险门禁 / 用户指定的验证节奏：
当前阶段：定位 | 实现 | 验证修复 | 待交付
已经完成：
剩余阻塞（编号、证据、最小修复、验证方式）：
后续非阻塞发现：
已有验证结果 / 对应输入与构建标识：
下一步：
```

该记录只用于恢复执行上下文，不能替代最终归属文档、变更记录或验收报告。只在阶段、阻塞或
验证结果变化时更新，不逐条抄写终端命令。

定位阶段读到目标入口、关键调用方、权限边界、相关数据不变量和测试入口即可转入实现。
扩大读取范围必须有与当前问题相关的证据；不默认扫描整仓或读取全部架构文档。

## 新发现的处理

| 分类 | 判定条件 | 处理 |
|---|---|---|
| 本次必修阻塞 | 当前承诺功能不能工作，或本次修改引入回归 | 纳入本轮，并记录具体失败路径 |
| 直接相关严重风险 | 当前改动路径存在越权、泄露、数据损坏、重复扣费等 | 做最小安全修复；无法安全完成时保持能力不可发布 |
| 非阻塞改进 | 不影响承诺行为的结构整理、全局统一或其他模块缺陷 | 记录但不顺手实现 |

与本轮无关的严重历史风险也应告知，但不自行扩大写入授权。必要门禁被历史问题阻塞时如实报告，
不得修改断言、基线或名单让结果变绿。用户已经要求的功能、必要安全约束和验收路径不能被重新
分类为后续优化；分批只是执行组织，不是缩减交付。

核心功能、约定测试覆盖和必要文档写齐后冻结功能范围，转入集中验证与修复，不继续追加非阻塞能力。

## 按事件触发验证

默认按变化事件安排验证；用户明确要求延后时暂停相应验证并保留待验收项。

| 变化事件 | 优先检查 | 此时不默认执行 |
|---|---|---|
| 调整公开 DTO 或 Runtime Contract | 当前工作树契约构建、生产同源解析的接口与消费方定向测试 | 全页面多视口 E2E |
| 一个业务闭环实现完成 | 相关模块类型检查、关键成功/失败/权限路径 | 全部工作区测试 |
| 纯 UI 或路由调整 | 相关组件和路由检查、候选构建上的真实点击 | 不相关 Server/Judge 全套 |
| 核心实现冻结为候选状态 | 按风险门禁集中运行所需构建、浏览器和回归 | 重新设计或无目标全仓扫描 |
| 只修改测试断言且应用输入未变 | 重跑受影响用例，可复用有效应用构建 | 无条件重建 Web |
| 应用源码、依赖或配置变化 | 使对应构建和相关验证失效，重建后复测 | 用旧构建证明新代码 |

“整体完成后再测试”期间不得运行改名后的测试。用户只禁止测试时，不把源码阅读和必要类型检查
自动归类为测试；用户同时禁止类型检查或构建时也应暂停。未执行项目必须标为待验收，不能宣称
已经可合并或可发布。

## 验证去重与有效性

以 `package.json` 和真实脚本执行路径为准，不凭命令名称推断覆盖。当前可以去重的关系为：

```text
docs:check
  └─ architecture:check
       ├─ architecture:progress:check
       └─ db:baseline:check

ui:state-check
  └─ ui-language-check
```

只有父命令实际运行到并通过对应步骤、步骤未被过滤或短路且相关输入未变时，才能复用子检查结果。
父命令失败不能把所有子检查一概写成通过。带 `--audit-coverage` 的文档检查不替代：

```bash
pnpm docs:impact-check -- --base <基线> --head HEAD
```

复用依据包括工作树、相关已提交/未提交/未跟踪输入、测试与配置、依赖锁文件、执行环境和生成产物。
仅凭 HEAD、分支名、文件修改时间或旧日志中的构建标识不能证明可复用。应用构建、运行进程、测试
脚本与 fixture 分别核对；复用 Web 构建不等于可以复用被测试污染的数据库。无法证明一致时重新验证。

## 环境错误优先处理

首次准备或切换工作树后确认：

- Contracts、Shared、Prisma 等运行时与类型解析来自目标工作树及对应产物。
- 依赖缓存可以复用，但另一活跃工作树的可变 workspace 包或构建输出不能作为当前事实源。
- Server、Web、测试进程的工作目录、端口、构建目录和测试存储属于当前任务环境。
- 数据库连接使用明确的 test/e2e 作用域；多工作树不得并行重置同一 schema。没有受支持的隔离资源时串行执行。

同一错误第二次出现且没有新证据时，停止原样重跑，先区分实现、契约、fixture、依赖解析、资源竞争
或基础设施问题。不能为掩盖旧包或环境错配而放宽类型、返回默认空配置或扩大白名单。共享资源上的
重型编译和写同一测试 schema 的套件串行调度；不得为启动自己的测试停止其他任务的服务。

## 有证据地结束

完成报告列出实际交付、未交付或未验证内容、验证命令与代码/构建的对应关系、阻塞和非阻塞发现，
以及真实的提交、推送和部署事实。验收主路径覆盖真实入口、加载、写入、结果确认及最重要的失败或
权限分支；测试和截图数量不能代替行为证明。

全部承诺和必要门禁满足后立即停止扩项并交付。门禁失败、用户暂停验证或环境阻塞时，可以交付
明确标注的未验收成果，但不能称整体完成、可合并或已上线。

## 风险分级完成门禁

所有任务都必须保证代码、测试、活动文档和对外报告互相一致，但验证与记录成本按风险分级，
不再把完整文档门禁强加给每个局部改动。

| 级别 | 适用范围 | 必须记录 | 必须验证 |
|---|---|---|---|
| 1：局部实现 | CSS/UI、小缺陷、内部重构、测试补充；不改变公开契约、权限、Schema、部署流程或运行状态 | 只有既有活动文档会失真时才更新；不强制 CHANGELOG、STATUS 或 last_verified | 受影响测试/构建和 `git diff --check`；视觉、路由或交互按对应专项门禁验证 |
| 2：行为与契约 | API/Runtime Contract、用户可见行为、权限/隐私规则、运维命令语义 | 归属文档与 `docs/CHANGELOG.md`；只刷新实际改动或复核文档的 last_verified | 模块测试、类型/构建、定向 API/浏览器验证及完整 `pnpm docs:check` |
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

正常业务创建、编辑和批量操作必须走受认证、授权与审计保护的业务 API；只读诊断允许使用获授权
的查询工具或只读脚本，但需明确环境和负载。一次性历史数据修复只走仓库登记的受控离线任务，
写明目标、阻塞条件、对账及恢复依据；不得借修复名义创建通用修库接口。测试一律不接收数据库凭据、不加载业务环境文件、不直连数据库。使用模拟仓储或调用隔离服务的业务 API。受控运维迁移与备份恢复使用独立运维身份，不得向测试进程传递连接。

自动标签存量纠正登记为 `automatic-problem-tags-v3`，默认只读预览，正式应用绑定预览摘要、数据库身份及已验证备份；具体范围、冲突停止、对账和恢复依据见[标签领域文档](../architecture/modules/PROBLEM_TAGS.md#自动依据失效与存量纠正)。

固定 Home 原始文件恢复和题目 19396 至 19405 的旧操作对账由题目领域维护。两个离线任务都默认只读预览，正式执行绑定数据库身份和预览摘要。原文件、已生效评分配置和既有操作记录保留，恢复依据见[题目领域文档](../architecture/modules/PROBLEMS_AND_OJ.md#固定评测节点数据就绪)。

| 操作类别 | 允许路径 | 不允许的做法 |
|---|---|---|
| 日常业务写入 | 受保护的领域 API | 临时 SQL、绕过权限与审计的脚本 |
| 只读核验 | 已授权的只读 API、查询或脚本 | 将只读排查升级为写入 |
| 一次性数据修复 | 已登记且可对账的受控离线任务 | 浏览器修库接口、未经核准的临时写库 |
| Schema 变更 | 新的版本化 migration | 改历史 migration、重置共享库 |
| 测试 fixture | 已验证隔离的测试入口 | 连接共享业务库、仅凭 schema 字符串放行 |

生产或共享环境严禁 `prisma migrate reset`、`prisma db push --force-reset`、`DROP DATABASE`、`TRUNCATE` 业务数据及删除持久卷。隔离测试的受控清理不是共享环境清理许可；具体运行和恢复步骤以运行手册为准。

历史 migration 及其校验和不可修改。新增迁移必须同时验证官方 baseline 初始化的全新空库与最新正式备份恢复库升级，二者规范结构签名一致后才允许部署。空库先执行 `pnpm db:bootstrap:check`，获准后执行 `pnpm db:bootstrap`；存量库禁止 bootstrap。历史 migration 全链重放的已知错误单独报告，不能用 baseline 通过掩盖，也不能修改断言或历史 SQL 绕过。生产迁移前必须生成并校验备份。安装边界见 [部署手册](../operations/DEPLOYMENT.md#数据库安装与历史迁移边界)。

## 版本控制

- 不提交 `.env`、运行时上传、Playwright 输出、截图和真实平台凭据。
- 统一使用根目录 `pnpm-lock.yaml`。
- 不提交 Shared 源目录中的生成 JS/DTS。
- 文档移动使用 `git mv`，同时更新仓库内引用。

## Judge 跨仓库协作

Judge Runtime、go-judge 与执行测试在 carits/oi-manager-judge 独立仓库；主仓库仅保留调度与 packages/judge-protocol。普通 pnpm build/test 不依赖执行仓库。协议变化同步唯一协议源码、版本、两端定向测试和架构文档；发布包后才更新 Judge 精确依赖与锁文件，不用重复构建掩盖另一工作树包解析。执行器联调显式配置 JUDGE_ROOT，部署、回滚分别记录两边提交及协议版本。

BOE 协同发布脚本及验收、清理助手由部署运维文档维护。发布记录同时固定主应用与 Judge 的提交，先校验协议制品，再验收各服务的当前进程。Windows 开发环境运行脚本语法及纯逻辑测试，Linux 环境验证 systemd 发布辅助脚本、路径引用和失败恢复。部署入口、演练与清理边界见[BOE 协同发布](../operations/DEPLOYMENT.md#boe-协同发布)。

协议包仅通过手动发布工作流或 `judge-protocol-v<版本>` 标签发布，标签必须匹配 package.json 的版本；普通业务提交不触发发布，已发布包版本不得覆盖。私有包读取权限独立于仓库 SSH 权限。

主平台监控与事故取证脚本归属部署域，读取独立 Judge 的遥测而不管理其执行代码；运行目录或快照契约变化必须同步部署手册与两端读写路径。

浏览器与普通业务/E2E 的 Bearer/JWT 兼容入口继续禁止。唯一机器控制面例外为 `apps/server/src/modules/judge/transport/judge-dataset.routes.ts` 的 `GET /api/judge/datasets/current`：仅使用 `Authorization: Bearer <JUDGE_TOKEN>` 与 `X-OI-Judge-ID`，校验服务密钥、节点身份、enabled 与复制能力，不接受用户 JWT，不供浏览器调用。审计只能固定到该文件和机器路由校验，不能扩大成目录白名单、通用 Bearer 入口或放宽浏览器禁令；具体接口见 [API 参考](../reference/api/README.md)。

### V2 有界交付

开发树 `/data/oi-manager-training-contest-unification` 与 `/data/oi-manager-judge-replica-v2` 分别维护实现和依赖；正式目录及实际同机部署证据见部署手册。协议 `2.0.0` 已由 workflow `37671020757` 发布并以真实 registry 安装，Judge `1.1.0` 固定精确依赖与 integrity。最终 Server 构建、23 项定向单测、6 项真实 PostgreSQL 集成，Judge 构建、98 项测试、10 项节点运维均通过；隔离测试不消费正式队列，构建串行执行。

新 Dataset Placement 方案的讨论不自动授权改模型或机械改名；已有 Replica 表承载 placement。默认规划一个选定目标、比赛每题一可用 READY，具体契约只维护在 Judge primaryDoc。模板拆分 P2 不在本轮范围。

正式范围仅 `47.99.222.76` 同机的 split + metadata 与 optional replica 能力；因同机不复制数据保持 `legacy_local`，不是以当前空间不足作为理由，现有数据不搬迁。代码通过与生产部署、replicated 启用、跨云验收是不同证据。不得降低空间阈值强行启用，也不重评历史。此次已获准合并与同机部署，STATUS 已按真实证据更新；后续文档单独提交不重建或重启未变化的应用源码。

### Ops 运行身份协作分支（待统一验收）

按当前拆分基线 11d3ae9c 建立 codex/ops-split-runtime-contracts；原旧 monorepo 工作树与未提交内容保留，不直接复制旧 Judge 目录。新增运行身份接口/契约的归属登记在 platform_system，唯一主文档为 SYSTEM_OVERVIEW，部署准备仅链接和记录操作边界。新增 Server pure 用例及 Web 入口用例没有依赖正式数据库。

用户要求先写完再统一测试，本批不运行 architecture:progress、类型检查、构建、测试或其它门禁。生成的 architecture-progress.json 原样保留，不手工改数字；统一验证阶段生成当前库存并执行 docs:impact-check、docs:check、架构/语言与相关运行测试后才能宣称可提交、合并或发布。原历史部署与测试不覆盖本批源码。
Documentation CI 必须在运行 `docs:check` 前按锁文件安装工作区依赖；该检查会读取 Web 的 TypeScript 包，
仅安装 pnpm 本身不能替代依赖安装。

通用数据库回归必须同时声明专用 `TEST_DATABASE_URL` 与独立核对的 `TEST_DATABASE_IDENTITY`，连接后再次校验实际库、账号和 schema，再执行初始化或清理；不得默认复用共享业务库。CI 服务先创建专用 `oi_manager_ci` 数据库，浏览器 E2E 自己的数据库与 Server 测试目标分开。测试文件目录按目标隔离，具体守卫与用法见[测试规范](TESTING.md)。
Ops 与 Judge 的本机维护契约归属 `judge_submission`，详见 `docs/architecture/JUDGE_AND_SUBMISSIONS.md`；
新增契约文件须同步更新 `docs/documentation-ownership.json` 并运行文档影响检查。

### 标签域交付检查（2026-10-25）

题目标签管理、教学上下文及其 Contract、脚本均登记为 problem 归属；修改训练展示还需同步 TRAININGS 主文档。静态路由清单、API 前缀映射与接口参考必须同时登记新入口，不能通过豁免文档门禁掩盖遗漏。字典与试点初始化只调用受鉴权 API；已获授权的规则自动生成直接生效，明确记录自动评价，不冒充人工审核。普通候选和旧题解导入仍沿用审核规则。真实 PostgreSQL 验收使用独立 e2e schema，并在清理前再次确认作用域；服务端与前端重型构建串行执行。

## 难度体系交付记录

难度 Contract 与审计/迁移演练脚本归属题目领域，唯一行为入口仍为 PROBLEMS_AND_OJ。功能测试通过不能代替50道代表题双人独立校准；标准必须保留 DRAFT，直到校准、分歧处理和各档正反例证据齐全。不以自动建议、测试夹具或管理员重复提交伪造人工校准。

### 路由与模型索引核验补充

贡献授权路由归入 /api/problems，个人主页概览归入 /api/users；路由前缀、数据库模型索引和 API 表须同步登记真实实现。个人主页概览的可选认证只用于读取服务端隐私门禁允许的公开字段，公开端点清单记录此既有边界，不替代隐私检查，也不授予授权写入能力。

### 训练文件引用受控纠正的文档归属

`training-file-resource-ids` 的离线入口、纯转换库、单元测试和隔离 PostgreSQL 演练脚本统一登记在 training 归属，唯一行为文档为 TRAININGS。新增生产写入任务必须同步登记预览、数据库身份、备份、停写、冲突拒绝和对账规则；代码部署与存量应用分别出具回执。映射可解析不代表物理文件存在，物理文件缺失须单独记录并核实备份，不允许以修改数据库编号代替文件恢复。

## 验证跨题库交付

跨库变更在隔离 PostgreSQL 覆盖源版本变化、接收、额度竞争、撤权、资产校验、最终事务及重复执行。浏览器覆盖接收方确认与任务恢复。固定 Judge 的真实执行结果需关联目标题和任务编号。跨物理机和备份恢复单独记录证据，部署放量以两项演练结果为准。
