---
status: current
audience: development, operations
last_verified: 2026-10-22
source_of_truth: package.json, deploy/systemd, docker-compose.yml, Prisma schema, production health checks and release evidence
---

# 当前状态

## 2026-10-22 通用组织工作区资料边界补全（未执行数据库迁移或生产部署）

- 培训机构与教练工作室进入组织工作区时不再查询学校扩展表：组织信息页改为读取对应的 OrganizationInstitutionProfile 或 OrganizationCoachStudioProfile，并沿用统一头像、品牌、成员、活动与能力边界。
- 通用组织可编辑名称、简称、地区、简介和联系人；学校专属的学校类型、办学性质、学制和公告只在学校组织显示，避免把通用组织伪装成学校。
- 新增通用组织工作区回归测试，验证创建、审核、读取和编辑全程不依赖 School 记录；组织创建测试当前 8/8 通过。
- 本次未执行 Prisma 迁移、未修改生产数据、未合并 main、未部署；并行 OJ 抓取、题目评测程序和一本通迁移改动保持未暂存。

## 2026-10-22 组织 V3 学员导入与归档边界补全（未执行数据库迁移）

- 学员管理新增已有平台账号的批量导入预览与确认：逐行区分可加入、已是成员、需要邀请和冲突，不按姓名合并、不创建账号、不重置密码；确认过程使用组织事务锁，重复提交只跳过已经存在的成员。
- 非管理员教师的学生列表、编辑、归档和教练归属读取统一按主教练或有效协作教练范围过滤；归档和恢复均保留原 Membership，并写入组织审计记录。
- 已通过 Contracts、Server、Web 类型检查与生产构建；契约测试仍受测试初始化数据库凭据无效影响，40 项测试在连接阶段跳过，未将其计为通过。未执行数据库迁移或生产部署。

## 2026-10-22 组织 V3 学员—教练归属切片完成（未执行数据库迁移）

- 新增 `OrganizationLearnerCoachAssignment` 与 `OrganizationStudentProfile.coachAssignmentVersion`，支持一个学员一个主教练及多个协作教练；写入使用组织—学员事务锁、版本校验、结束原因和审计记录。
- 新增组织成员契约和接口：查询、添加、结束学员教练归属；学生管理页新增“管理教练归属”入口，沿用现有 Capability 和组织上下文。
- Prisma schema、迁移文件、Contracts、Server、Web 构建通过；Web 构建仅有既有 Hook/图片优化警告。契约测试已加入边界用例，但测试初始化依赖本机 PostgreSQL，当前凭据无效导致套件在 beforeAll 之前退出，未把该结果计为通过。
- 本轮只提交组织 V3 文件；并行的一本通平台改动、提交引用修复和 OJ 抓取改动未暂存、未提交。迁移文件尚未在任何数据库执行，未部署生产。

## 2026-10-20 学校管理响应式表单已发布

- 创建、编辑学校复用标准内容区和分区，取消固定窄列；按实际内容宽度切换双栏/单栏，短表单规则保持不变。管理员编辑学校的品牌请求使用显式平台身份，校园入口继续使用组织身份及原有服务端权限校验。
- 实现 `e28c786`、`b6ce076` 已合并 `main`；Web 构建 `gEev59OCXAeH8XyZZD4hD` 发布至 3000，启动身份提交为 `b6ce076`、受支持且与实际 PID 一致。API、Worker、Executor 和数据库未变更，旧 Web 制品与配置保留用于回退。
- 34 项定向测试、类型检查、生产构建、界面/路由及文档门禁通过；候选和公网使用管理员在 2560、1920、1440、1280、1100、800、390 宽度检查两页，均无页面/控件横向溢出，草稿保留、品牌真实读取和图片调整取消正常，页面脚本异常及接口 5xx 均为零。验收未创建、保存学校或上传品牌文件；两次专用账号消息发送、接收、已读和回复闭环通过。
- 验收范围不等于全量 Web 套件通过；原有 `AppShell.layout.test.tsx` 有一项组织品牌图片替代文本的旧断言失败，该组件和测试本轮未修改。

