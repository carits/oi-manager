---
status: current
audience: development, operations
last_verified: 2026-11-17
source_of_truth: application entrypoints, deploy/systemd, runtime audit, Prisma schema
---

# 系统架构

## 本人学习待办聚合

个人主页通过账号私有的 `GET /api/me/learning-tasks` 聚合现有 AssignmentRecipient、AssignmentCorrection 和当前 TrainingSessionParticipant；组织学生首页通过 `/api/me/organization-learning-tasks` 复用同一服务并限定当前组织，不新增任务表或第二套学习状态机。聚合只读取本人有效组织授权、实际分配和已发布时间；撤权、停用组织、未确认分组及未启动阶段不进入待办。订正保留原作业题目身份，训练只使用当前已确认分组内的有效题目，不暴露其他组或后续阶段。

每类查询有界读取，最多返回 100 项并明确标记还有更多；前端使用已有待办排序、局部加载和错误组件，不把失败当作空结果。链接必须进入原组织作业或原训练阶段；真正读取、提交时仍由所属领域重新鉴权。个人公开档案不包含此私有聚合。旧 `/api/me/homeworks` 改复用作业列表领域授权，不再把团队成员身份当作已经分配作业的证明。

## 产品与领域边界

比赛资料与训练资料分别由所属活动领域鉴权，使用独立数字资源引用私有 File；通用文件读取同样校验活动开放时间、有效参与关系和撤下状态。题目配套文件不与整场资料混排：比赛实时读取题库文件，训练沿用已授权阶段、分组中的文件快照。这一拆分不进入 Judge 任务或成绩计算。

OI Manager 是面向 OI 教学与竞赛训练的一体化管理与评测平台，保持“模块化单体 Server + 独立 Judge Runtime”：

```text
Education Domain                 Judge Domain
Organization / Team             Problem / Stable + Evolving slots
Student / Teacher               Submission / JudgeRun / JudgeAttempt
Training / Contest              ACM/OI / Checker / Hack / Rejudge
ProblemList / Growth            Judge scheduling / result projection
```

不引入微服务、Kafka、全量 Event Sourcing 或独立消息中间件。领域复杂度通过模块、不可变版本、状态机、数据库事务、CAS 和租约收口。

全库资源 ID 数字化仍在独立开发分支：当前只完成比赛主键的隔离数据演练和对应应用契约调整。用户、组织、题目、团队及 Judge 数据目录等尚未整体切换；正式服务与数据保持原身份，不能混用开发分支 Prisma Client 或将局部演练作为部署依据。

## 生产运行拓扑

```mermaid
flowchart LR
  Browser["Browser"] -->|HTTPS :443 / HTTP :80→443| Nginx["Nginx"]
  Nginx -->|Web :3000| Web["Next.js Web"]
  Nginx -->|/api and /ws| Router["Stable API Router :3002"]
  Web -->|same-origin /api| Router
  Router --> Blue["API blue :3302"]
  Router --> Green["API green :3303"]
  Blue --> DB[("PostgreSQL")]
  Green --> DB
  Blue --> Blob["Content-addressed local objects"]
  Green --> Blob
  Worker["Background Worker"] --> DB
  Judge["Judge Client"] -->|WebSocket through Router| Router
  Judge -->|HTTP loopback :5050| Sandbox["go-judge"]
```

- Nginx、Web、Router、两个 API slot、Worker 与 Judge 由 systemd 管理。
- PostgreSQL 与 go-judge 由 Docker 管理并使用 `unless-stopped`。
- Router 固定监听回环地址 `3002`，一条既有 HTTP/WebSocket 连接固定到同一上游 slot。
- API 提升先启动候选 slot、执行 readiness，再原子切换 Router；旧 API drain 后以 WebSocket 1012 让 Judge 重连。
- 正式域名 `carits.top` 与 `www.carits.top` 使用 Let's Encrypt TLS；HTTP 返回 308，证书由 certbot timer 自动续期并在成功后校验、reload Nginx。

## 学校品牌草稿维护

学校品牌上传经图片解码和 WebP 规范化，先以私有 File 草稿保存。每日维护任务回收超过 48 小时且未被待审核创建申请引用的草稿，以及更新、拒绝或撤销后已标记删除的素材；待审核图片不能提前清理。文件删除失败由维护日志记录并在下次运行重试。品牌数据归属和权限规则见 [组织与学校领域](modules/ORGANIZATION.md)。

## 共享 API 契约

