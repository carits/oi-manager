---
status: current
audience: development, operations
last_verified: 2026-10-07
source_of_truth: package.json, deploy/systemd, docker-compose.yml, Prisma schema, production health checks and release evidence
---

# 当前状态

## 线上环境

| 项目 | 当前状态 |
|---|---|
| 正式入口 | `https://www.carits.top`，HTTP 自动跳转 HTTPS |
| Web | systemd 管理的 Next.js 构建，回环端口 `3000` |
| API | 稳定 Router `3002`，蓝绿实例 `3302/3303` |
| 后台与评测 | Scheduler、Executor、Judge 与 go-judge 按运行手册管理 |
| 数据 | PostgreSQL；生产变更只使用版本化 Prisma migration |
| HTTPS | TLS、HTTP 强制跳转和 HSTS 已生效；Secure Cookie 与 CSP 仍待完成，机器证据为 3/5 |

具体启停、日志、备份和故障处理见 [运行手册](operations/RUNBOOK.md)；本文件不复制易过期的进程
PID、当前蓝绿槽或统计数量。

## 独立三节点新环境

2026-10-07 按用户确认部署 `https://121.43.231.173`：主机保存正式文件与独立新库；
阿里云 `8.149.141.112`、腾讯云 `122.51.82.44` 各运行 Judge 与 go-judge，数据按清单下载到本机缓存，
各使用一个任务并发。新环境不迁移旧数据，百度云未连接或修改，原域名环境未切换。

两节点分别通过 C++、Python、WA、CE 和上传 Checker 的实际提交；程序编译、预检、生成、Evolving
写入与 Classifier 贡献闭环通过。本机成对备份和临时数据库恢复检查通过，已配置每日任务。
证据见 [三节点部署验收](operations/multinode-deployment-evidence.json)，操作与后续计划见
[部署文档](operations/DEPLOYMENT.md#三节点新环境部署)。

IP 入口已换为 Let's Encrypt 公开受信任证书，默认系统信任验证及续期/deploy hook 演练通过，
每六小时检查续期。浏览器视觉验收仍被工具管理员策略阻止，未标记通过。
异机备份、容量告警与缓存自动淘汰尚未完成，不能把节点缓存或本机备份当作异机灾备。

三台新增独立只读 Agent/exporter、专用受限 SSH 账号；原应用未重启，原始指标保持私有。首次安装关闭写入、数据库查询和外部上报；旧版本身份、业务摘要与新排空协议保持缺项。运维版本/协议/制品/查询适配已实现代码，生产发布和 BOE 联调尚未放行。安装边界见 [Ops 节点接入](operations/OPS_NODE_INTEGRATION.md)。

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

1. **2026-10-06 Training 阶段编辑与名单流统一**：首阶段和后续阶段复用同一编辑器；创建时只有空的“第 1 组”，不默认加入学生或创建“全班”；团队成员进入现有组。提交 `b6f598a5` 已发布。
2. **2026-10-05 Training 容器与阶段模型**：训练收敛为长期容器，阶段成为完整课堂执行单位；私有活动改为明确参与关系。
3. **2026-10-01 HTTPS 恢复**：正式域名证书重新签发，安装自动续期与 Nginx reload hook，外部探针改查正式 HTTPS。
4. **2026-09-30 统一题目引用交互**：比赛、作业、训练和题单统一使用平台 + 题号解析及 ProblemListEditor。
5. **2026-09-28 TestSet 双槽与 UI Shell 收口**：TestSet Revision 退役为 Stable / Evolving；认证应用统一根级外壳。

## 历史

- [本次收敛前的状态快照](archive/history/STATUS-2026-10-pre-governance.md)
- [2026-09 及此前状态流水](archive/history/STATUS-2026-09.md)
