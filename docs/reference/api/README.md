---
status: reference
audience: development, testing
last_verified: 2026-10-24
source_of_truth: apps/server/src/modules, packages/contracts/src, scripts/generate-architecture-inventory.mjs
---

## 监护关系与受限家长概览

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/guardian/links` | 当前账号的监护关系与状态 |
| `GET` | `/api/guardian/organization-links` | 组织管理者查看组织内监护关系 |
| `POST` | `/api/guardian/links` | 申请或创建监护关系 |
| `PATCH` | `/api/guardian/links/:id` | 通过、拒绝或撤销监护关系 |
| `GET` | `/api/guardian/links/:id/overview` | 受限孩子的学习概览，不返回代码、私信和敏感资料 |

## 组织学员管理接口

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/organizations/:organizationId/members/students/:profileId/detail` | 按当前组织与教练归属读取学员档案、标签、备注及教练归属历史 |
| `GET` | `/api/organizations/:organizationId/members/learners/:membershipId/detail` | 按成员编号读取学员独立档案页所需资料；继续执行组织权限与教练归属校验 |
| `GET` | `/api/organizations/:organizationId/members/:membershipId/transfer-permissions` | 组织负责人查看本组织成员的题库接收与迁出权限 |
| `PUT` | `/api/organizations/:organizationId/members/:membershipId/transfer-permissions` | 分别授予或撤销两项权限，核对成员与版本并记录操作 |
| `POST` | `/api/organizations/:organizationId/members/students/import/preview` | 预览已有平台账号的批量导入，逐行返回可加入、已存在、需邀请或冲突 |
| `POST` | `/api/organizations/:organizationId/members/students/import/confirm` | 在组织事务锁内确认导入；不创建未知账号、不覆盖已有成员 |
| `POST` | `/api/organizations/:organizationId/members/students/:profileId/restore` | 恢复原学员 Membership 与资料，写入组织审计 |
| `GET` | `/api/organizations/:organizationId/members/learners/:membershipId/coaches` | 读取学员当前及历史教练归属 |
| `POST` | `/api/organizations/:organizationId/members/learners/:membershipId/coaches` | 添加主教练或协作教练，使用版本并发控制 |
| `DELETE` | `/api/organizations/:organizationId/members/learners/:membershipId/coaches/:assignmentId` | 填写原因结束教练归属 |
| `POST` | `/api/problem-selection/readiness` | 按题目选择场景批量检查 Stable 题目就绪状态，最多 100 道题 |
| `POST` | `/api/problem-lists/:id/assignment-preflight` | 组织题单创建作业前只读预检，逐题返回阻断原因 |
| `GET` | `/api/assignments/:id/progress/export` | 按组织权限导出 UTF-8 BOM 中文作业进度 CSV |
| `GET` | `/api/assignments/:id/submission-activity` | 只读聚合本人或管理范围内待评测和待投影数量，不返回源码 |
| `GET` | `/api/assignments/:id/problems/:assignmentProblemId/languages` | 原资源权限内题目与当前连接节点的可用语言交集 |


## 题库定向协作与教学设置

| 方法 | 路径 | 权限及行为 |
|---|---|---|
| `GET` | `/api/problems/:id/contributor-grants/target` | 题目维护者精确查找有效授权账号，不返回联系方式 |
| `POST` | `/api/contextual-learning-tags/teaching-settings` | 实际内容编辑者设置或移除 L，用原编辑基准和幂等键保护 |
| `GET` | `/api/problems/contributor-grants/mine` | 当前仍可访问的本人授权，含定向草稿 |
| `GET` | `/api/problems/:id/contributor-grants` | 维护者读取授权列表 |
| `GET` | `/api/problems/:id/contributor-grants/audit-logs` | 维护者读取授权审计 |
| `POST` | `/api/problems/:id/contributor-grants` | 维护者创建定向授权 |
| `PATCH` | `/api/problems/:id/contributor-grants/:grantId` | 使用原版本更新授权 |
| `POST` | `/api/problems/:id/contributor-grants/:grantId/revoke` | 撤销授权并追加审计 |
| `GET` | `/api/problems/:id/judge-program-capabilities` | 当前程序操作能力 |
| `GET` | `/api/problems/:id/judge-program-reviews` | 本人审核事实或维护者管理视图 |
| `POST` | `/api/problems/:id/judge-programs/:programId/versions/:versionId/review` | 本人已验证版本提交审核 |
| `POST` | `/api/problems/:id/judge-program-reviews/:reviewId/approve` | 独立维护者条件通过 |
| `POST` | `/api/problems/:id/judge-program-reviews/:reviewId/reject` | 独立维护者条件拒绝 |
| `POST` | `/api/problems/:id/judge-programs/:programId/versions/:versionId/clone` | 本人版本或管理者版本复制为新候选 |
| `GET` | `/api/users/:userId/profile/overview` | 按档案隐私读取个人概览 |
| `GET` | `/api/auth/profile/privacy` | 本人档案隐私设置 |
| `PATCH` | `/api/auth/profile/privacy` | 修改本人档案隐私设置 |

现有授权接口允许有效定向草稿协作，程序审核竞争决定返回 `409`。本人贡献任务增加 `kind=program`，审核、启用、认可、奖励分开表达。自动标签历史修复不暴露 HTTP 接口，只允许已登记离线任务；具体契约见[题目标签](../../architecture/modules/PROBLEM_TAGS.md)。

# HTTP 接口清单

本清单由服务端路由扫描生成。开发分支新增条目先记录真实契约；端点库存与授权由整体门禁核验，以下新增条目不代表已完成真实接口验收。校园业务必须带组织 URL 与有效成员关系；旧学生、教师、学校端点仅作为退役入口，不再承载业务。

共享 Contract 已成为新接口的唯一 DTO 边界。`packages/contracts` 同时声明 HTTP 方法、作用域、请求/查询和成功响应
Runtime Schema；AI 输入检查生成/修复可携带关联编号，原请求仅本人同题可读，重复请求不重复预占 Token；候选紧急采用响应保留实际 Writer 引用，不能把排队当成生效。Server Adapter 在调用 Application Service 前后校验，Web Feature API 在发送请求和消费成功响应时再次校验。
当前已完成 Auth/Health/Identity，以及 Assignment 进度与人工完成、Blog Discovery、Contest Rating、Solution Review
相似度和 Training 设计/校验/保存的端到端接入。后续端点只能扩展这一目录和门禁，不得另建 Shared interface
或页面私有响应类型作为事实源。Training 结构保存成功响应固定为重新读取后的 Design DTO，而非内部 Session 记录。

`pnpm api:auth-audit` 会把本清单中的全部端点与 Express 路由声明、路由挂载认证和
`scripts/api-public-endpoints.json` 对照。当前 606 个端点中 589 个必须认证，17 个允许匿名访问；
任何新增匿名端点都必须登记最小公开理由，否则 `pnpm docs:check` 失败。该门禁只证明认证边界，
本人、同组织、跨组织及各管理员的资源级授权继续由权限矩阵测试证明。

列表上下文与通知一致性约定：团队关联的比赛、训练和题单统一使用 `teamId` 查询参数，并由服务端重新校验当前用户的团队关系；教师读取团队管理邀请时必须同时提供当前 `organizationId`，避免跨学校聚合。通知列表使用真实游标分页，读取接口返回权威 `unreadCount`；客户端不得通过本地减一推断未读数，超过首批 50 条时必须继续分页。
`pnpm api:anonymous-audit` 会向运行中的 API 实际发送 606 个无会话请求：589 个受保护端点必须返回
401，17 个公开端点必须返回非鉴权、非 5xx 响应。参数统一替换为不存在的审计 ID，写请求使用空对象，
用于验证认证中间件必须先于业务写入执行。

程序创建、版本创建、输入规则创建、编译与运行规则检查支持请求编号；检查读取的 `requestId` 查询参数仅筛选同题同程序版本的原任务。草稿初次保存使用原编辑版本 `0`，后续使用读取到的原版本，不因后台刷新自动重置。

Dataset V2 控制面（已同机部署）：新增三个 admin/data GET 要求登录且 accountRole 为 super_admin/platform_admin，响应为 `{success:true,data}`，非管理员 403，内部故障返回 500 与固定安全消息。cluster 返回 schemaVersion、timestamp、dataMode、alerts、queuedRuns、waitingForDataReplica、nodes、slots 与 replicas；BigInt 字节值序列化为十进制字符串。管理员 current 返回当前有 manifest 的槽清单，不返回对象字节。开发分支的比赛 infrastructure-readiness 已升级为 `{schemaVersion:2,ready,dataReady,assessment,blockers,problems,homes,retainedUntilFinalized,planningOnly,timestamp}`：核对唯一 Home、当前会话/启动/卷和捕获 Stable graph/config/fence/Reader/READY。GET 缺规划时明确未评估；POST 仅只读评估 `{homes:[{judgeId,expectedSubmissionsPerSecond}],languages,safetyFactor?,maxPressure?}`，拒绝重复节点、未使用节点与额外字段。缺峰值/当前身份测量样本/语言或沙箱资源证据不能产生完整绿灯。该变更尚未部署，不修改比赛时间、状态、成绩或数据保护。

节点 `GET /api/judge/datasets/current` 要求 `Authorization: Bearer <JUDGE_TOKEN>` 与 `X-OI-Judge-ID`，不接受用户 JWT；节点必须 enabled 并具备 dataset_replication_v1。query `slots` 是逗号分隔的 STABLE/EVOLVING，默认 STABLE，返回 `{complete:true,plans}`，每个 plan 包含 replicaId、problemId、slot、manifest。按槽授权过滤，并幂等调用默认单目标 placement 规划；仅返回本节点已有放置记录的计划，可能为空，不是纯只读请求或全库导出。错误为 401 JUDGE_SERVICE_UNAUTHORIZED、403 JUDGE_NODE_REQUIRED/JUDGE_NODE_UNAVAILABLE、400 DATASET_SLOT_INVALID、503 JUDGE_CONTROL_UNAVAILABLE/DATASET_CONTROL_UNAVAILABLE；禁止在日志输出密钥。