`packages/contracts` 统一导出业务请求、响应及纯数据规则；测试数据唯一配对规则由题目领域维护，前后端使用同一实现，不属于新的基础设施服务。开发分支新增题目写任务、本人贡献任务和原请求查询契约，仍落在既有 Problem、Contribution 与 Judge 边界中；不新增 Schema、队列或运行拓扑。具体状态与权限以各领域归属文档为准，当前部署未改变。

## Server 模块契约

`apps/server/src/modules/<domain>` 是业务规则的唯一落点。`routes/` 仅作为迁移期 HTTP adapter：

- 允许：解析请求、DTO 校验、认证上下文、调用 application service、映射响应。
- 禁止新增：Prisma 写入、事务、文件操作、Judge 调度、业务状态转换和资源权限决策。

现有历史路由采用 Strangler 方式逐个迁入模块，不进行一次性重写。

## Submission 与 Judge 生命周期

```text
Submission (用户提交意图，基本不可变)
  ├─ JudgeRun #1 NORMAL
  │    └─ JudgeAttempt #1
  └─ JudgeRun #2 REJUDGE
       ├─ JudgeAttempt #1 INFRA_ERROR
       └─ JudgeAttempt #2 ...
```

- `Submission` 保存用户、代码、语言、题目和活动上下文。
- `JudgeRun` 固定一次逻辑评测实际取得的 slot、fencing token、graph/config hash 和最终结果，并持有 Reader 直至终态。
- `JudgeAttempt` 保存一次物理执行的 owner、fencing token、租约、分段时间与终态。
- 分段时间明确为 Queue、Dispatch、Compile、Run、Persist、Total，并由 `judge:slo` 按最近窗口检查 P95、基础设施错误率和卡住任务。
- 重测创建新的 Run；基础设施重试创建新的 Attempt，不重开终态 Attempt。
- Judge 已完成写入收口：Submission 保存提交意图和 current Run 指针，领取、回传、基础设施重试和重测只写 Run/Attempt；所有用户可见读取与聚合从 CurrentJudgeRun 获取结果，缺 Run 会 fail closed。远端代码归档已退役，旧结果镜像列进入物理删列审计，不再承担读取职责。

详细状态和迁移阶段见 [Judge 领域模型](./JUDGE_DOMAIN.md)。

## 测试数据、Hack 与存储

- `ProblemTestSetSlot` 只允许 Stable 与可选 Evolving；没有历史版本、latest 指针或 revisionId。槽引用内容寻址 `TestdataObject` 并使用确定性 manifest/物化目录。
- Writer 关闭 `(problem, slot)` gate 后等待 Reader 清空，再原子替换当前槽；新 Reader 在 Writer 排队期间被阻止。Contest 长期读取 Stable，Training 只有在明确存在 Evolving 槽时才读取 Evolving，缺失时使用 Stable；若 Evolving 已存在但处于损坏、检查中或不可用状态，必须返回该状态，不能静默回退到 Stable；Assignment 每次提交读取 Stable。
- 有效 Hack 通过 Validator/Classifier/STD/双评测后形成 `TestcaseCandidate`；Candidate 经私有语料评估和 Selector 后串行写入 Evolving。Promotion 只在临时文件中捕获/验证 Evolving，成功后原子更新 Stable，不形成第三版本。
- BlobStore 应用端口将本地内容寻址实现与未来 OSS、S3 或 MinIO 隔离；外部存储上线前本地实现仍是事实源。

## 后台任务边界

- Scheduler/Coordinator 负责必须全局唯一的 Cron 与账号验证，并持有 PostgreSQL advisory leader lock；生产兼容 unit 名为 `oi-manager-worker.service`。
- 可并行 `oi-manager-executor@N` 使用逐任务 session advisory lease；JudgeRun 队列继续使用行锁、`SKIP LOCKED`、lease 和 fencing token。
- HTTP adapter 边界由静态门禁约束：现有 legacy 债务记录为只减不增基线，新 adapter 不得直接访问 Prisma、事务、文件系统或 Judge Runtime。
- 当前后台进程仍包含迁移期单例任务；拆分过程保持同一 Worker systemd 单元，完成后才允许增加 Executor 实例。

## 失败与一致性边界

- PostgreSQL 不可用：不得回退其他数据库；结果持久化保留 owner 并有界重试。
- Judge/go-judge 断线：基础设施错误不得映射为用户 CE/RE；Attempt 失效后创建重试 Attempt。
- 旧或重复 Judge 回传：只能终结匹配 fencing token/owner 的 Attempt，不能覆盖当前 Run。
- API 蓝绿并存：数据库 advisory lock、CAS、唯一约束和状态机共同保证单次 finalization。
- 文件与数据库：先写隔离 pending/object，数据库事务发布 manifest，失败清理孤儿；定期 GC 只删除无引用对象。