## 2026-10-20 信奥一本通平台已发布

- 公网题库“其他题库”的来源平台及统一题号输入已支持“信奥一本通”；公开题面拉取、题号链接复用原有权限，不自动抓取全部题目。
- `main` 实现为 `bdfb3cd`，测试修正为 `183d2ce`。API 已提升到 3302，Worker/Executor 同步更新；Web 构建 `_-0duS9rK95zCwVjlmAsm` 已提升至 3000，四类运行身份均与实际 PID 一致。
- 100 项定向测试、生产构建与文档/界面门禁通过；服务器实际拉取 1000、1473，候选及公网桌面/手机完成平台选择、筛选和认证抓题，并通过注册与消息回归。没有导入整库、没有接通远程评测，也没有取得完整评测数据；本地评测仍须合法配置测试集。
- 本次无数据库迁移或存量数据改写；发布前备份已恢复校验。

## 2026-10-19 学校图片上传与自由画布已发布

- 创建申请、超管创建与品牌编辑共用文件选择和图片调整；保留原文件名，分别提示提交申请、创建学校和保存品牌。LOGO 默认完整保留原图，允许在 1.8:1～8:1 范围内连续调整画布；头像和 LOGO 的尺寸及服务端安全限制保持不变，无数据库迁移。
- 实现 `de7ddc0` 与测试修正 `406c3e1` 已合并 `main`；Web 构建 `VCluFGyheAI7IP9XDC2bq` 已发布，启动身份受支持且与提交一致。API 未变更。
- 单测 3 项、生产构建及类型检查、完整文档检查、文档影响检查、导航扫描和全局界面状态/组件/中文表达门禁均通过；此前图片编辑器门禁问题已在本轮解决。候选及公网浏览器均通过桌面 1440 与手机 390 宽度的实际头像/LOGO 草稿上传、自定义 2.75:1、边界 1.8:1/8:1、重置和网络失败后重试；双账号消息闭环亦通过。探针未提交学校申请或修改现有学校。

## 2026-10-19 顶栏滚动定位修复已发布

- 修复提交 `4b2ff21` 已合并 `main`；Web 构建 `_71MBB9C99_DhFb1Qycy9` 已部署。长页面滚动时顶栏保持可见，正文预留等高空间。
- 候选及公网专项浏览器验收均通过：1440、800、390 像素宽度下滚动 1200 像素，顶栏纵坐标均为 0；桌面侧栏收起、窄屏抽屉与焦点恢复正常，两次双账号消息探针均通过。
- 生产构建、类型检查和文档架构门禁通过。全局界面门禁仍报告原有图片编辑器的原生控件、硬编码样式及错误文案透传问题；这些文件与本轮基线一致，未将该门禁标为通过。


## 2026-10-19 学校根路径入口已发布

- 学校当前地址直接使用 `http://120.48.150.34/{学校地址名}`，注册页位于其 `/register`；旧 `/s/` 路径与修改前的地址均不保留、不重定向。正式库已删除旧别名表，当前品牌标识与成员、注册及邀请码数据保持不变。
- `main` 实现提交 `438b3c3`；版本化迁移 `20261019223000_organization_root_share_url` 已执行，Prisma 显示 116 条迁移全部应用。迁移前备份 `/data/backups/oi-manager/pre-root-slug-20261019/oi_manager_20261019_230015.dump` 已恢复校验；恢复库升级与空库安装结构签名一致，用户、题目、提交和学校品牌数量未变化。
- API 已提升到 3303；Web 构建 `N2M0zrfhKcq3YstF5M0dS` 已在 3000 运行。公网 `/csyz`、`/csyz/register` 返回 200，旧 `/s/csyz` 返回 404；候选及正式双账号消息探针均通过。本次未执行线上真实学校注册写入探针。

## 2026-10-19 组织注册、学校品牌与专属入口已发布