这些端点不提供源码、同步密钥或测试对象下载，不创建 Judge attempt 或重评历史。两个管理员清单接口已实测 200；匿名访问和用户 Cookie 访问机器接口均为 401。正式仍 legacy_local，核心职责与策略只维护在 [Judge primaryDoc](../../architecture/JUDGE_AND_SUBMISSIONS.md#dataset-manifest-与节点放置)。

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/admin/data/judge-cluster` | 管理员读取节点、槽、placement 进度、等待数据队列与基础设施告警摘要 |
| `GET` | `/api/admin/data/judge-datasets/current` | 管理员读取当前槽 canonical manifest 清单；不返回对象字节 |
| `GET` | `/api/admin/data/contests/:contestId/infrastructure-readiness` | 平台管理员只读预检唯一 Home 与捕获 Stable；未知吞吐/资源明确未评估 |
| `POST` | `/api/admin/data/contests/:contestId/infrastructure-readiness` | 平台管理员提交固定峰值/语言规划，只读评估逐 Home 聚合压力，不写比赛 |
| `POST` | `/api/admin/data/judge-nodes/:judgeId/enable-new-homes` | 确认并审计启用已核定且新鲜可用节点的新 Home 接纳 |
| `POST` | `/api/admin/data/judge-nodes/:judgeId/pause-new-homes` | 确认并审计暂停新 Home；不改变已有归属或在途任务 |
| `POST` | `/api/admin/data/judge-nodes/:judgeId/capacity` | 确认并审计卷、挂载、字节预算/余量与执行槽；收缩不删数据，不搬题 |
| `POST` | `/api/admin/data/judge-nodes/:judgeId/drain` | 记录排空请求；不冒充沙箱已结束 |
| `POST` | `/api/admin/data/judge-nodes/:judgeId/resume-execution` | 确认并审计恢复符合当前会话/卷/核定预算的执行；不自动启用新 Home |
| `POST` | `/api/admin/data/judge-nodes/:judgeId/retry-home-sync` | 对原 Home/epoch/placement 重试当前槽或原 Writer 的同步，保留原 token 与 R |
| `POST` | `/api/admin/data/judge-nodes/:judgeId/bootstrap-current-home` | 管理员明确确认当前题目清单、节点与原因；当前认证库存核验后按题导入，前一题未结算时阻止接纳 |
| `POST` | `/api/admin/data/judge-nodes/:judgeId/contest-eligibility` | 平台管理员确认并审计节点的比赛资格；不变更现有 Home 或比赛成绩 |
| `GET` | `/api/judge/datasets/current` | Judge 服务密钥与节点身份鉴权，按 slots 授权及本节点 placement 返回 current 同步计划 |
| `GET` | `/api/data-products` | 按题目可见范围先过滤再分页读取可售当前数据商品及公开证书；page/pageSize，标准 items 分页包，不返回隐藏证据或测试数据 |
| `GET` | `/api/data-products/:id` | 读取指定商品证书；已停售商品仍保留历史状态但不能购买 |
| `POST` | `/api/problems/:problemId/data-products` | 题目管理员绑定当前 slot/graph 与质量快照发布商品；服务端自动定级定价 |
| `POST` | `/api/data-products/:id/purchase` | 以 UUID Idempotency-Key 和服务端价格购买 PERSONAL/ORGANIZATION/CONTEST 许可证 |
| `GET` | `/api/data-purchases` | 在受益范围内服务端分页读取购买记录；page/pageSize，标准 items 分页包 |
| `GET` | `/api/data-entitlements` | 在受益范围内服务端分页读取授权；page/pageSize，标准 items 分页包，历史承诺原值保留 |
| `GET` | `/api/data-entitlements/:id` | 读取授权及购买时的审计身份；越权统一返回 404 |
| `GET` | `/api/data-entitlements/:id/manifest` | 返回第三版十五分钟一致性清单和带deliveryId的对象链接；同一当前槽可复用窗口，不代表历史固定副本 |
| `GET` | `/api/data-entitlements/:id/objects/:objectId` | 必须携带deliveryId；重验账号、实时授权、窗口及对象归属后校验摘要下载。过期410，越权404，校验失败409；不允许仅凭对象编号下载 |
| `POST` | `/api/test-set-quality-incidents` | 题目管理员登记质量事故；Critical 会自动停售并通知买家 |
| `GET` | `/api/problems/:problemId/test-set-quality-incidents` | 题目管理员读取事故历史 |
| `POST` | `/api/test-set-quality-incidents/:id/confirm` | 确认非 Critical 事故 |
| `POST` | `/api/test-set-quality-incidents/:id/resolve` | 绑定修复 graph 并更新受影响授权 |
| `POST` | `/api/problems/:problemId/solution-contributions` | 创建题解投稿草稿并固定来源、授权和组织归因 |
| `GET` | `/api/problems/:problemId/solution-contributions/me` | 读取本人对指定题目的投稿 |
| `GET` | `/api/problems/:problemId/solutions` | 按当前发布版本可见性读取题解列表 |
| `GET` | `/api/solution-contributions/:id` | 作者或题目管理员读取投稿、版本、验证与审核历史 |
| `PATCH` | `/api/solution-contributions/:id` | 编辑仍可修改或要求重投的题解草稿 |
| `POST` | `/api/solution-contributions/:id/submit` | 冻结首个投稿 Revision 并发起技术验证 |
| `POST` | `/api/solution-contributions/:id/resubmit` | 要求修改后追加新的不可变投稿 Revision |
| `POST` | `/api/solution-contributions/:id/verification/refresh` | 从 JudgeRun 同步当前投稿 Revision 的技术验证结果 |
| `GET` | `/api/solutions/:solutionId` | 按各版本固化的 visibilityPolicy 返回当前题解和可见历史 |
| `GET` | `/api/solutions/:solutionId/versions/:versionId` | 按指定历史版本自身可见性读取只读内容 |
| `POST` | `/api/solutions/:solutionId/corrections` | 基于当前发布版本创建纠错投稿 |
| `GET` | `/api/review/solution-contributions` | 题目管理员读取可管理投稿审核队列 |
| `POST` | `/api/review/solution-contributions/:id/reviews` | 事务串行写入通过、要求修改或拒绝审核 |
| `POST` | `/api/review/solution-contributions/:id/request-revision` | 要求投稿作者修改并追加重投版本 |
| `POST` | `/api/review/solution-contributions/:id/reject` | 拒绝当前投稿 Revision |
| `POST` | `/api/review/solution-contributions/:id/accept` | 以 expected-status CAS 采纳已验证且审核通过的投稿 |
| `POST` | `/api/review/solution-contributions/:id/publish` | 幂等发布不可变题解版本并生成贡献奖励事件 |
| `POST` | `/api/review/solution-contributions/:id/similarity/retry` | 题目管理员重试失败或补建遗漏的当前投稿相似度任务 |
| `GET` | `/api/review/solution-contributions/:id/similarity-comparison` | 相似度 READY 后由题目审核者读取限长并排匹配片段；每次访问写平台审计 |
| `GET` | `/api/blog-discovery` | 匿名发现 PUBLIC 博客；登录后同时发现 PLATFORM 博客 |
| `GET` | `/api/blog-discovery/:id` | 按 ID 或 slug 读取公开知识文章，不返回不可见版本 |
| `GET` | `/api/blog-discovery/:id/community` | 读取公开文章的安全互动计数；匿名响应为空本人状态，登录态只增加当前账号的反应与收藏 |
| `GET` | `/api/blog-discovery/:id/comments` | 分页读取公开文章评论及首批回复 |
| `GET` | `/api/blog-discovery/:id/comments/:commentId/replies` | 以游标分页读取一层回复 |
| `POST` | `/api/submissions/:id/blog-snapshots` | 提交作者为本人终态提交创建可选源码的脱敏不可变博客快照 |
| `GET` | `/api/blogs/:id/community` | 读取有权访问的已发布博客互动汇总和本人反应/收藏状态 |
| `GET` | `/api/blogs/:id/comments` | 分页读取可见评论及一层回复 |
| `GET` | `/api/blogs/:id/comments/:commentId/replies` | 登录用户按游标分页读取指定顶层评论的一层回复 |
| `POST` | `/api/blogs/:id/comments` | 创建评论或一层回复 |
| `DELETE` | `/api/blogs/:id/comments/:commentId` | 作者或平台治理人员隐藏评论 |
| `PUT` | `/api/blogs/:id/reactions/:type` | 幂等设置 LIKE/HELPFUL 反应 |
| `DELETE` | `/api/blogs/:id/reactions/:type` | 幂等取消 LIKE/HELPFUL 反应 |
| `PUT` | `/api/blogs/:id/bookmark` | 幂等设置账号收藏 |
| `DELETE` | `/api/blogs/:id/bookmark` | 幂等取消账号收藏 |
| `POST` | `/api/blogs/:id/reports` | 举报文章或评论并固化证据摘要 |
| `GET` | `/api/platform/blog-reports` | 平台治理人员分页读取举报摘要，不返回证据正文 |
| `GET` | `/api/platform/blog-reports/:id` | 填写原因并写平台审计后读取固化证据 |
| `POST` | `/api/platform/blog-reports/:id/decision` | 处理举报并可隐藏评论、暂停或移除文章 |
| `PUT` | `/api/platform/blogs/:id/featured` | 平台治理人员设置或退役社区精选 |
| `GET` | `/api/contributions/me/tasks` | 本人数据贡献与 Hack 源任务统一分页；可按 problemId 过滤，不依赖贡献事件已生成 |
| `POST` | `/api/contributions/data-works` | 在有效题目贡献授权下创建 V2 数据贡献工作，按输入 SHA-256 去重 |
| `POST` | `/api/contributions/data-upload-batches` | 创建数据上传批次并登记上传元数据 |
| `POST` | `/api/contributions/data-works/:id/evaluations` | 提交数据贡献工作的评测结果或评价 |
| `POST` | `/api/contributions/data-works/:id/accept` | 题目维护者校验当前 Stable graph/fencing/writer 与 Judge 就绪后采用 |
| `GET` | `/api/contributions/data-works/problems/:problemId/summary` | 读取授权范围内的数据贡献工作与容量状态，不返回隐藏数据内容 |
| `GET` | `/api/contributions/me/tasks/:kind/:id` | 精确读取本人原任务及本人提交内容；题目不可访问时仍不泄露关联题目元数据 |
| `GET` | `/api/platform/contributions/:id` | 平台管理员精确读取原贡献事件，用于核对未知审核或奖励请求；不重复写入 |
| `GET` | `/api/problems/:id/local-judge-readiness` | 题目管理者只读核对当前正式配置、测试文件及安全更新状态；不代替发布权限或质量认定 |
| `GET` | `/api/problems/:id/data-status` | 按当前使用场景读取题目本地评测状态；活动场景必须携带经过服务端核验的上下文 |
| `POST` | `/api/problems/:id/data-imports` | 创建持久化测试数据导入操作，返回受控 operationId；上传尚未代表数据已启用 |
| `PUT` | `/api/problems/:id/data-imports/:operationId/files/:fileKey` | 向指定导入批次上传文件；当前 `fileKey` 必须为 `batch`，服务端在写盘前复核操作所有者并按批次身份校验摘要和配对 |
| `POST` | `/api/problems/:id/data-imports/:operationId/commit` | 确认导入并启用；服务端完成配对、评分、Writer 和最终状态检查 |
| `GET` | `/api/problems/:id/data-operations/:operationId` | 查询原导入/重试操作的持久化状态，不创建新操作 |
| `POST` | `/api/problems/:id/data-operations/:operationId/retry` | 按原操作身份重试允许恢复的导入，不修改原始计划 |
| `POST` | `/api/problems/:id/data-exports` | 创建当前有效测试数据及评分配置的完整导出操作 |
| `GET` | `/api/problems/:id/data-exports/:operationId/download` | 下载已通过清单、引用保护和摘要核验的导出包 |
| `GET` | `/api/problems/:id/test-set-writers` | 管理者按 requestId 读取本人同题原更新，未找到时保持待确认，不触发写入 |
| `GET` | `/api/problems/:id/test-set-promotion-jobs/:jobId` | 管理者精确读取同题更新任务，不受最近列表数量限制 |
| `GET` | `/api/problems/:id/reference-submissions` | 按本题、权限和当前正式数据筛选参考提交，分页返回语言、结果和分数；不返回源码 |
| `GET` | `/api/contributions/me/tasks` | 本人源任务分页，包括尚无贡献事件和技术失败的任务；技术、采用、认定与奖励分开返回 |
| `GET` | `/api/contributions/me/tasks/:kind/:id` | 精确读取本人 generation 或 hack 任务及本人输入、程序和生成预览；不可访问的题目不暴露标题、内部 ID 或链接 |
| `GET` | `/api/ratings/me` | 读取本人全部全局/组织 OI、IOI、ACM Rating 账户 |
| `GET` | `/api/ratings/global/:track` | 分页读取指定 Track 的全局 Rating 榜 |
| `GET` | `/api/ratings/organizations/:organizationId/:track` | 有效组织成员读取组织 Rating 榜 |
| `GET` | `/api/ratings/users/:userId/history` | 本人读取指定池和 Track 的不可变 Rating 变化历史 |
| `GET` | `/api/contests/:id/rating-config` | 读取比赛 Rating 范围、Track、权重、最低人数、revision 和冻结状态 |
| `PUT` | `/api/contests/:id/rating-config` | 管理员在比赛开始前按 revision CAS 保存 Rating 配置 |
| `GET` | `/api/contests/:id/rating-participation` | 读取本人本场 Rating 组织归属选项、当前快照和冻结状态 |
| `PUT` | `/api/contests/:id/rating-participation` | 平台 BOTH 比赛参赛者在首次提交前显式选择计入的组织 |
| `GET` | `/api/contests/:id/rating` | 读取比赛最终榜单、Batch 和 Rating 变化 |
| `POST` | `/api/contests/:id/finalize` | 比赛结束且评测完成后生成不可变最终榜单并幂等结算 Rating |
| `POST` | `/api/contests/:id/rating/rebuild` | 赛后重测完成后生成新榜单并从受影响池完整重放 Rating |
| `POST` | `/api/contests/:id/problems/:contestProblemId/final-submission/:submissionId` | OI 比赛结束前指定本题最终提交 |
| `PATCH` | `/api/contests/:id/rating-participants/:userId` | 管理员设置带原因的 Rating 参赛者处置 |
| `GET` | `/api/platform-contests` | 登录用户读取可见的平台比赛；平台/超级管理员同时获得管理信息 |
| `POST` | `/api/platform-contests` | 平台或超级管理员创建可配置 GLOBAL/BOTH Rating 的平台比赛 |
| `GET` | `/api/assignments` | 按校园、团队和状态读取本人可见或可管理的独立作业 |
| `POST` | `/api/assignments` | 教师或负责人创建校园作业草稿 |
| `GET` | `/api/assignments/:id` | 读取按角色裁剪的作业、固定题目版本和本人名单 |
| `GET` | `/api/assignments/:id/workspace` | 读取学生本人或管理者的进度、订正、反馈和成绩快照 |
| `GET` | `/api/assignments/:id/solutions` | 按作业范围和当前读者权限读取可见题解 |
| `PATCH` | `/api/assignments/:id/editor` | 以一次 revision CAS 保存作业基本信息、可见性、题目和学生名单 |
| `PATCH` | `/api/assignments/:id` | 以 revision CAS 修改 DRAFT 基本信息 |
| `PUT` | `/api/assignments/:id/problems` | 保存题目顺序和评分目标；不 pin TestSet |
| `PUT` | `/api/assignments/:id/roster` | 保存 DRAFT 学生名单快照 |
| `POST` | `/api/assignments/:id/validate` | 运行发布前结构检查 |
| `POST` | `/api/assignments/:id/publish` | 原子生成名单/进度并冻结作业 |
| `POST` | `/api/assignments/:id/submit` | 动态取得 Stable Reader 并创建独立作业提交与 JudgeRun |
| `GET` | `/api/assignments/:id/progress` | 管理者读取服务端成绩矩阵 |
| `POST` | `/api/assignments/:id/corrections/batch` | 当前页明确名单的原题订正；版本、请求键、目标分及逐项创建/已有回执；非法对象整批回滚 |
| `POST` | `/api/assignments/:id/progress/:progressId/manual-completion` | 管理者按版本 CAS 和必填原因设置或取消人工完成 |
| `POST` | `/api/assignments/:id/corrections` | 原子创建订正事实和事件 |
| `POST` | `/api/assignments/:id/feedback` | 原子创建学生可见或内部反馈 |
| `POST` | `/api/assignments/:id/score-adjustments` | 追加人工调分事实 |
| `POST` | `/api/assignments/:id/score-adjustments/:adjustmentId/reverse` | 追加调分冲正事实 |
| `POST` | `/api/assignments/:id/close` | 手工关闭作业并生成成绩快照 |
| `POST` | `/api/assignments/:id/review` | 进入批改状态 |
| `POST` | `/api/assignments/:id/release` | 发布最终成绩快照 |
| `POST` | `/api/assignments/:id/cancel` | 取消尚未进入终态的作业 |
| `GET` | `/api/chat/privacy` | 读取账号的跨关系完整用户名发现设置 |
| `PATCH` | `/api/chat/privacy` | 修改账号的跨关系完整用户名发现设置 |
| `GET` | `/api/chat/users/search` | 按共享关系模糊搜索或按隐私设置精确搜索账号 |
| `GET` | `/api/chat/friend-requests` | 查询联系申请（内部兼容路径） |
| `POST` | `/api/chat/friend-requests` | 创建联系申请（内部兼容路径） |
| `POST` | `/api/chat/friend-requests/:id/accept` | 接受好友申请 |
| `POST` | `/api/chat/friend-requests/:id/reject` | 拒绝好友申请 |
| `POST` | `/api/chat/friend-requests/:id/cancel` | 撤销好友申请 |
| `GET` | `/api/chat/friends` | 查询好友关系 |
| `DELETE` | `/api/chat/friends/:userId` | 删除好友关系并保留会话历史 |
| `GET` | `/api/chat/blocks` | 查询本人黑名单 |
| `POST` | `/api/chat/blocks/:userId` | 拉黑用户并解除好友关系 |
| `DELETE` | `/api/chat/blocks/:userId` | 解除本人发起的拉黑 |
| `GET` | `/api/chat/conversations` | 按 active/archived 与 opaque cursor 分页查询本人会话；旧数组响应暂时兼容 |
| `POST` | `/api/chat/conversations` | 为现有好友创建或恢复唯一会话；响应中的会话 `id` 为数字资源 ID |
| `GET` | `/api/chat/conversations/:id/messages` | 读取最新消息页，或通过 beforeSeq/afterSeq 分页；V2 返回页元数据 |
| `POST` | `/api/chat/conversations/:id/messages` | 幂等发送文字或平台表情消息并重新校验双方账号、联系人、拉黑和表情发布状态 |
| `GET` | `/api/chat/sticker-packs` | 查询当前已发布表情包；没有表情时返回空数组 |
| `GET` | `/api/chat/stickers/:stickerId/content` | 读取不可变表情 WebP |
| `GET` | `/api/chat/stickers/:stickerId/poster` | 读取减少动态效果和审核使用的静态 poster |
| `POST` | `/api/chat/conversations/:id/read` | 单调推进已读序号并修正未读投影 |
| `POST` | `/api/chat/conversations/:id/archive` | 仅为本人归档会话 |
| `POST` | `/api/chat/conversations/:id/unarchive` | 恢复本人归档的会话 |
| `POST` | `/api/chat/conversations/:id/clear` | 仅为本人清空当前历史视图 |
| `GET` | `/api/chat/unread` | 查询私信未读和待处理好友申请数 |
| `GET` | `/api/chat/events` | 账号级持久事件 SSE；支持 `Last-Event-ID` 补偿 |
| `POST` | `/api/chat/reports` | 举报对方消息并固化有限上下文证据；响应中的举报 `id` 为数字资源 ID |
| `GET` | `/api/platform/chat-reports` | 管理员查询私信举报摘要 |
| `GET` | `/api/platform/chat-reports/:id` | 填写原因并审计读取举报证据 |
| `POST` | `/api/platform/chat-reports/:id/resolve` | 确认处理举报 |
| `POST` | `/api/platform/chat-reports/:id/dismiss` | 驳回举报 |
| `GET` | `/api/platform/chat-storage` | 平台管理者读取双重容量配置、全站正文用量与最近清理摘要；不返回消息正文 |
| `PATCH` | `/api/platform/chat-storage` | 按 revision 更新全站/发送者字节上限并事务内清理最旧消息至90%，记录审计 |
| `POST` | `/api/platform/chat-sticker-imports` | 超管上传 ZIP 并获得表情包检查报告及 reportHash |
| `POST` | `/api/platform/chat-sticker-imports/:id/publish` | 超管按 reportHash 原子发布已检查表情包 |
| `GET` | `/api/platform/chat-sticker-packs` | 超管查询全部表情包版本和状态 |
| `POST` | `/api/platform/chat-sticker-packs/:id/retire` | 超管退役表情包，历史消息保持可读 |
| `GET` | `/api/problems/:id/judge-programs` | 列出题目的版本化 STD、Validator、Classifier 与 Generator |
| `GET` | `/api/problems/judge-program-templates` | 返回共享能力矩阵、机器 Schema 和模板摘要；摘要仅含 Fixture/Profile/教学项数量，不含源码、Fixture 或 Generator 配置 |
| `GET` | `/api/problems/judge-program-templates/:templateId` | 返回完整版本化模板包：源码或 DSL、协议、Fixture、Generator Schema/Profile、教学说明和必须修改项 |
| `GET` | `/api/judge-program-templates` | 模板摘要目录的稳定账号级别名，供管理工作台与向导使用 |
| `GET` | `/api/judge-program-templates/:templateId` | 完整模板详情的稳定账号级别名，供预览、复制、下载和草稿初始化使用 |
| `GET` | `/api/problems/:id/judge-program-drafts` | 读取当前管理员按程序类型保存的服务端草稿 |
| `POST` | `/api/problems/:id/judge-program-drafts` | 新建或按程序类型更新带 revision 的服务端草稿 |
| `PATCH` | `/api/problems/:id/judge-program-drafts/:draftId` | 以 expectedRevision 更新指定服务端草稿 |
| `DELETE` | `/api/problems/:id/judge-program-drafts/:draftId` | 删除本人的指定服务端草稿 |
| `GET` | `/api/problems/:id/judge-program-audit-logs` | 题目管理者读取程序生命周期审计摘要 |
| `POST` | `/api/problems/:id/judge-programs` | 创建逻辑程序及首个不可变 draft 版本，不同步编译、不自动激活 |
| `POST` | `/api/problems/:id/judge-programs/:programId/versions` | 追加新的不可变 draft 程序版本 |
| `POST` | `/api/problems/:id/judge-programs/:programId/versions/:versionId/compile` | 创建持久化异步 Judge 编译任务 |
| `POST` | `/api/problems/:id/judge-programs/:programId/versions/:versionId/preflight` | 运行协议 Fixture；Validator 要求正负样例，Generator 检查确定性，Classifier 严格验证 Schema 与 Subtask |
| `GET` | `/api/problems/:id/judge-programs/:programId/versions/:versionId/verification` | 查询编译/预检任务、报告和安全错误 |
| `POST` | `/api/problems/:id/judge-programs/:programId/fixture-sets` | 保存或复用结构化 Fixture Set |
| `GET` | `/api/problems/:id/judge-programs/:programId/fixture-sets` | 查询逻辑程序的 Fixture Set 历史 |
| `PATCH` | `/api/problems/:id/judge-programs/:programId` | 仅激活 verified 版本或归档逻辑程序 |
| `POST` | `/api/problems/:id/primary-standard/switch` | 按 expectedRevision 原子切换唯一主 Standard |
| `GET` | `/api/problems/:id/cross-check-standards` | 读取最多两个显式交叉校验 Standard 及配置版本 |
| `PUT` | `/api/problems/:id/cross-check-standards` | 按 expectedRevision 原子替换交叉校验 Standard 列表 |
| `POST` | `/api/problems/:id/data-generation-jobs` | 创建直接输入或 Generator 参数批次 |
| `GET` | `/api/problems/:id/data-generation-jobs` | 列出题目的候选数据生成任务 |
| `GET` | `/api/problems/:id/data-generation-jobs/:jobId` | 读取任务、逐点阶段和内容预览 |
| `POST` | `/api/problems/:id/data-generation-jobs/:jobId/cancel` | 取消尚未完成的数据生成任务 |
| `POST` | `/api/problems/:id/data-generation-jobs/:jobId/promote` | 以 Evolving fencing token 串行写入选中候选点 |
| `POST` | `/api/problems/:id/candidates/data` | 可提交用户贡献直接 Candidate 数据 |
| `POST` | `/api/problems/:id/candidates/generator` | 可提交用户按 `oj.generator/v1` 贡献 C++17/Python3 Generator |
| `GET` | `/api/problems/:id/contribution-readiness` | 返回 STD、Validator、Classifier、Corpus 的统一贡献就绪状态与阻断原因 |
| `GET` | `/api/problems/:id/contributions/mine` | 贡献者读取自己的任务；题目管理者读取本题任务及安全阶段摘要 |
| `GET` | `/api/problems/:id/contributions/:jobId` | 本人或题目管理者读取贡献任务、逐点阶段与 Candidate 子结果 |
| `GET` | `/api/problems/:id/candidates/mine` | 贡献者读取自己的 Candidate 粗粒度阶段与结论 |
| `GET` | `/api/problems/:id/candidates/:candidateId` | 本人或题目管理者读取 Candidate；普通用户不返回 Kill/隐藏 Feature |
| `POST` | `/api/problems/:id/candidates/:candidateId/cancel` | 取消尚未开始评估的自己的 Candidate |
| `GET` | `/api/problems/:id/candidate-pool` | 题目管理者读取有界 Candidate Pool、逐 Subtask readiness、容量、策略和成员替换审计 |
| `PUT` | `/api/problems/:id/candidate-policy` | 题目管理者以 revision CAS 更新 observe/auto 与容量策略 |
| `GET` | `/api/problems/:id/wrong-corpus` | 题目管理者读取私有错误语料的聚类汇总，不返回历史源码 |
| `POST` | `/api/problems/:id/wrong-corpus/rebuild` | 从本地错误/部分分提交幂等重建 bootstrap Corpus |
| `GET` | `/api/problems/:id/quality` | 读取当前 slot/graph 的 DQS/PQS 质量摘要；普通用户只获得脱敏证书，管理者同时获得历史和任务摘要 |
| `GET` | `/api/problems/:id/test-set-slots/:slot/quality` | 读取当前 Stable/Evolving 槽的质量证书；完整 evidence 仅题目管理者可见 |
| `POST` | `/api/problems/:id/quality-evaluation-jobs` | 题目管理者按固定 slot/graph/Corpus/规则输入幂等触发 DQS 异步评估 |
| `GET` | `/api/problems/:id/quality-evaluation-jobs` | 题目管理者读取质量评估任务状态，不在列表响应暴露完整固定输入 |
| `GET` | `/api/problems/:id/quality-evaluation-jobs/:jobId` | 题目管理者读取单个任务的固定输入、租约终态和质量证书 |
| `GET` | `/api/problems/:id/solution-profiles` | 题目管理者读取 Reference Solution Profiles 及其固定 graph 评测结果 |
| `POST` | `/api/problems/:id/solution-profiles` | 题目管理者从本题本地终态提交创建带预期总分/Subtask 区间的 Profile，并触发重新评估 |
| `PATCH` | `/api/problems/:id/solution-profiles/:profileId` | 以 `expectedRevision` CAS 更新或停用 Profile；冲突返回 `SOLUTION_PROFILE_STALE` |
| `GET` | `/api/problems/:id/problem-quality-assessments` | 读取 PQS 历史；非管理者响应使用公开字段白名单 |
| `POST` | `/api/problems/:id/problem-quality-assessments/automated` | 题目管理者为当前内容版本生成幂等 PQS 自动评估 |
| `POST` | `/api/problems/:id/problem-quality-assessments/:assessmentId/expert-review` | 仅 platform_admin/super_admin 追加不可覆盖的专家评分和审查意见 |
| `GET` | `/api/problems/:id/platform-qualification` | 平台管理员读取题目当前平台发布资格检查快照 |
| `POST` | `/api/problems/:id/platform-qualification/verify` | 平台管理员按当前题目版本重新执行平台发布资格检查 |
| `GET` | `/api/problem-libraries` | 当前工作区可访问的题库与创建权限 |
| `POST` | `/api/problem-transfers/preview` | 核验源版本、目标及授权 |
| `POST` | `/api/problem-transfers` | 凭幂等请求 ID 发起申请 |
| `GET` | `/api/problem-transfers` | 列出本人可见的任务 |
| `GET` | `/api/problem-transfers/by-request/:id` | 恢复本人提交的申请 |
| `GET` | `/api/problem-transfers/:id` | 查看进度和允许的操作 |
| `POST` | `/api/problem-transfers/:id/accept` | 带期望版本接收转移 |
| `POST` | `/api/problem-transfers/:id/approve` | 带期望版本审核转移 |
| `POST` | `/api/problem-transfers/:id/retry` | 带期望版本重试转移 |
| `POST` | `/api/problem-transfers/:id/cancel` | 带期望版本取消转移 |
| `POST` | `/api/problem-transfers/:id/commit` | 带期望版本最终提交转移 |
| `GET` | `/api/problems/:id/export-grants` | 查看源资产授权 |
| `POST` | `/api/problems/:id/export-grants` | 创建指定目标的资产授权 |
| `POST` | `/api/problems/:id/export-grants/:grantId/review` | 复核权利依据 |
| `POST` | `/api/problems/:id/export-grants/:grantId/revoke` | 撤销资产授权 |
| `GET` | `/api/problem-transfer-batches` | 查看本人批次 |
| `POST` | `/api/problem-transfer-batches` | 创建批次并固定所选范围 |
| `GET` | `/api/problem-transfer-batches/grant-inbox` | 查看本人可复核的转移授权 |
| `GET` | `/api/problem-transfer-batches/:id` | 查看逐题结果 |
| `POST` | `/api/problem-transfer-batches/:id/confirm` | 确认执行 |
| `POST` | `/api/problem-transfer-batches/:id/retry` | 重试失败项 |
| `POST` | `/api/problem-transfer-batches/:id/cancel` | 取消未执行项目 |
| `POST` | `/api/platform-admissions` | 题目维护者提交校内题平台收录申请 |
| `GET` | `/api/platform-admissions` | 平台管理员分页查看申请；mine=true 仅返回当前组织中本人的申请，可按 sourceProblemId 过滤 |
| `GET` | `/api/platform-admissions/:id` | 申请人或平台管理员读取收录申请和冻结快照 |
| `POST` | `/api/platform-admissions/:id/submit` | 申请人重新提交需要补充的收录申请 |
| `POST` | `/api/platform-admissions/:id/review` | 平台管理员审核申请并推进、退回或拒绝 |
| `POST` | `/api/platform-admissions/:id/qualify` | 带 expectedRevision 继续冻结资产复制、独立候选数据/程序交付与资格检查 |
| `POST` | `/api/platform-admissions/:id/approve` | 带 expectedRevision 在事务中重新核验目标题资格后批准；不重新创建目标 |
| `POST` | `/api/platform-admissions/:id/withdraw` | 申请人带 expectedRevision 撤回进行中的申请 |
| `GET` | `/api/problems/:id/selector-runs` | 题目管理者读取 Selector 运行历史 |
| `POST` | `/api/problems/:id/selector-runs/preview` | 对至多 25 个待选 Candidate 执行相对当前 Evolving 的真实 dry-run，不创建 Selection Run 或历史版本 |
| `POST` | `/api/problems/:id/canonical-emergency-publish` | 题目管理者填写原因后紧急发布 Hack Gate Candidate；不能绕过结构、保护、Official Core 或 Evolving fencing |
| `GET` | `/api/resources/evaluation-credit-packages` | 读取服务端固定 Carits 兑换套餐 |
| `GET` | `/api/resources/evaluation-credits` | 读取本人免费/已购 Credits、贡献等级、今日使用和预占 |
| `GET` | `/api/resources/evaluation-credit-purchases` | 读取本人资源兑换流水 |
| `POST` | `/api/resources/evaluation-credits/purchase` | 按固定 packageCode 与 Idempotency-Key 用 Carits 兑换长期 Credits |
| `GET` | `/api/platform/contributions` | 超管/平台管理员读取贡献与奖励审计 |
| `GET` | `/api/platform/contributions/:id/evidence` | 超管/平台管理员只读核验贡献绑定的 Candidate 或晋升 graph；服务端校验事件、题目与晋升槽身份 |
| `POST` | `/api/platform/contributions/:id/accept` | 超级管理员接受紧急发布的 pending 贡献 |
| `POST` | `/api/platform/contributions/:id/reject` | 超级管理员填写原因并拒绝 pending 贡献 |
| `POST` | `/api/platform/contributions/:id/revoke` | 超级管理员撤销已接受贡献；已发 Carits 通过新冲正交易处理 |
| `POST` | `/api/platform/contributions/:id/retry-reward` | 超级管理员将连续失败的奖励投递审计重入队；仅 `failed` 状态允许 |
| `GET` | `/api/problems/:id/feature-definitions` | 读取题目 Feature 注册表 |
| `PUT` | `/api/problems/:id/testdata/selection` | 同题管理权限；以读取基准与关联编号应用所选 ACM 测试点，返回实际 Writer 状态 |
| `PUT` | `/api/problems/:id/feature-definitions` | 保存最多 128 个声明式 Feature |
| `GET` | `/api/problems/:id/subtask-rules` | 读取 OI 声明式 Subtask Rule |
| `PUT` | `/api/problems/:id/subtask-rules` | 保存最多 64 条 Subtask Rule |
| `GET` | `/api/problems/:id/validator-specs` | 题目管理者列出不可变 Validator DSL 版本 |
| `POST` | `/api/problems/:id/validator-specs` | 校验 DSL、生成可信 C++ 并执行真实沙箱编译 |
| `POST` | `/api/problems/:id/validator-specs/:specId/materialize` | 将 DSL 物化为不可变 Validator ProgramVersion；仍需 Judge 编译、预检和显式激活 |
| `POST` | `/api/problems/:id/validator-specs/:specId/activate` | 旧客户端兼容路由；行为同 materialize，不直接激活 |
| `POST` | `/api/problems/:id/ai/validator-spec` | 通过统一 Token 池让 DeepSeek 生成 Validator DSL 草案 |
| `POST` | `/api/problems/:id/ai/validator-spec/:requestId/save` | 审阅后保存 AI DSL 为不可变 Validator Spec |
| `POST` | `/api/problems/:id/ai/validator` | 从官方 Markdown 题面生成并编译 Validator 草案 |
| `GET` | `/api/problems/:id/ai/validator/:requestId` | 读取自己的 Validator 生成请求和真实 Token 用量 |
| `POST` | `/api/problems/:id/ai/validator/:requestId/repair` | 最多两轮关联修复并重新编译 Validator |
| `POST` | `/api/problems/:id/ai/validator/:requestId/save` | 将已审阅草案保存为新的 Validator 程序版本 |
| `GET` | `/api/platform-admin/ai/token-pool` | 平台管理员读取统一 Token 总池 |
| `GET` | `/api/platform-admin/ai/token-usage` | 平台管理员分页读取不可变 Token 流水 |
| `POST` | `/api/platform-admin/ai/token-pool/adjust` | 平台管理员按幂等键充值或人工调整 Token |
| `GET` | `/api/platform-admin/ai/evaluation-budget` | 平台管理员读取 Evaluation Credits、Candidate、Blob 和孤儿对象概览 |
| `GET` | `/api/problems/:id/hack-config` | 题目管理者读取 ACM/OI Hack 配置 |
| `PUT` | `/api/problems/:id/hack-config` | 编译检查并保存 STD、Validator、Classifier 和 Hack 开关 |
| `GET` | `/api/problems/:id/hacks` | 查看自己的 Hack 记录；题目管理者查看全部 |
| `POST` | `/api/problems/:id/hacks` | 以直接数据或生成器发起题目级 Hack；证明程序支持提交级文件 IO |
| `GET` | `/api/problems/:id/hacks/:hackId` | 查看有权限的 Hack 详情 |
| `POST` | `/api/problems/:id/hacks/:hackId/retry` | 题目管理者重新执行系统错误任务 |
| `GET` | `/api/problems/:id/test-graph` | 题目管理者读取规范化 OI 测试图和迁移检查结果 |
| `PUT` | `/api/problems/:id/test-graph` | 校验并保存 Subtask/Group/Testcase 测试图 |
| `POST` | `/api/problems/:id/test-graph/testcases` | 将当前题目的输入与答案文件配对注册为稳定 Testcase |
| `PATCH` | `/api/problems/:id/test-graph/testcases/:testcaseId/protection` | 题目管理者填写原因后永久保护测试点；写入平台审计 |
| `GET` | `/api/problems/:id/test-set-slots` | 读取 Stable/Evolving 当前状态、graph/fence、gate 与 Reader 计数 |
| `GET` | `/api/problems/:id/test-set-writers/:writerId` | 管理者查询同题数据更新任务的安全摘要；不返回暂存路径或原始错误 |
| `GET` | `/api/problems/:id/test-set-promotion-jobs` | 读取 Evolving → Stable Promotion 验证任务 |
| `POST` | `/api/problems/:id/test-set-promotion-jobs` | 捕获当前 Evolving graph/fence 到事务临时验证目录 |
| `POST` | `/api/problems/:id/test-set-promotion-jobs/:jobId/complete` | 质量验证成功后排队原子替换 Stable |
| `POST` | `/api/problems/:id/judge-mode-transition` | 对指定槽执行带 fencing 的 ACM/OI 模式转换 |
| `GET` | `/api/contests/:id/problems/:contestProblemId/test-set-update` | 比赛管理员比较 ContestProblem 的 Stable graph 与当前 Stable |
| `POST` | `/api/contests/:id/problems/:contestProblemId/test-set-update` | 仅在未开始且无提交/Reader 时刷新 Stable graph |
| `GET` | `/api/readiness` | 蓝绿 API 候选的关键依赖 readiness；只检查数据库，双槽物化与数据库投影一致性由独立运维诊断检查 |
| `DELETE` | `/api/problems/:id/statement-versions/:versionId` | 软删除自己的题面版本 |
| `GET` | `/api/problems/:id/statement-versions` | 列出官方、我的和公开题面版本 |
| `GET` | `/api/problems/:id/statement-versions/:versionId` | 读取可访问的个人题面版本 |
| `GET` | `/api/problems/:id/statement-versions/:versionId/file` | 读取个人 PDF 题面 |

Hack 列表接口仅返回状态、前后 Verdict、失败阶段等摘要字段。候选输入、生成器源码和被 Hack
程序只由单条详情接口返回，并继续执行“本人或题目管理者”权限校验。活动任务冲突时重新执行接口
返回 `409 HACK_ALREADY_ACTIVE`。
| `GET` | `/api/contests/:id/problems/:contestProblemId/statements` | 读取活动当前可见题面快照集合 |
| `GET` | `/api/contests/:id/problems/:contestProblemId/statement/file` | 读取活动 PDF 题面快照 |
| `GET` | `/api/contests/:id/statement-management` | 读取活动多题面管理矩阵 |
| `PATCH` | `/api/problems/:id/statement-versions/:versionId` | 重命名或切换个人题面可见性 |
| `POST` | `/api/problems/:id/statement-versions` | 从官方、用户版本或空白创建独立题面 |
| `POST` | `/api/problems/:id/statement-versions/:versionId/pdf` | 上传或替换个人 PDF 题面 |
| `POST` | `/api/contests/:id/problems/:contestProblemId/content/:kind/pdf` | 管理员替换活动 PDF 并创建新 revision |
| `PUT` | `/api/problems/:id/statement-versions/:versionId/content` | 更新个人 Markdown 题面内容 |
| `PUT` | `/api/contests/:id/statement-management` | 保存活动多题面选择和唯一默认项 |
| `DELETE` | `/api/files/:id` | 见对应路由实现 |
| `DELETE` | `/api/oj-accounts/:id` | 见对应路由实现 |
| `DELETE` | `/api/oj-fetcher/jobs/:id` | 见对应路由实现 |
| `DELETE` | `/api/organizations/:organizationId/members/students/:profileId` | 见对应路由实现 |
| `DELETE` | `/api/organizations/:organizationId/members/teachers/:profileId` | 见对应路由实现 |
| `DELETE` | `/api/platform-bindings/:platform` | 见对应路由实现 |
| `DELETE` | `/api/problem-lists/:id` | 见对应路由实现 |
| `DELETE` | `/api/problem-lists/:id/shares/:shareId` | 见对应路由实现 |
| `DELETE` | `/api/problem-lists/entries/:entryId` | 见对应路由实现 |
| `DELETE` | `/api/problem-lists/sections/:sectionId` | 见对应路由实现 |
| `DELETE` | `/api/problems/:id` | 见对应路由实现 |
| `DELETE` | `/api/problems/:id/attachments/:attachmentId` | 见对应路由实现 |
| `DELETE` | `/api/problems/:id/statements/:statementId` | 见对应路由实现 |
| `DELETE` | `/api/problems/:id/testdata/:fileId` | 见对应路由实现 |
| `DELETE` | `/api/teams/:id` | 见对应路由实现 |
| `DELETE` | `/api/teams/:id/admins/:adminId` | 见对应路由实现 |
| `DELETE` | `/api/teams/:id/invites/:inviteId` | 见对应路由实现 |
| `DELETE` | `/api/teams/:id/members/:memberId` | 见对应路由实现 |
| `DELETE` | `/api/teams/:teamId/problem-lists/:id` | 见对应路由实现 |
| `DELETE` | `/api/contests/:id` | 见对应路由实现 |
| `DELETE` | `/api/contests/:id/problems/:problemId` | 见对应路由实现 |
| `GET` | `/api/admin/data/submission-stats` | 见对应路由实现 |
| `GET` | `/api/auth/me` | 见对应路由实现 |
| `GET` | `/api/carits/me` | 见对应路由实现 |
| `GET` | `/api/carits/me/transactions` | 见对应路由实现 |
| `GET` | `/api/carits/organizations/:organizationId` | 见对应路由实现 |
| `GET` | `/api/carits/organizations/:organizationId/transactions` | 见对应路由实现 |
| `GET` | `/api/carits/platform` | 见对应路由实现 |
| `GET` | `/api/contributions/me/events` | 见对应路由实现 |
| `GET` | `/api/contributions/me/summary` | 见对应路由实现 |
| `GET` | `/api/contributions/organizations/:organizationId/events` | 见对应路由实现 |
| `GET` | `/api/contributions/organizations/:organizationId/rankings` | 见对应路由实现 |
| `GET` | `/api/contributions/platform` | 见对应路由实现 |
| `GET` | `/api/contributions/rankings/users` | 见对应路由实现 |
| `GET` | `/api/files/:id` | 见对应路由实现 |
| `GET` | `/api/files/:id/download` | 见对应路由实现 |
| `GET` | `/api/files/:id/public` | 见对应路由实现 |
| `GET` | `/api/files/by-owner/:ownerType/:ownerId` | 见对应路由实现 |
| `GET` | `/api/health` | 无依赖 liveness，返回版本化 `{schemaVersion:1,status:"ok",service:"api",timestamp}` 并保留一个客户端周期的 `success/message` 兼容字段 |
| `GET` | `/api/me/contests` | 见对应路由实现 |
| `GET` | `/api/me/homeworks` | 见对应路由实现 |
| `GET` | `/api/me/overview` | 见对应路由实现 |
| `GET` | `/api/me/learning-tasks` | 本人个人上下文私有待办：已发布分配、待订正和当前已确认训练；严格空查询，最多 100 项并标记还有更多，不修改业务数据 |
| `GET` | `/api/me/organization-learning-tasks` | 当前组织范围的同一学习任务投影；仅允许当前组织上下文和本人有效成员关系 |
| `GET` | `/api/notifications` | 见对应路由实现 |
| `GET` | `/api/organizations` | 登录用户搜索 `verified` 公开学校及当前关系 |
| `GET` | `/api/me/organizations` | 当前用户的成员、申请与邀请 |
| `GET` | `/api/me/organization-join-applications` | 当前用户的组织申请历史 |
| `GET` | `/api/me/organization-creation-applications` | 当前用户的学校创建申请 |
| `GET` | `/api/me/organization-creation-applications/:id` | 查看本人学校创建申请 |
| `GET` | `/api/organizations/:organizationId/join-applications` | 有权限的校园成员查看申请 |
| `GET` | `/api/organizations/:organizationId/join-applications/:id` | 查看申请详情 |
| `GET` | `/api/organizations/:organizationId/invitations` | 查看有权限范围内的邀请 |
| `GET` | `/api/oj-accounts` | 见对应路由实现 |
| `GET` | `/api/oj-accounts/stats` | 见对应路由实现 |
| `GET` | `/api/oj-fetcher/:platform/:problemId` | 见对应路由实现 |
| `GET` | `/api/oj-fetcher/jobs` | 见对应路由实现 |
| `GET` | `/api/oj-fetcher/platforms` | 见对应路由实现 |
| `GET` | `/api/oj-fetcher/platforms/:platform/config` | 见对应路由实现 |
| `GET` | `/api/organizations/:organizationId/members/activities/contests` | 见对应路由实现 |
| `GET` | `/api/organizations/:organizationId/members/activities/homeworks` | 见对应路由实现 |
| `GET` | `/api/organizations/:organizationId/members/campus` | 见对应路由实现 |
| `GET` | `/api/organizations/:organizationId/members/students` | 见对应路由实现 |
| `GET` | `/api/organizations/:organizationId/members/teachers` | 见对应路由实现 |
| `GET` | `/api/organizations/:organizationId/members/inbox` | 组织工作台统一返回待审核、待分配、待处理任务及真实总数 |
| `GET` | `/api/organizations/:organizationId/members/principal-transfer/pending` | 当前登录负责人读取待确认的负责人交接提议 |

| `GET` | `/api/platform-bindings` | 见对应路由实现 |
| `GET` | `/api/platform-bindings/:platform` | 见对应路由实现 |
| `GET` | `/api/platform-bindings/:platform/config-schema` | 见对应路由实现 |
| `GET` | `/api/platform-bindings/platforms` | 见对应路由实现 |
| `GET` | `/api/platform/organizations` | 超管按目录状态和关键词分页查询学校；默认排除 legacy |
| `GET` | `/api/platform/organizations/:organizationId` | 见对应路由实现 |
| `GET` | `/api/platform/organizations/:organizationId/students` | 见对应路由实现 |
| `GET` | `/api/platform/organizations/:organizationId/teachers` | 见对应路由实现 |
| `PATCH` | `/api/platform/organizations/:organizationId/directory-status` | 超管以并发版本和原因变更学校目录状态 |
| `GET` | `/api/platform/organization-creation-applications` | 超管分页查询学校创建申请 |
| `GET` | `/api/platform/organization-creation-applications/:id` | 超管查看创建申请完整审核资料 |
| `GET` | `/api/problem-lists` | 见对应路由实现 |
| `GET` | `/api/problem-lists/:id` | 见对应路由实现 |
| `GET` | `/api/problem-lists/:id/entries/:entryId/files/:fileId` | 见对应路由实现 |
| `GET` | `/api/problem-lists/:id/entries/:entryId/problem` | 见对应路由实现 |
| `GET` | `/api/problem-lists/:id/share-candidates` | 见对应路由实现 |
| `GET` | `/api/problem-lists/:id/shares` | 见对应路由实现 |
| `GET` | `/api/problems` | 见对应路由实现 |
| `GET` | `/api/problems/:id` | 见对应路由实现 |
| `GET` | `/api/problems/:id/ai/usage` | 见对应路由实现 |
| `GET` | `/api/problems/:id/attachments` | 见对应路由实现 |
| `GET` | `/api/problems/:id/judge-config` | 见对应路由实现 |
| `GET` | `/api/problems/:id/note` | 见对应路由实现 |
| `GET` | `/api/problems/:id/submissions` | 见对应路由实现 |
| `GET` | `/api/problems/:id/testdata` | 见对应路由实现 |
| `GET` | `/api/problems/:id/testdata/download/:filename` | 见对应路由实现 |
| `GET` | `/api/problems/:id/testdata/export` | 见对应路由实现 |
| `GET` | `/api/problems/:id/testdata/files/:fileId/download` | 见对应路由实现 |
| `GET` | `/api/problems/library/creators` | 见对应路由实现 |
| `GET` | `/api/rankings/organizations/:organizationId/:metric` | 见对应路由实现 |
| `GET` | `/api/rankings/personal/rating` | 见对应路由实现 |
| `GET` | `/api/rankings/personal/solved` | 见对应路由实现 |
| `GET` | `/api/stats/global` | 见对应路由实现 |
| `GET` | `/api/stats/schools` | 见对应路由实现 |
| `GET` | `/api/submissions` | 见对应路由实现 |
| `GET` | `/api/submissions/:id` | 见对应路由实现 |
| `GET` | `/api/team-import/:batchId/preview` | 见对应路由实现 |
| `GET` | `/api/team-import/:batchId/result` | 见对应路由实现 |
| `GET` | `/api/team-import/history/:teamId` | 见对应路由实现 |
| `GET` | `/api/team-import/luogu/groups` | 见对应路由实现 |
| `GET` | `/api/team-import/platforms` | 见对应路由实现 |
| `GET` | `/api/team-import/teams` | 见对应路由实现 |
| `GET` | `/api/team-import/vjudge/groups` | 见对应路由实现 |
| `GET` | `/api/teams` | 见对应路由实现 |
| `GET` | `/api/teams/:id` | 见对应路由实现 |
| `GET` | `/api/teams/:id/admins` | 见对应路由实现 |
| `GET` | `/api/teams/:id/available-members` | 见对应路由实现 |
| `GET` | `/api/teams/:id/join-requests` | 见对应路由实现 |
| `GET` | `/api/teams/:id/pending-invites` | 见对应路由实现 |
| `GET` | `/api/teams/:teamId/problem-lists` | 见对应路由实现 |
| `GET` | `/api/teams/:teamId/contests` | 见对应路由实现 |
| `GET` | `/api/teams/admin-invitations` | 见对应路由实现 |
| `GET` | `/api/teams/check-team-id` | 见对应路由实现 |
| `GET` | `/api/teams/invitations` | 见对应路由实现 |
| `GET` | `/api/teams/member-invitations` | 见对应路由实现 |
| `GET` | `/api/teams/mine` | 见对应路由实现 |
| `GET` | `/api/teams/my-admin-teams` | 见对应路由实现 |
| `GET` | `/api/teams/my-member-teams` | 见对应路由实现 |
| `GET` | `/api/teams/organization/:organizationId` | 见对应路由实现 |
| `GET` | `/api/contests/:id` | 见对应路由实现 |
| `GET` | `/api/contests/:id/attachments` | 见对应路由实现 |
| `GET` | `/api/contests/:id/overview` | 见对应路由实现 |
| `GET` | `/api/contests/:id/problem-status` | 见对应路由实现 |
| `GET` | `/api/contests/:id/problems` | 见对应路由实现 |
| `GET` | `/api/contests/:id/problems/:problemId/attachments` | 见对应路由实现 |
| `GET` | `/api/contests/:id/problems/:problemId/detail` | 见对应路由实现 |
| `GET` | `/api/contests/:id/problems/:problemId/files/:fileId` | 见对应路由实现 |
| `GET` | `/api/contests/:id/problems/:problemId/note` | 见对应路由实现 |
| `GET` | `/api/contests/:id/problems/:problemId/solution` | 见对应路由实现 |
| `GET` | `/api/contests/:id/ranking` | 见对应路由实现 |
| `GET` | `/api/contests/:id/record` | 见对应路由实现 |
| `GET` | `/api/contests/:id/solutions` | 见对应路由实现 |
| `GET` | `/api/contests/:id/submissions` | 见对应路由实现 |
| `GET` | `/api/contests/:id/submissions/:submissionId` | 见对应路由实现 |
| `GET` | `/api/users` | 见对应路由实现 |
| `GET` | `/api/users/:id` | 见对应路由实现 |
| `GET` | `/api/users/:userId/profile` | 见对应路由实现 |
| `GET` | `/api/workspaces` | 见对应路由实现 |
| `PATCH` | `/api/notifications/:id/read` | 见对应路由实现 |
| `PATCH` | `/api/organizations/:organizationId/join-policy` | 负责人或超管修改加入策略 |
| `POST` | `/api/admin/data/fix-carits-remote-id` | 见对应路由实现 |
| `POST` | `/api/admin/data/fix-hdu-memory` | 见对应路由实现 |
| `POST` | `/api/admin/data/fix-submission-visibility` | 见对应路由实现 |
| `POST` | `/api/admin/data/reset-user-password` | 见对应路由实现 |
| `POST` | `/api/admin/data/rejudge-all-carits` | 见对应路由实现 |
| `POST` | `/api/admin/data/rejudge-all-local` | 重测所有已完成的本地评测提交（兼容任意题目来源） |
| `POST` | `/api/admin/demo-scenario/v2/events` | 见对应路由实现 |
| `POST` | `/api/admin/demo-scenario/v2/prepare` | 见对应路由实现 |
| `POST` | `/api/admin/demo-scenario/v3/events` | 见对应路由实现 |
| `POST` | `/api/admin/demo-scenario/v3/prepare` | 见对应路由实现 |
| `POST` | `/api/auth/avatar` | 见对应路由实现 |
| `POST` | `/api/auth/login` | 见对应路由实现 |
| `POST` | `/api/auth/sessions/revoke` | 递增会话代数、退出其他设备并为当前浏览器换发 HttpOnly Cookie |
| `POST` | `/api/auth/logout` | 见对应路由实现 |
| `POST` | `/api/auth/register` | 见对应路由实现 |
| `POST` | `/api/auth/switch-workspace` | 见对应路由实现 |
| `POST` | `/api/files/upload` | 见对应路由实现 |
| `POST` | `/api/notifications/read-all` | 见对应路由实现 |
| `POST` | `/api/organization-join-applications` | 提交加入组织申请 |
| `POST` | `/api/organization-join-applications/:id/cancel` | 撤销本人待审核申请 |
| `POST` | `/api/organization-creation-applications` | 普通账号申请创建学校 |
| `POST` | `/api/organization-creation-applications/:id/cancel` | 撤销本人待审核学校创建申请 |
| `POST` | `/api/organizations/:organizationId/join-applications/:id/approve` | 审批通过加入申请 |
| `POST` | `/api/organizations/:organizationId/join-applications/:id/reject` | 拒绝加入申请 |
| `POST` | `/api/organizations/:organizationId/invitations` | 邀请现有账号加入组织 |
| `POST` | `/api/organizations/:organizationId/invitations/:id/revoke` | 撤回待处理邀请 |
| `POST` | `/api/organization-invitations/:id/accept` | 接受本人组织邀请 |
| `POST` | `/api/organization-invitations/:id/decline` | 拒绝本人组织邀请 |
| `POST` | `/api/platform/organization-creation-applications/:id/approve` | 超管批准申请并原子创建学校 |
| `POST` | `/api/platform/organization-creation-applications/:id/reject` | 超管拒绝学校创建申请 |
| `POST` | `/api/oj-accounts` | 见对应路由实现 |
| `POST` | `/api/oj-accounts/:id/login` | 见对应路由实现 |
| `POST` | `/api/oj-accounts/:id/verify` | 见对应路由实现 |
| `POST` | `/api/oj-accounts/batch-verify` | 见对应路由实现 |
| `POST` | `/api/oj-fetcher/download-attachment` | 见对应路由实现 |
| `POST` | `/api/oj-fetcher/jobs/:id/retry` | 见对应路由实现 |
| `POST` | `/api/oj-fetcher/jobs/:id/manual-statement` | 管理员手动补录抓取任务的题面内容 |
| `POST` | `/api/oj-fetcher/jobs/batch` | 见对应路由实现 |
| `POST` | `/api/organizations/:organizationId/members/activities/contests` | 见对应路由实现 |
| `POST` | `/api/organizations/:organizationId/members/principal-transfer` | 见对应路由实现 |
| `POST` | `/api/organizations/:organizationId/members/principal-transfer/:transferId/accept` | 被交接负责人接受待处理提议后原子切换组织负责人 |
| `POST` | `/api/organizations/:organizationId/members/principal-transfer/:transferId/decline` | 被交接负责人拒绝待处理提议 |

| `POST` | `/api/organizations/:organizationId/members/students` | 见对应路由实现 |
| `POST` | `/api/organizations/:organizationId/members/teachers` | 见对应路由实现 |
| `POST` | `/api/platform-bindings/:platform/bind` | 见对应路由实现 |
| `POST` | `/api/platform-bindings/:platform/refresh` | 见对应路由实现 |
| `POST` | `/api/platform/organizations` | 见对应路由实现 |
| `POST` | `/api/platform/organizations/:organizationId/principal` | 见对应路由实现 |
| `POST` | `/api/problem-lists` | 见对应路由实现 |
| `POST` | `/api/problem-lists/:id/create-assignment` | 从题单创建独立作业草稿；Assignment 不 pin TestSet |
| `POST` | `/api/problem-lists/:id/sections` | 见对应路由实现 |
| `POST` | `/api/problem-lists/:id/shares` | 见对应路由实现 |
| `POST` | `/api/problem-lists/sections/:sectionId/entries/single` | 见对应路由实现 |
| `POST` | `/api/problems` | 见对应路由实现 |
| `POST` | `/api/problems/:id/ai/format` | 见对应路由实现 |
| `POST` | `/api/problems/:id/ai/translate` | 见对应路由实现 |
| `POST` | `/api/problems/:id/attachments` | 见对应路由实现 |
| `POST` | `/api/problems/:id/copy-to-school` | 见对应路由实现 |
| `POST` | `/api/problems/:id/solution-pdf` | 见对应路由实现 |
| `POST` | `/api/problems/:id/statement-pdf` | 见对应路由实现 |
| `POST` | `/api/problems/:id/statements/pdf` | 见对应路由实现 |
| `POST` | `/api/problems/:id/testdata` | 迁移兼容入口：内部转入持久化导入操作并提交 Writer；新客户端应使用 `/data-imports` 三步流程 |
| `POST` | `/api/problems/:id/testdata/auto` | 见对应路由实现 |
| `POST` | `/api/problems/:id/testdata/stream` | 固定评测机数据模式下按文件名流式上传测试数据；需要题目管理权限和有效的流式数据配置 |
| `POST` | `/api/problem-selection/resolve` | 按“平台 + 题号”批量精确解析可用 canonical Problem；不抓取、不创建外部题目 |
| `POST` | `/api/submit` | 创建题库本地提交；可用 `inputFilename/outputFilename` 独立选择提交级文件 IO |
| `POST` | `/api/submit/rejudge` | 见对应路由实现 |
| `POST` | `/api/telemetry/client-errors` | 匿名、限流的浏览器运行时错误指纹上报；不保存原始堆栈或凭据 |
| `POST` | `/api/team-import/:batchId/confirm` | 见对应路由实现 |
| `POST` | `/api/team-import/luogu/import` | 见对应路由实现 |
| `POST` | `/api/team-import/luogu/preview` | 见对应路由实现 |
| `POST` | `/api/team-import/luogu/validate` | 见对应路由实现 |
| `POST` | `/api/team-import/start` | 见对应路由实现 |
| `POST` | `/api/team-import/vjudge/import` | 见对应路由实现 |
| `POST` | `/api/team-import/vjudge/preview` | 见对应路由实现 |
| `POST` | `/api/team-import/vjudge/validate` | 见对应路由实现 |
| `POST` | `/api/teams` | 见对应路由实现 |
| `POST` | `/api/teams/:id/admins` | 见对应路由实现 |
| `POST` | `/api/teams/:id/avatar` | 见对应路由实现 |
| `POST` | `/api/teams/:id/join-request` | 见对应路由实现 |
| `POST` | `/api/teams/:id/leave` | 见对应路由实现 |
| `POST` | `/api/teams/:id/members` | 见对应路由实现 |
| `POST` | `/api/teams/:id/transfer` | 见对应路由实现 |
| `POST` | `/api/teams/:teamId/problem-lists` | 见对应路由实现 |
| `POST` | `/api/teams/:teamId/contests` | 创建团队训练/比赛；`type=homework` 返回 `410 LEGACY_HOMEWORK_API_RETIRED` |
| `POST` | `/api/teams/admin-invitations/:invitationId/accept` | 见对应路由实现 |
| `POST` | `/api/teams/admin-invitations/:invitationId/reject` | 见对应路由实现 |
| `POST` | `/api/teams/invitations/:invitationId/accept` | 见对应路由实现 |
| `POST` | `/api/teams/invitations/:invitationId/reject` | 见对应路由实现 |
| `POST` | `/api/teams/join-requests/:requestId/approve` | 见对应路由实现 |
| `POST` | `/api/teams/join-requests/:requestId/reject` | 见对应路由实现 |
| `POST` | `/api/teams/member-invitations/:invitationId/accept` | 见对应路由实现 |
| `POST` | `/api/teams/member-invitations/:invitationId/reject` | 见对应路由实现 |
| `POST` | `/api/contests/:id/create-makeup-homework` | 从已结束活动创建固定原题版本的独立 Assignment 补题草稿 |
| `POST` | `/api/contests/:id/finish` | 见对应路由实现 |
| `POST` | `/api/contests/:id/problems` | 见对应路由实现 |
| `GET` | `/api/contests/:id/rejudge/preview` | 见对应路由实现 |
| `GET` | `/api/contests/:id/submission-users` | 见对应路由实现 |
| `POST` | `/api/contests/:id/rejudge` | 见对应路由实现 |
| `POST` | `/api/contests/:id/start` | 见对应路由实现 |
| `POST` | `/api/contests/:id/submit` | 创建活动本地提交；可用 `inputFilename/outputFilename` 独立选择提交级文件 IO |
| `POST` | `/api/contest-participant-candidates` | 查询当前比赛范围内可直接加入或邀请的参赛候选人 |
| `POST` | `/api/contest-invitations/:invitationId/actions` | 受邀用户接受或拒绝私有比赛邀请 |
| `POST` | `/api/users/:id/reset-password` | 见对应路由实现 |
| `POST` | `/api/users/platform-admin` | 见对应路由实现 |
| `POST` | `/api/workspaces/organization-invitations/:id/:action` | 见对应路由实现 |
| `POST` | `/api/workspaces/organizations/:id/invitations` | 见对应路由实现 |
| `PUT` | `/api/auth/password` | 见对应路由实现 |
| `PUT` | `/api/auth/profile` | 见对应路由实现 |
| `PUT` | `/api/oj-accounts/:id` | 见对应路由实现 |
| `PUT` | `/api/oj-fetcher/platforms/:platform/config` | 见对应路由实现 |
| `PUT` | `/api/organizations/:organizationId/members/campus` | 见对应路由实现 |
| `PUT` | `/api/organizations/:organizationId/members/campus/announcement` | 见对应路由实现 |
| `PUT` | `/api/organizations/:organizationId/members/students/:profileId` | 见对应路由实现 |
| `PUT` | `/api/organizations/:organizationId/members/students/:profileId/status` | 见对应路由实现 |
| `PUT` | `/api/organizations/:organizationId/members/teachers/:profileId` | 见对应路由实现 |
| `PUT` | `/api/organizations/:organizationId/members/teachers/:profileId/status` | 见对应路由实现 |
| `PUT` | `/api/platform/organizations/:organizationId` | 见对应路由实现 |
| `PUT` | `/api/platform/organizations/:organizationId/principal` | 见对应路由实现 |
| `PUT` | `/api/problem-lists/:id` | 见对应路由实现 |
| `PUT` | `/api/problem-lists/:id/sections/reorder` | 见对应路由实现 |
| `PUT` | `/api/problem-lists/entries/:entryId` | 见对应路由实现 |
| `PUT` | `/api/problem-lists/sections/:sectionId` | 见对应路由实现 |
| `PUT` | `/api/problem-lists/sections/:sectionId/entries/reorder` | 见对应路由实现 |
| `PUT` | `/api/problems/:id` | 见对应路由实现 |
| `PUT` | `/api/problems/:id/judge-config` | 见对应路由实现 |
| `PUT` | `/api/problems/:id/note` | 见对应路由实现 |
| `PUT` | `/api/problems/:id/statements/:statementId/visibility` | 见对应路由实现 |
| `PUT` | `/api/teams/:id` | 见对应路由实现 |
| `PUT` | `/api/teams/:id/announcement` | 见对应路由实现 |
| `PUT` | `/api/contests/:id` | 见对应路由实现 |
| `PUT` | `/api/contests/:id/end-time` | 见对应路由实现 |
| `PUT` | `/api/contests/:id/problems/:problemId` | 见对应路由实现 |
| `PUT` | `/api/contests/:id/problems/:problemId/note` | 见对应路由实现 |
| `PUT` | `/api/contests/:id/problems/reorder` | 见对应路由实现 |
| `PUT` | `/api/contests/:id/record` | 见对应路由实现 |
| `GET` | `/api/training-sessions` | 按校园或团队范围查询当前用户可访问的训练 |
| `POST` | `/api/training-sessions` | 单页创建训练容器与第一阶段 |
| `POST` | `/api/training-sessions/participant-candidates` | 按当前校园或团队权限查询可直接加入或邀请的候选学员 |
| `POST` | `/api/training-invitations/:id/actions` | 受邀学员接受或拒绝训练邀请 |
| `GET` | `/api/training-sessions/:id` | 获取按身份裁剪的训练容器、阶段和历史 |
| `PATCH` | `/api/training-sessions/:id/visibility` | 管理者按 revision CAS 更新训练默认来源、题解和管理员排名设置 |
| `GET` | `/api/training-sessions/:id/group-content` | 按阶段与分组一次返回权限裁剪后的题面、题解和附件快照 |
| `GET` | `/api/training-sessions/:id/problem-content` | 按阶段、分组和稳定题目身份读取不可变题面、权限裁剪后的题解与附件快照 |
| `GET` | `/api/training-sessions/:id/problem-files/:fileId` | 重新校验训练、阶段、分组和题目范围后读取快照引用的私有 PDF、图片或附件 |
| `POST` | `/api/training-sessions/:id/stages` | 使用统一阶段编辑契约创建待执行阶段 |
| `PUT` | `/api/training-sessions/:id/stages/:stageId` | 更新待执行阶段或允许修改的阶段字段 |
| `DELETE` | `/api/training-sessions/:id/stages/:stageId` | 删除尚未开始的阶段 |
| `POST` | `/api/training-sessions/:id/stages/:stageId/commands` | 开始、暂停、继续、延时、结束阶段，或原子结束当前阶段并开始下一阶段 |
| `POST` | `/api/training-sessions/:id/focus-commands` | 开始或结束课堂聚焦 |
| `GET` | `/api/training-sessions/:id/drafts/:sessionProblemId` | 获取稳定训练题目的代码草稿 |
| `PUT` | `/api/training-sessions/:id/drafts/:sessionProblemId` | 按 revision 保存稳定训练题目草稿 |
| `POST` | `/api/training-sessions/:id/heartbeat` | 上报当前稳定训练题目的有效活跃时间 |
| `POST` | `/api/training-sessions/:id/submit` | 校验当前阶段与分组有效题集并创建训练提交 |
| `GET` | `/api/training-sessions/:id/coach-dashboard` | 获取教师实时课堂进度 |
| `GET` | `/api/training-sessions/:id/peer-progress` | 获取按所选阶段与分组赛制计算的服务端分页排名和逐题进度 |
| `GET` | `/api/training-sessions/:id/submissions` | 按阶段、分组、题目、学生、结果、语言与历史范围分页读取评测记录；学生强制仅本人 |
| `GET` | `/api/training-sessions/:id/submissions/:submissionId` | 在真实训练活动上下文中二次鉴权并读取单条提交详情 |
| `GET` | `/api/training-sessions/:id/problem-submissions` | 按阶段、分组、学生和题目读取该阶段及此前提交；保留给逐格查询适配 |
| `GET` | `/api/training-sessions/:id/problem-non-submitters` | 仅训练管理者按题目分页读取本阶段未提交学生 |
| `GET` | `/api/training-sessions/:id/report` | 获取阶段、分组和学员过程报告 |
| `GET` | `/api/training-sessions/:id/events` | 获取可补偿的训练 SSE 事件流 |
| `PUT` | `/api/users/:id/status` | 见对应路由实现 |
| `GET` | `/api/problems/:id/checker` | 题目 Checker 文件列表 |
| `GET` | `/api/problems/:id/checker/:fileName/download` | 下载 Checker 源码 |
| `POST` | `/api/problems/:id/checker` | 上传 Checker 源码 |
| `DELETE` | `/api/problems/:id/checker/:checkerId` | 删除 Checker 源码 |
| `GET` | `/api/problems/:id/my-content` | 获取自己的题面、题解及可共享校园 |
| `GET` | `/api/problems/:id/content-options` | 获取创建活动时可选用的题面与题解 |
| `PUT` | `/api/problems/:id/my-content/:kind` | 保存自己的 Markdown 题面或题解 |
| `PUT` | `/api/problems/:id/my-content/:kind/shares` | 设置个人内容的平台/校园共享范围 |
| `POST` | `/api/problems/:id/my-content/:kind/pdf` | 上传自己的 PDF 题面或题解 |
| `DELETE` | `/api/problems/:id/my-content/:kind` | 删除自己的当前版本；既有活动快照不受影响 |
| `GET` | `/api/contests/:id/problems/:contestProblemId/my-content` | 从活动上下文读取自己的版本 |
| `PUT` | `/api/contests/:id/problems/:contestProblemId/content/:kind` | 管理员编辑活动 Markdown 并创建新 revision |
| `GET` | `/api/contests/:id/problems/:contestProblemId/content-options` | 管理员获取活动可选内容与当前快照 |
| `GET` | `/api/contests/:id/problems/:contestProblemId/content-options/:optionKey/preview` | 管理员预览候选内容 |
| `GET` | `/api/contests/:id/problems/:contestProblemId/content-options/:optionKey/file` | 管理员预览候选 PDF |
| `PUT` | `/api/contests/:id/problems/:contestProblemId/content-selection` | 选择活动题面与题解并追加不可变快照 |
| `GET` | `/api/contests/:id/problems/:contestProblemId/content/:kind/file` | 读取活动当前 PDF 快照 |
| `POST` | `/api/blogs` | 创建可覆盖编辑的知识文章草稿 |
| `GET` | `/api/blogs` | 分页查询本人文章和草稿；已删除文章不进入普通列表 |
| `GET` | `/api/blogs/:id` | 按当前版本可见范围读取博客；作者额外获取草稿 |
| `PATCH` | `/api/blogs/:id/draft` | 使用 expectedRevision CAS 更新正文、结构化引用、系列和标签草稿 |
| `POST` | `/api/blogs/:id/publish` | 解析固定引用、执行可见性 fail-closed 检查并发布不可变新版本 |
| `DELETE` | `/api/blogs/:id` | 作者删除文章；文章从列表和公开页面移除，已发布版本与审计记录保留 |
| `GET` | `/api/blogs/:id/versions` | 仅列出当前读者有权读取的历史版本 |
| `GET` | `/api/blogs/:id/versions/:versionId` | 按该版本发布时固定可见范围读取不可变内容 |
| `GET` | `/api/blogs/:id/references` | 读取当前可见版本的结构化事实引用 |
| `POST` | `/api/blogs/:id/versions/:versionId/convert-to-solution-contribution` | 复制固定 Blog Version 为独立 SolutionContribution 草稿，不直接生成正式题解 |
| `POST` | `/api/blog-drafts/from-contest/:trainingId` | 从本人已结算 Standing Snapshot 创建比赛复盘草稿 |
| `POST` | `/api/blog-drafts/from-solution/:solutionVersionId` | 从有权读取的固定题解版本创建学习博客草稿 |
| `GET` | `/api/problems/:problemId/blogs` | 基于 BlogReference 反向查询当前读者可见的题目相关博客 |
| `GET` | `/api/contests/:contestId/blogs` | 基于固定榜单/Rating 引用反向查询比赛复盘 |
| `GET` | `/api/solutions/:solutionId/related-blogs` | 反向查询固定题解版本相关博客 |
| `GET` | `/api/users/:userId/blogs` | 分页查询指定作者对当前读者可见的已发布博客 |
| `POST` | `/api/blog-series` | 创建个人或组织范围内名称规范化唯一的博客系列 |
| `GET` | `/api/blog-series` | 分页查询本人可管理博客系列 |
| `GET` | `/api/blog-series/:seriesId` | 按系列可见范围读取有序文章，并二次裁剪不可读条目 |
| `PATCH` | `/api/blog-series/:seriesId` | 作者使用 expectedRevision CAS 更新系列元数据和可见范围 |
| `PUT` | `/api/blog-series/:seriesId/entries` | 作者按完整 postIds 集合事务重排系列文章 |
| `GET` | `/api/blog-tags` | 获取可使用的系统标签与本人作者标签 |
| `POST` | `/api/blog-tags` | 在本人命名空间创建或复用 NFKC 规范化唯一标签 |
| `POST` | `/api/platform/blog-tags` | 超管或平台管理员创建或复用受控系统标签 |
| `GET` | `/api/blog-tags/:tagId/blogs` | 通过标签反向查询当前读者可见的已发布博客 |

## 学校品牌与专属入口

| 方法 | 路径 | 权限与行为 |
|---|---|---|
| `GET` | `/api/public/organization-entries/:slug` | 公开读取活动学校当前名称、品牌与加入策略；旧地址、隔离或停用学校返回 404 |
| `GET` | `/api/public/organization-entries/by-organization/:organizationId` | 匿名进入组织工作区时按数字组织 ID 查询当前组织入口；隔离或停用组织返回 404 |
| `POST` | `/api/organization-branding/drafts/:kind` | 已登录账号上传头像、横向 LOGO 或横向横幅，multipart 文件仅保留规范化 WebP 草稿 |
| `GET` | `/api/organization-branding/drafts/:fileId` | 上传账号读取尚未提交的私有预览 |
| `GET` | `/api/organizations/:organizationId/branding` | 学校设置能力或平台管理者读取品牌和并发版本 |
| `PATCH` | `/api/organizations/:organizationId/branding` | 提交 `slug`、`avatarFileId`、`logoFileId` 中至少一项及 `expectedVersion`；版本或分享地址冲突返回 409 |

创建学校申请和超管直接创建学校的请求均新增必填 `avatarFileId`、`logoFileId`；文件必须属于请求账号的有效草稿。历史学校不强制补图。两条创建路径均在原创建事务内绑定素材，不接受客户端 URL。修改分享地址后，旧地址立即失效；登录、注册与邀请码流程只解析当前地址。

## 组织注册与一次性注册链接

| 方法 | 路径 | 行为 |
|---|---|---|
| `POST` | `/api/auth/captcha` | 获取登录、注册或恢复用途的两分钟验证码 |
| `POST` | `/api/auth/register` | 验证码必填；个人或组织邀请、审核制注册；恢复码只在响应展示 |
| `POST` | `/api/auth/recovery` | 恢复码和验证码一次核销，重设密码并撤销旧会话 |
| `POST` | `/api/organizations/:organizationId/registration-invitations` | 负责人或授权教师批量签发一次性注册链接 |
| `GET` | `/api/organizations/:organizationId/registration-invitations` | 管理者分页查看状态；教师仅见本人签发的学员注册链接 |
| `POST` | `/api/organizations/:organizationId/registration-invitations/:id/revoke` | 撤销未使用邀请码 |
| `POST` | `/api/organization-entries/:slug/redeem-invitation` | 已登录普通账号兑换对应组织注册链接 |

组织入口标识仅用于解析组织，不能当作授权凭据。负责人交接接口采用提议、接受或拒绝三步状态；提议未被接受前不切换负责人权限。验证码、一次性注册链接和恢复码原文不进入列表响应或审计日志。注册链接列表支持 page、pageSize、total、totalPages 和 hasMore，避免大批量记录被静默截断。

## 训练阶段容器 API

训练 Session 只保存长期存在的训练范围、标题和当前阶段指针。每个 Stage 独立拥有生命周期、时限、分组、组内赛制与题目；首阶段和后续阶段使用同一编辑契约。训练题目身份在 Session 内稳定，题面、题解和附件使用训练创建时的不可变快照；教师通过统一的阶段与分组范围查看完整题目内容、逐人逐题进度矩阵和相关提交。课堂聚焦同样绑定当前阶段与目标组，全部分组仅允许选择稳定题目身份的交集。阶段成员和题目访问事实用于恢复历史草稿、提交与进度。所有结构写入和课堂命令均在训练事务锁内使用 `statusRevision` 防止并发覆盖。

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/training-sessions` | 按校园或团队范围查询当前用户可访问的训练 |
| `POST` | `/api/training-sessions` | 单页创建训练容器与第一阶段 |
| `POST` | `/api/training-sessions/participant-candidates` | 按当前校园或团队权限查询可直接加入或邀请的候选学员 |
| `POST` | `/api/training-invitations/:id/actions` | 受邀学员接受或拒绝训练邀请 |
| `GET` | `/api/training-sessions/:id` | 获取按身份裁剪的训练容器、阶段和历史 |
| `GET` | `/api/training-sessions/:id/group-content` | 按阶段与分组一次返回权限裁剪后的题面、题解和附件快照 |
| `GET` | `/api/training-sessions/:id/problem-content` | 按阶段、分组和稳定题目身份读取不可变题面、权限裁剪后的题解与附件快照 |
| `GET` | `/api/training-sessions/:id/problem-files/:fileId` | 重新校验训练、阶段、分组和题目范围后读取快照引用的私有 PDF、图片或附件 |
| `POST` | `/api/training-sessions/:id/stages` | 使用统一阶段编辑契约创建待执行阶段 |
| `PUT` | `/api/training-sessions/:id/stages/:stageId` | 更新待执行阶段或允许修改的阶段字段 |
| `DELETE` | `/api/training-sessions/:id/stages/:stageId` | 删除尚未开始的阶段 |
| `POST` | `/api/training-sessions/:id/stages/:stageId/commands` | 开始、暂停、继续、延时、结束阶段，或原子结束当前阶段并开始下一阶段 |
| `POST` | `/api/training-sessions/:id/focus-commands` | 开始或结束课堂聚焦 |
| `GET` | `/api/training-sessions/:id/drafts/:sessionProblemId` | 获取稳定训练题目的代码草稿 |
| `PUT` | `/api/training-sessions/:id/drafts/:sessionProblemId` | 按 revision 保存稳定训练题目草稿 |
| `POST` | `/api/training-sessions/:id/heartbeat` | 上报当前稳定训练题目的有效活跃时间 |
| `POST` | `/api/training-sessions/:id/submit` | 校验当前阶段与分组有效题集并创建训练提交 |
| `GET` | `/api/training-sessions/:id/coach-dashboard` | 获取教师实时课堂进度 |
| `GET` | `/api/training-sessions/:id/peer-progress` | 获取按所选阶段与分组赛制计算的服务端分页排名和逐题进度 |
| `GET` | `/api/training-sessions/:id/submissions` | 按阶段、分组、题目、学生、结果、语言与历史范围分页读取评测记录；学生强制仅本人 |
| `GET` | `/api/training-sessions/:id/submissions/:submissionId` | 在真实训练活动上下文中二次鉴权并读取单条提交详情 |
| `GET` | `/api/training-sessions/:id/problem-submissions` | 按阶段、分组、学生和题目读取该阶段及此前提交；保留给逐格查询适配 |
| `GET` | `/api/training-sessions/:id/problem-non-submitters` | 仅训练管理者按题目分页读取本阶段未提交学生 |
| `GET` | `/api/training-sessions/:id/report` | 获取阶段、分组和学员过程报告 |
| `GET` | `/api/training-sessions/:id/events` | 获取可补偿的训练 SSE 事件流 |

| `GET` | `/api/oj-fetcher/settings` | 读取 OJ 抓取配置（需平台管理权限） |


组织工作台通过组织范围的 Inbox 接口返回待办任务、真实计数和操作深链，前端不应把截断列表当作总量。负责人交接使用提议、接受、拒绝接口。\n\n## 组织资料接口

组织资料接口返回 organizationType、公共资料和判别联合 profile。profile.type=school 返回学校类型、办学性质和学制；training_institution 返回培训方向；coach_studio 返回工作室方向。公告统一读写 Organization.announcement，联系方式继续按权限脱敏。\n

### 题目就绪与作业预检

题目选择使用 `POST /api/problem-selection/readiness`。请求包含 `problemIds`（1 至 100 个数字资源 ID）和 `purpose`（`teaching` 或 `assignment`），响应逐题返回 `ready`、`pending` 或 `not_ready`、原因码、中文提示和检查时间。

组织题单创建作业前调用 `POST /api/problem-lists/:id/assignment-preflight`。存在阻断项时不得创建作业；正式发布还会在事务内复核 Stable 数据身份。

预检与 `POST /api/problem-lists/:id/create-assignment` 共用 `sectionIds` 和 `entryCategories` 范围：章节使用数字编号，条目使用既有独立字符串编号；分类只接受必做、选做、挑战的固定枚举。选定范围最多 500 道题，保持题单原顺序；越界、重复题目和重复分类返回 422。创建额外提交团队与起止时间，成功返回 201、数字 `assignmentId` 和 `DRAFT`，不直接发布。未指定范围表示全部章节；未指定分类默认必做。

### 题目标签、评价与教学用途

标签语义审核与题目难度、评测质量及成绩独立。字典生命周期写操作统一经过管理接口，所有变更保存不可变评价记录；题解、题单与训练标签必须携带唯一且实际有权访问的上下文。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/problem-tags/taxonomies` | 读取当前可见体系版本 |
| `GET` | `/api/problem-tags/review-queue` | 管理者分页读取题目级候选审核队列 |
| `GET` | `/api/problem-tags` | 分页查询标签及六维语义定义 |
| `GET` | `/api/problems/:id/tags` | 读取题目已审核标签及本人有权查看的候选 |
| `POST` | `/api/problems/:id/tags/auto-generate` | 平台管理员按服务端题面规则生成并生效，记录自动评价；不接收客户端标签或状态 |
| `POST` | `/api/problems/:id/tags/proposals` | 有权贡献者提交题目级候选及证据 |
| `PATCH` | `/api/problems/:id/tags/:assignmentId` | 按编辑基准修订候选并追加记录 |
| `POST` | `/api/problems/:id/tags/:assignmentId/evaluate` | 题目管理者逐项审核，禁止自审与过期版本覆盖 |
| `GET` | `/api/problems/:id/tags/evaluations` | 题目管理者读取完整评价历史 |
| `GET` | `/api/problem-tags-admin/taxonomies` | 平台标签管理读取体系及历史 |
| `POST` | `/api/problem-tags-admin/taxonomies` | 创建含六维定义的体系草稿 |
| `PATCH` | `/api/problem-tags-admin/taxonomies/:id` | 按版本修改体系定义并留痕 |
| `POST` | `/api/problem-tags-admin/taxonomies/:id/publish` | 发布已具备有效标签的体系 |
| `POST` | `/api/problem-tags-admin/taxonomies/:id/archive` | 归档体系，保留全部引用 |
| `GET` | `/api/problem-tags-admin/tags` | 分页查询管理字典 |
| `POST` | `/api/problem-tags-admin/tags` | 创建字典草稿 |
| `GET` | `/api/problem-tags-admin/tags/:id` | 读取字典完整定义 |
| `PATCH` | `/api/problem-tags-admin/tags/:id` | 修改定义、条件与证据示例 |
| `POST` | `/api/problem-tags-admin/tags/:id/activate` | 启用标签并保存评价 |
| `POST` | `/api/problem-tags-admin/tags/:id/deprecate` | 废弃标签，不物理删除 |
| `POST` | `/api/problem-tags-admin/tags/:id/merge` | 同体系同维度合并，保留原标签与快照 |
| `GET` | `/api/problem-tags-admin/tags/:id/prerequisites` | 查询知识前置关系 |
| `PUT` | `/api/problem-tags-admin/tags/:id/prerequisites` | 更新 K 知识依赖，拒绝循环 |
| `GET` | `/api/problem-tags-admin/history` | 分页读取不可修改的字典评价历史 |
| `GET` | `/api/problem-tags-admin/legacy-audit` | 只读审计旧题解标签原值 |
| `POST` | `/api/problem-tags-admin/legacy-import` | 幂等记录原值映射，仅生成待审核题解候选 |
| `POST` | `/api/contextual-learning-tags/read` | 按实际题解、题单条目或训练阶段权限读取标签 |
| `POST` | `/api/contextual-learning-tags/proposals` | 提交有权上下文的候选与教学目标证据 |
| `POST` | `/api/contextual-learning-tags/reviews` | 审核上下文候选并追加评价 |
| `POST` | `/api/contextual-learning-tags/history` | 管理者读取该上下文的评价历史 |

题库列表支持 `tagK/tagS/tagT/tagP/tagQ/tagL` 逗号分隔标签 ID，同维度 OR、跨维度 AND；默认包含后代，`includeDescendants=false` 关闭。L 筛选必须另传唯一的 `tagProblemListId` 或 `tagTrainingRoundId`，后端实时校验题单或阶段访问范围，不允许全局枚举教学安排。

### 平台题目难度

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/problem-difficulty/standard` | 登录后读取版本定义及真实校准进度 |
| `POST` | `/api/problem-difficulty/standard/publish` | 平台管理者发布；50题独立双人校准及15档正反例不足时拒绝 |
| `GET` | `/api/problems/:id/difficulty` | 按题目可见性读取当前等级，旧值与来源证据仅管理者可见 |
| `GET` | `/api/problems/:id/difficulty/evaluations` | 管理者读取历史，贡献者仅本人；独立校准前隐藏他人校准结论 |
| `POST` | `/api/problems/:id/difficulty/evaluations` | 建议、确认、需复核、校准，要求原 revision、basisHash 和稳定幂等键 |

题库查询支持 difficultyMin、difficultyMax、difficultyPending，单档使用相同上下限；范围按等级序号而非字典序计算，并在总数与分页前生效。正式等级只能通过评价接口变更，题目内容保存和外部抓取不能覆盖已确认值。

## 贡献授权与个人主页补充索引

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/auth/profile/privacy` | 读取本人个人主页隐私设置 |
| `PATCH` | `/api/auth/profile/privacy` | 修改本人个人主页隐私设置 |
| `GET` | `/api/users/:userId/profile/overview` | 按可见性规则读取个人主页概览；他人只读公开内容 |
| `POST` | `/api/problems/:id/judge-programs/:programId/versions/:versionId/clone` | 将已有不可变程序版本复制为新草稿，不覆盖或自动启用原版本 |
| `GET` | `/api/problems/contributor-grants/mine` | 读取本人有效题目贡献授权 |
| `GET` | `/api/problems/:id/contributor-grants` | 题目管理者读取授权列表 |
| `GET` | `/api/problems/:id/contributor-grants/audit-logs` | 题目管理者读取贡献授权审计 |
| `POST` | `/api/problems/:id/contributor-grants` | 题目管理者创建指定范围与预设的贡献授权 |
| `PATCH` | `/api/problems/:id/contributor-grants/:grantId` | 按授权 revision 更新预设、到期或备注 |
| `POST` | `/api/problems/:id/contributor-grants/:grantId/revoke` | 按授权 revision 和原因撤销贡献授权 |
| `GET` | `/api/problems/:id/judge-program-capabilities` | 读取当前用户本题程序操作能力 |
| `GET` | `/api/problems/:id/judge-program-reviews` | 读取有权查看的程序版本审核记录 |

## 运维上报配置

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/admin/ops-reporting-targets` | 仅超级管理员读取按环境与节点列出的期望地址、Token 配置状态和应用回执；不返回 Token |
| `PUT` | `/api/admin/ops-reporting-targets/:environment/:nodeId` | 仅超级管理员按 revision CAS 更新上报地址 |
| `POST` | `/api/admin/ops-reporting-targets/:environment/:nodeId/token` | 仅超级管理员轮换 Token；明文只在受控同步链路中短暂使用，不进入浏览器响应或审计 |
| `GET` | `/api/internal/ops-reporting/desired` | 仅回环地址上的受控同步器读取目标期望配置；需要机器 Token |
| `POST` | `/api/internal/ops-reporting/ack` | 受控同步器回报应用版本和结果 |
| `POST` | `/api/internal/ops-reporting/bootstrap` | 受控同步器首次导入当前 Agent 地址和 Token；仅在目标尚未注册时创建 |
| `POST` | `/api/problems/:id/judge-programs/:programId/versions/:versionId/review` | 提交已验证程序版本进行独立审核 |
| `POST` | `/api/problems/:id/judge-program-reviews/:reviewId/approve` | 独立审核者批准程序版本并记录意见 |
| `POST` | `/api/problems/:id/judge-program-reviews/:reviewId/reject` | 独立审核者退回程序版本并记录意见 |

## 作业进度与评测跟踪补充

- `GET /api/assignments/:id/submission-activity`：原资源读权限，响应为 `{ pending, awaitingProjection, version }`，private/no-store。不写入进度，不返回提交列表或源码。
- `GET /api/assignments/:id/problems/:assignmentProblemId/languages`：原资源读权限及题目归属，返回 `{ languages, defaultLanguage, reason }`。reason为配置无效、无交集或节点不可用；列表来自当前连接能力，不是缓存数据库能力兜底。提交再次验证，失效语言返回422，节点不可用返回503。
- `GET /api/assignments/:id/progress`：仅管理者，默认page=1/pageSize=40，上限100。计数和页项在同一只读快照中生成；q限定账号与本组织姓名，state为原状态枚举的OR条件，problemId必须属于当前作业。无查询参数仍分页，不再返回全班旧摘要。
- 作业列表只返回轻量元数据及真实数量；已发布管理工作台的名单预览限40人，完整收件人通过矩阵分页；学生只读本人事实。草稿编辑仍保留原完整名单与并发规则。
| `GET` | `/api/assignments/:id/submissions` | 按作业权限分页读取提交记录，支持题目、用户、结果和语言筛选 |