## Ops 只读运行身份（源码新增，待统一验收）

在拆分基线 11d3ae9c 的独立功能分支新增进程身份。制品内 apps/server/release-identity.json 与 apps/web/release-identity.json 固定四项：schemaVersion=1、component、准确 commit、组件内容摘要 releaseId。API、Scheduler、每个 Executor 必须来自各自组件的隔离制品；不能用另一组件的清单或 package version。没有/非法清单时返回 missing/invalid 和 null，不借环境变量或全局 current 补值。

API 在应用构造/监听前捕获；Web 通过 Next.js 15 instrumentation 的 register 在新服务启动时捕获，并用本进程不可覆盖的共享状态供 GET /ops-version 查询。版本文件在启动后改变不会改变已捕获身份；启动钩子未执行时接口返回 uninitialized/503，首次请求不读磁盘补绿。Web 响应 no-store；文件读取有四 KiB上界，拒绝链接、额外字段及组件错配。Next.js 钩子的具体约定见 https://nextjs.org/docs/15/app/api-reference/file-conventions/instrumentation。

GET /api/readiness 保留原数据库就绪语义，增补可空的 release 和 runtime。数据库 ready 不等于制品可信或已经可发布；旧响应在共享契约中仍可解析，但 Ops 的新门禁不能用缺少运行身份的旧响应放行。API 排空会保留同一 processBootId 并标记 draining；不凭数据库 ready 放行该实例。

每个实际进程记录 component/instance、processBootId、PID、捕获时间 startedAt、观测时间 observedAt 和运行阶段。Linux 另记录内核 boot UUID 与 /proc/self/stat 的进程起点 ticks；未知为 null。Ops 将记录与 systemd MainPID/UID、实际 cwd、已安装清单的 commit/内容摘要、三十秒新鲜度和实际 /proc 起点核对，防止 PID 复用后的陈旧状态被采纳。这些声明仍不是 CI、签名、完整代码哈希或业务健康证明，信任链和发布资格由 Ops 的独立门禁负责。

后台身份只写显式 OPS_BACKGROUND_STATE_ROOT 的私有文件，Scheduler 为 scheduler.json，Executor 为 executor-N.json；每十秒原子替换，文件 0600，目录必须预先具备安全权限。EXECUTOR_INSTANCE 保持原业务/日志含义；OPS_RUNTIME_INSTANCE 可单独指定 Ops 服务列表中零到十五的实例位置，不因 unit 从 @1 开始而猜映射。没有开启状态目录时不创建文件；配置或写入故障只记录固定脱敏告警并使运维事实缺失/过旧，后台业务照常运行。drained 只在既有 services.stop、浏览器与数据库退出完成后记录；缺终态文件不能用进程退出码代替。

本批不改变业务数据库、Judge 协议或贡献/奖励流程，不实现 Judge 排空/六类持久写回 ACK。独立 Judge 的生产者、可信两仓 CI、运行目录安装、权限/故障/重启/资源与浏览器等验收仍有缺项。源码、用例与手册先编写；用户要求先写完再统一测试，所有新增验证均未执行，未提交/合并/部署。真实节点仍不能继承旧 P0 或另一机器的验收。

Scheduler 的 Cron 排空同时追踪已开始的三个固定任务。停止先关闭回调领取门，再停止计时器和等待在途 Promise；停止失败保留失败，不产生已排空证明。Scheduler 组合并行关闭所有周期/自动验证/Cron 入口，等待全部停止结果，并发调用返回同一等待 Promise。仅停止计时器或第二次 stop 立即返回不能证明业务写回完成；这项修复不改变 Writer/Reader、选拔、贡献或奖励语义。新增 3 个 Cron 隔离用例与 1 个组合并发停止场景，本批 Main 合计 16 个新场景仍未执行，实际长任务/信号/进程退出/断线必须在统一验证阶段证明。
Ops 对 Judge 的运行事实通过 Main 当前 API 槽可选的私有 Unix socket 读取；
socket 未配置或排空协议未完成时，状态保持不支持，不能用连接关闭或本地队列为空作为升级依据。

## Ops 逐路由监控数据边界（2026-10-18）

API 启动时从实际挂载的 Express Router 生成方法与路径模板目录，包含从未访问过的路由；请求结束后仅以 Express 选中的 `req.route` 对象匹配目录。Ops 路由快照不保存请求 URL、参数值、查询串、正文或身份。状态码按 1xx/2xx/3xx/4xx/5xx 分开，延迟使用固定 12 个互斥桶。旧的路径猜测指标只供原有内部用途，不能作为 Ops 逐路由事实。