- 个人与学校共用平台账号注册；学校入口根据一次性邀请码或审核策略建立成员关系，账号角色不变。新增验证码、恢复码和数据库共享限流；品牌支持组织头像、横向 LOGO 和可选横向横幅，显示模式由组织品牌设置控制。
- 两条迁移 `20261019090000_organization_branding`、`20261019110000_organization_registration_auth` 已在正式库执行；Prisma 确认 114 条迁移全部应用。执行前的数据库备份已验证可恢复，隔离库升级与全新安装结构签名一致。
- 隔离环境通过注册、审批、品牌上传及权限测试；真实浏览器完成个人注册、恢复码重置、双学校切换和窄屏入口验证。正式发布使用 `main` 提交 `c0f0e01`：API 蓝绿切换至 3302，Web 构建 `8UjgjmVrOlgmeiQZREJK3` 提升至 3000，Worker/Executor 同步切换。公网学校入口、注册页和公开学校接口返回 200；正式 Web 的双账号消息发送、接收、已读与回复探针通过。线上尚未执行新的学校注册写入探针，不将只读检查等同于全链路生产验收。


## 2026-10-17 数字资源 ID 响应契约全局排查与发布

- 以线上 `API_CONTRACT_RESPONSE_INVALID` 日志和当前 Prisma 模型为起点，逐项核对共享响应契约与服务端实际序列化。已修正比赛、组织、团队、题单、题解审核、贡献、Carits、额度、AI 治理及评测程序等接口中的数字 ID 错配；外部平台题号、草稿、模板、候选任务等真实字符串身份保持不变。
- 前端相应视图同步使用正确类型，URL 参数在请求边界转成文本；评测程序工作台保留程序列表的明确视图映射。贡献审核的题目证据关联改用数字 ID 比较，避免合法记录被显示为无题目。
- 定向 Server 契约测试 44 项、Web 数字 ID 测试 7 项、Server/Contracts/Web 类型检查及生产构建通过；文档与架构门禁通过。完整 Server 集成套件尚有旧 UUID 测试夹具失败，不能宣称全量测试通过。
- 修复提交 `292a504` 已快进合入 `main`，API 蓝绿切换至 3303，Web 构建编号 `Og06qtGO_NwONNc9sJmw8` 已提升至 3000。候选和正式双账号消息闭环探针通过；正式入口认证后 11 个核心只读接口均为 200，API 最近观察窗口内响应契约错误为 0。此扫描不等于所有教师、管理员和写接口的全量业务验收。

## 2026-10-11 全库资源 ID 数字化迁移完成

- 已在维护窗口完成全库资源主键及关联字段数字化迁移；本次审计实际覆盖 110 个候选模型、410 个数字化字段和 386 个受影响外键。ResourceIdMigrationMap 保留 388,943 条旧 UUID 到新数字 ID 的永久审计映射。
- 隔离库迁移演练、结构校验、关系完整性校验、Prisma Client 生成和 Server/Web 构建均通过；生产数据库迁移已标记完成，prisma migrate status 为 up to date。迁移前备份保留为 oi_manager_numeric_backup_20261011。
- 题库、个人概览、组织、提交、训练、作业、博客、Rating、Carits、聊天和通知核心接口认证扫描均返回 200；本轮核心 GET/POST 探针没有 5xx，未发现 Prisma 类型转换或外键错误。
- Judge 运行时已统一将历史数据集清单中的旧 Problem UUID 通过 ResourceIdMigrationMap 在内存中解析为数字 ID，未改写清单文件或复制测试数据；执行队列、候选评估和副本派发在重启后的观察周期内无类型错误。
- 当前线上 Server、API Router、Worker、Executor、Judge 和 Web 均为 active。旧 UUID 不再作为新的业务资源 ID 使用，外部平台题号、远程提交编号和业务自然键保持字符串。


## 2026-10-08 V3 正式结构迁移完成（应用尚未切换）

