---
status: current
audience: development, operations
last_verified: 2026-10-09
source_of_truth: application entrypoints, deploy/systemd, runtime audit, Prisma schema
---

# 系统架构

## 产品与领域边界

OI Manager 是面向 OI 教学与竞赛训练的一体化管理与评测平台，保持“模块化单体 Server + 独立 Judge Runtime”：

```text
Education Domain                 Judge Domain
Organization / Team             Problem / Stable + Evolving slots
Student / Teacher               Submission / JudgeRun / JudgeAttempt
Training / Contest              ACM/OI / Checker / Hack / Rejudge
ProblemList / Growth            Judge scheduling / result projection
```

不引入微服务、Kafka、全量 Event Sourcing 或独立消息中间件。领域复杂度通过模块、不可变版本、状态机、数据库事务、CAS 和租约收口。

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

## Ops 只读业务摘要

主服务的独立采集命令从 PostgreSQL 现有队列、积压、近期失败及数据库聚合生成固定字段的业务摘要。它校验状态键、非负安全整数和源时间，在私有目录写原始快照，再原子写供受限只读账号读取的白名单副本。白名单保留源观测时间和 360 秒有效期；数据库事实缺失时返回 `missing`，不填零。最老等待、Stable/Evolving Reader/Writer、生成、推广、贡献、奖励的独立窗口和结果持久化 ACK 尚无可靠来源，摘要明确列为缺项并标记 `partial`，不得用通用队列数代替。

三节点接入阶段仅在主机安装独立的五分钟采集 timer 与受限 readctl；运行中的 API、Web、Worker、Executor 和 Judge 仍是原 release。该摘要不证明节点排空、结果持久化确认或可安全升级；生产版本身份与发布门禁仍以各自独立证据为准。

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
- Writer 关闭 `(problem, slot)` gate 后等待 Reader 清空，再原子替换当前槽；新 Reader 在 Writer 排队期间被阻止。Contest 长期读取 Stable，Training 每次提交读取 Evolving（缺失回退 Stable），Assignment 每次提交读取 Stable。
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