每个 API 进程仅在完整五分钟窗口结束后写入私有快照，携带槽、进程启动 ID 与启动时加载的 releaseId；缺首窗、重启跨窗、目录过大或文件错误时保留缺项。主机本地定时器核对目录摘要、时间与活动槽后，生成供低权限 Agent 读取的 `api-catalog`、`api-routes` 白名单副本。Ops 对缺失或截断数据不推断零流量。完整契约与安装路径见[Ops API 路由快照](../ops-api-route-snapshots.md)。

## 运维上报配置边界（2026-11-14）

超级管理员通过 `/admin/ops-reporting` 按 `environment + nodeId` 维护运维 Agent 的上报地址和 Token。数据库中的
`OpsReportingTarget` 是期望配置的唯一来源；地址修改和 Token 轮换都使用 revision CAS，并写入 `PlatformAuditLog`。
Token 使用独立的 `OPS_REPORTING_ENCRYPTION_KEY` 加密，绝不通过浏览器、日志、审计 metadata 或 `agent.json` 回显。

BOE 主机的 `oi-manager-ops-agent-sync.timer` 只允许从回环内部接口读取目标配置，将地址写入 Agent 配置，将 Token 写入既有
`secretRef/secretRoot` 私有文件，并在成对更新后重启 Agent。同步器使用独立的机器 Token，Token 文件与同步器环境文件均使用权限 600；
任一步失败都会恢复上一份有效配置并回报应用失败。运维页面显示的是期望版本、本机应用版本和最近同步状态，不把本机应用误报为
运维平台已收到；平台收录仍需按部署验收从 Ops 平台回读。

## 组织 V3 关联说明（2026-10-22）

组织通用化新增的是组织创建、品牌入口、成员加入中心、教练工作台和学员档案边界；平台 User、组织 Membership、能力派生和现有业务模块仍由主应用统一编排。组织 V3 不引入新的微服务、消息总线或 Judge 运行时，跨组织访问继续由请求上下文和服务端能力检查阻断。

## 标签与评价领域边界（2026-10-25）

共享 Contract 入口统一导出标签字典管理与上下文学习用途契约，Web 与 Server 从同一工作区解析。六维标签、审核与不可变评价属于题目域，题单及训练只提供授权教学上下文；不参与难度、评测、排名、奖励或学生能力评分。字典维护、候选审核与普通读取分别鉴权，具体语义及初始化规则见 [PROBLEM_TAGS](modules/PROBLEM_TAGS.md)。

## 难度契约出口

公共 Contract 出口增加 problem-difficulty。它只描述 D0–D14 字典、状态、证据和只读历史，与现有标签、质量、Rating、Judge 协议分离；不新增后台任务或重算流程。

## 自动发布与 Web 运行身份

`pnpm deploy:production` 继续负责本次发布的备份、客户端生成、构建、迁移和切换。Web `/ops-version` 复用受信启动桥捕获的冻结身份，不从可变工作树或其他组件身份推断版本；仍校验组件与实际进程，缺失或不合法时明确不可用。公开探针只返回最小运行状态，不暴露私有文件路径；发布成功须核对 API/Web/Worker/Executor 的真实进程和发布提交，不能只看 Git 主线。详见[部署](../operations/DEPLOYMENT.md)。

## 工作台权威投影及删除恢复（2026-11-17）

组织学生首页作业、训练待办及数量统一使用当前组织学习任务投影，移除旧列表回退计算；比赛保留独立适配器。工作台列表及计数按当前身份和责任范围筛选。普通文件删除由持久化任务协调恢复，生命周期见[文件存储](FILE_STORAGE.md)。

## 跨题库转移的运行边界

API 保存版本化申请与授权，Worker 冻结受控资产并在目标题的存储和评测环境核验。接收与最终交付由题目模块统一处理。API、Worker 和固定 Judge 各自确认本域的写入结果。迁移源和目标题的最终切换位于同一数据库事务。运行开关和排查命令见[运行手册](../operations/RUNBOOK.md)。

## 首页与资源范围

组织学习待办限制在当前组织，个人首页可聚合个人训练。教师概览按权限显示布置作业、开始训练和创建比赛，学生页区分待完成和即将开始。AI 额度调整展示可用量和调整结果，重试同一请求复用幂等键。
# Judge 库存请求的派发

API 的 Judge WebSocket 定时器派发本实例持有连接的待处理库存请求，并结束逾期未回执的库存操作。后台任务进程继续维护题目和写入流程的各自状态。

## 平台管理 · 评测机

管理员的评测机总览、执行记录、连接事件与数据核验复用评测领域服务。评测记录沿用提交查询权限，管理入口增加节点和领取地址筛选。每次重试独立追踪，历史证据以尝试为准。