- 经隔离演练、四项迁移校验和与新备份核验，正式 Prisma 已应用 `20261009121500`、`20261009122000`、`20261009122500`、`20261009123000`；未重新评测或迁移测试文件。
- 九张题目、比赛、提交、JudgeRun、训练历史表迁移前后记录数及摘要一致；对账报告为 `.run/single-home-v3/final-migration-before.json` 与 `final-migration-after.json`。
- 备份 `/data/backups/oi-manager/single-home-v3/oi_manager_20261008_090109_before_task_home_deploy.dump` 已核验，SHA256 为 `c0ae1b83e69ed72f02b507bbd9055791013b013b6e134ab017e611b6d28330cc`。
- 线上应用仍为 Main `4d762579`、Judge `b889db27`，保持 observe + legacy_local。节点预算、物理库存、逐题同步及 strict 实机评测尚未完成；正式结构迁移通过不代表 V3 完整验收或新版应用已部署。
- 本机十个旧源链接已经规范化；只读同步通道、数据卷标记和20GiB/70%策略候选配置已准备。现有Judge并发已核定为1，实际测试进程所在cgroup限为1.5GiB；正式Home与节点预算尚未导入，strict仍关闭。

## 2026-10-08 单题归属容量基础发布

- 主服务应用提交 `4d762579`、Judge 应用提交 `b889db2` 已快进合入两仓 main 并部署至既有目录；Judge 运行版本 `1.2.0`，精确 registry 协议包 `3.0.0`。Web 新构建 `AWk58FvqPi_bWDS7izaUr`。
- 经用户授权，正式执行三项追加迁移；空库与备份升级结构摘要一致，恢复库保留 20,270 个账号。独立恢复演练与线上迁移前后，九张题目、提交、JudgeRun、成绩、训练历史表摘要一致，不重评、不搬测试文件。
- 协议 55 项、容量/认证纯规则 13 项、真实 PG 集成 18 项、Writer 专项 19 项、Judge 存储 53 项及客户端/配置 15 项通过；Writer 专项使用 mock DB 和真实隔离文件/内核锁，不能代替真实 PG 崩溃验收。Server/Web/Judge 构建、文档/架构/鉴权和差异检查通过。
- 候选 3200 与正式 3000 页面 HTTP、构建 ID、公网 HTTPS 登录/健康、API readiness 通过；五组件身份均 supported。按用户授权未执行无关聊天或 UI E2E，不报告浏览器验收通过。
- **仍为 observe + legacy_local，strict 未启用**。只读数据库库存审计发现 118 道题尚无 Home/placement、物理库存未核验，不能默认导入。全 lane Home claim/result 栅栏、持久节点预留同步/回执、完整控制面 GC 根、比赛聚合容量及 72 项验收仍未全部完成；本次基础发布不代表整个 V3 完成。
- 正式备份：`/data/backups/oi-manager/single-home-v3/oi_manager_20261008_100805.dump`；迁移对账在开发树 `.run/single-home-v3/production-migration.json`，制品清单与上版产物保留在运行树 `.run/single-home-v3-release/`。

## 2026-10-08 本机运行身份发布

- 仅部署既有主机 `47.99.222.76`；主平台运行源码 `f00891ac`、Judge `846759c`，两仓 `codex/runtime-release-identity` 已快进合并并推送 main，部署以 main 提交为准。Web 新构建 `FO7zGLDzPEYtKhQ3tLjKv`，服务目录仍为 `/data/oi-manager-response-refactor` 与 `/data/oi-manager-judge`。
- API、Web、Scheduler、Executor、Judge 启动身份全部 supported，0600 私有文件的 PID 与 systemd MainPID 相同，摘要与 root 所有的 0444 清单一致，启动 UUID 独立。31 秒观察期间固定字段不变、observedAt 持续刷新；Judge metrics 实测采样 30 秒。
- Server/Web/Judge 构建、两仓各 5 项身份脚本测试、Judge 身份与采样用例、10 项运维测试、主仓文档/鉴权/架构门禁通过。Judge 全套首次 127/128 通过，旧 GC 用例 5 秒超时；构建结束后原阈值定向复跑该文件 17/17 通过，未改无关实现或放宽断言。
- 公网 HTTPS 登录和健康、稳定 API readiness 均 200；管理接口确认节点已注册、队列为 0、无告警。沙箱隔离测试 Accepted、文件库存 0→0，未创建正式提交、迁移或重评。
- 用户明确授权本轮跳过无关聊天 E2E，未报告浏览器/E2E 通过；浏览器下载不可达后已停止。机器证据保存在 `.run/runtime-identity-acceptance.json`，回滚包位于 `/data/backups/oi-manager/runtime-identity-20261008`。
- 仍保持 legacy_local。本能力不提供 drain、durable ACK、签名 CI 制品或跨机安全升级证明；其他节点未操作。

## 线上环境

| 项目 | 当前状态 |
|---|---|
| 正式入口 | `http://120.48.150.34`；学校入口为网站根路径 `/{学校地址名}` |
| Web | systemd 管理的 Next.js 构建，回环端口 `3000` |
| API | 稳定 Router `3002`，蓝绿实例 `3302/3303` |
| 后台与评测 | Scheduler、Executor、Judge 与 go-judge 按运行手册管理 |
| 数据 | PostgreSQL；生产变更只使用版本化 Prisma migration |
| HTTPS | TLS、HTTP 强制跳转和 HSTS 已生效；Secure Cookie 与 CSP 仍待完成，机器证据为 3/5 |

具体启停、日志、备份和故障处理见 [运行手册](operations/RUNBOOK.md)；本文件不复制易过期的进程
PID、当前蓝绿槽或统计数量。

## 当前主要架构

- 身份：统一账号登录；校园身份由 OrganizationMembership 和组织档案唯一决定。
- 路由：个人使用 `/personal/*`，组织使用 `/org/:organizationId/*`，平台管理使用独立入口。
- Training：长期训练容器 + 完整阶段；阶段独立保存分组、成员、组级赛制、时长和题目。
- Contest：独立比赛聚合；私有比赛使用明确参与关系，不能由当前团队关系推断历史访问权。
- 活动查看：训练与比赛共用完整题目阅读器及 Markdown/PDF 正文、资源、提交和排名展示；训练额外保留阶段与分组查看范围。
- Problem/Judge：题目使用 Stable / Evolving 测试数据双槽；Submission、JudgeRun、JudgeAttempt 分层。
- 文档：长期事实必须写入领域唯一归属文档，并通过 `pnpm docs:impact-check`。

## 工程门禁

- `pnpm docs:impact-check` 负责代码到唯一归属文档的影响检查；`pnpm docs:check` 继续检查归属覆盖、鉴权、路由、模型、API 与架构库存。
- 架构迁移进度和债务数量以 [architecture-progress.json](architecture-progress.json) 的生成结果为准。

## 最近发布

- **2026-10-08 Dataset V2 同机拆分部署**：2026-10-08 已在 `47.99.222.76` 同机部署：主平台 PR #18 合并提交 `ab5076fe`，独立 Judge PR #1 合并提交 `1b55d1f`，运行版本 `1.1.0`、协议包 `2.0.0`、WS `2`；保持 `legacy_local`。 主应用 `/data/oi-manager-response-refactor`、Judge `/data/oi-manager-judge`。正式迁移及 96 槽/784 对象元数据登记完成，1218 条提交、1222 条 JudgeRun 校验值不变；没有重评、迁移测试文件或新建正式测试提交。Server 构建、23 项单测、6 项真实数据库集成，Judge 98 项测试/10 项运维、严格双安装路径、文档与架构检查通过。集群无告警、节点审计/监控及沙箱冒烟通过，HTTPS/API 健康；Web 保留 `GnDaBhC2KwWDYQQmzVhdc`。浏览器 E2E 未执行、GitHub Documentation 仍有缺 TypeScript 的基线问题；replicated 未启用，启用前须发布匹配契约的 Web 并验收。两处旧质量触发器风险保留，未宣称该流程或跨机全面验收。

- **2026-10-08 Judge 独立仓库发布**：PR #16 合入 main，应用合并提交 `1c66e86b`；独立运行仓库 `carits/oi-manager-judge` 部署提交 `73dcaaf`（运行版本 1.0.1），固定协议包 1.0.0 / WebSocket 协议版本 1。主应用目录仍为 `/data/oi-manager-response-refactor`，Judge 单元已切换至 `/data/oi-manager-judge`，保留原测试数据目录和 go-judge 容器。旧 API drain 剩余任务 0，新 Judge 注册和消费、独立遥测写入正常。Server 构建和工作树依赖检查通过；Web 候选与正式发布探针通过，当前构建 `GnDaBhC2KwWDYQQmzVhdc`。不修改 Schema、不执行迁移、不重评历史提交。GitHub Documentation 因未安装 TypeScript、UI E2E 因原有活动表格门禁失败，未宣称 CI 全绿；远端文档门禁已通过。

- **2026-10-08 活动评测用户与头像发布**：应用提交 `d7579807` 已合入 main 并发布，评测人员表头改为“用户”，比赛提交传递真实账号头像，缺失头像使用 32px 居中首字圆形。9 项定向测试、Server/Web 类型检查及构建、文档影响与语言检查通过；候选 `3200`、正式 `3000`、HTTPS 登录页、API 健康与 readiness、新构建 `I8y9HZ6xoPzeK0X908Kzv` 均核对通过，已发布 CSS 与运行时头像契约确认命中。上一版 Web/API 产物保留，无数据库迁移；按用户要求不重跑无关 E2E 或聊天探针，未完成目标校园账号的真实页面验收。

- **2026-10-07 比赛自动状态同步修复**：应用提交 `d0128c76` 修复比赛详情在自动开始或结束时混用字符串 ID 与数字查询 ID 导致的 500；API 已发布，Web 产物不变。3 项定向测试、Server 构建、文档影响检查与差异检查通过。真实目标接口复验因 `platform_admin` 无该校园成员关系返回 403，尚未完成有权限账号与页面验收；未执行无关 E2E。

1. **2026-10-07 训练题目列表与活动评测表发布**：训练默认进入所选阶段、分组的题目列表；共享活动评测表明确列宽、头像、空状态和窄屏筛选。应用提交 `8a7ddac2`，Web 构建 `8J2dMRq3-f4-8YrNGt0WV` 已发布到 `3000`；API readiness、候选与正式端口、正式 HTTPS 入口及构建 ID 核对通过。无数据库迁移，保留上一版 Web/API 产物。按用户要求未重跑无关 E2E，发布聊天探针未执行。
2. **2026-10-07 题目管理与贡献流程交付**：五分区管理、OI 配置契约、原任务恢复及正式更新屏障修复已合入 main，并部署 Web/API；上线后真实管理页与发布探针通过，无 Schema 迁移或历史重评。应用合并提交 `b95b6da2`，详细证据见 [实施记录](development/PROBLEM_MANAGEMENT_WORKFLOW.md)。
3. **2026-10-06 Training 阶段编辑与名单流统一**：首阶段和后续阶段复用同一编辑器；创建时只有空的“第 1 组”，不默认加入学生或创建“全班”；团队成员进入现有组。提交 `b6f598a5` 已发布。
4. **2026-10-05 Training 容器与阶段模型**：训练收敛为长期容器，阶段成为完整课堂执行单位；私有活动改为明确参与关系。
5. **2026-10-01 HTTPS 恢复**：正式域名证书重新签发，安装自动续期与 Nginx reload hook，外部探针改查正式 HTTPS。
6. **2026-09-30 统一题目引用交互**：比赛、作业、训练和题单统一使用平台 + 题号解析及 ProblemListEditor。
7. **2026-09-28 TestSet 双槽与 UI Shell 收口**：TestSet Revision 退役为 Stable / Evolving；认证应用统一根级外壳。

## 历史

- [本次收敛前的状态快照](archive/history/STATUS-2026-10-pre-governance.md)
- [2026-09 及此前状态流水](archive/history/STATUS-2026-09.md)
