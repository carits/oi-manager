---
status: current
audience: operations
last_verified: 2026-10-07
source_of_truth: deploy/systemd and deploy/multinode, release scripts, offline invariant audits and scheduler services
---

# 部署与回滚

当前线上使用 systemd 管理 Web、稳定 API Router、蓝绿 API、单例 Scheduler、可并行 Executor 和 Judge。PM2/Nix/开发 watch 进程不属于现行部署链。详细 unit 参数见 [SYSTEMD_DEPLOYMENT.md](SYSTEMD_DEPLOYMENT.md)。

仓库不再提供旧 PM2 ecosystem manifest 或 `start:production` 入口；`architecture:check` 会拒绝重新引入 PM2 生产脚本或 manifest。生产安装、提升和回滚必须使用 `deploy/systemd` 与对应脚本。

正式域名已启用 HTTPS 与证书自动续期。Secure Cookie、HSTS 和 nonce CSP 的配置与回滚依据当前 Nginx、环境变量和安全检查；首次切换过程保存在[已归档的 TLS 发布记录](../archive/history/operations/TLS_ROLLOUT.md)。

## 服务拓扑

## Ops 接入准备

新增代码提供只读业务适配和安全发布所需的节点能力，首次安装只启用监控。A/B/C/D 分批放行，不把“代码存在”当成“生产升级已验证”。操作手册与接口说明见 [OPS_NODE_INTEGRATION.md](OPS_NODE_INTEGRATION.md)。

2026-10-07 前三节点已安装只读 Agent、exporter 和独立受限 SSH；生产查询、写动作、外部上报关闭，API/Web/Judge 未切换到本次 Ops 版本。广度回归的既有失败与原部署基线复现一致，仍阻断完整交付放行；证据和缺项见 [验收报告](OPS_ACCEPTANCE_20261007.md)。

- 启动版本从 `release-manifest.json` 捕获一次：API 两槽、Router、Web、Scheduler、Executor、Judge 各自报告 release ID、commit、组件哈希；Web 另报 BUILD_ID。缺 manifest 时回报未知，不从后来变化的 `current` 猜测运行版本。
- 原始指标保持 `0600`。`OPS_TELEMETRY_DIR` 输出 `0640` 的白名单文件，独立低权限 Agent 每 15 秒读取；业务汇总用 `oi-manager-business-snapshot.timer` 每五分钟采集，正常比赛 Reader 与 Writer 等待按业务原因保留。
- `deploy/ops` 的 unit 是待放行模板：`slots/api-3302`、`api-3303`、`web`、`router`、`worker`、`executor`、`judge` 各自指向不可变制品内组件。替换旧 unit 前须完成隔离测试、目录预置、迁移兼容检查和独立审批；只读安装不替换它们。
- `.github/workflows/delivery.yml` 在独立测试库运行检查并产出固定 manifest、运行依赖、组件哈希、Node 身份和完整迁移 inventory。发布准备比较目标迁移 inventory；有未知差异即阻断，不自动迁移生产数据库。root 制品批准记录必须同时证明可信 CI 和 BOE 验证；未知 BOE 不得默认通过。
- `promote-api.sh` 不再默认重启 Worker/Executor；后台更新需显式组件动作。Web 当前仅单实例，更新有短暂停机。代码回退不回退数据库、题目数据或奖励，首期没有覆盖生产恢复按钮。
- `readonly.sql` 是待审核的显式授权安装，固定参数化模板使用只读事务、三秒 statement timeout、最多 200 行/1 MiB。专用角色只能读审核视图/函数；若继承公共 CREATE 权限，安装直接拒绝，不能为安装而修改生产 PUBLIC 权限。
- 运维执行器使用 operation ID、请求哈希、目标期望版本和节点锁；同 ID 同请求回读原任务，不同请求冲突。SSH 断线不取消目标机任务；重启后的非终态任务先回读实际状态，要求人工核验，不能重复执行。
- 备份 proof 核对隔离恢复数据库引用的 TestdataObject、BlobObject、有效本地 File 与归档字节/哈希，记录归档身份、完成状态、范围和未覆盖项。异机副本未配置时为未完成；Judge 缓存不是备份。原备份短暂停写必须在操作计划中展示。IP 证书私钥另行备份或明确重新签发，剩余 48 小时预警、24 小时紧急。

### 服务拓扑说明

```text
公网 80/443 → Nginx → loopback `127.0.0.1:3000` oi-manager-web
本机 3002 → oi-manager-api-router → 3302 或 3303
                                  ↘ WebSocket /ws/judge
oi-manager-worker → Scheduler leader advisory lock
oi-manager-executor@N → per-task advisory lease
oi-manager-judge  → Router 3002 → 当前 API
go-judge 5050、PostgreSQL 5432 均只监听 127.0.0.1
```

Router 活动端口由 `.run/api-active-upstream` 原子文件决定，只接受允许列表中的 3302/3303。候选实例必须先通过 `/api/readiness`；部署编排可用 `API_STARTUP_READY_FILE` 在整个候选栈就绪前阻止 HTTP 流量。

## 三节点新环境部署

2026-10-07 的新安装目标与原站完全分离；用户要求不用域名、不迁移旧数据、不连接或修改百度云。

| 节点 | 角色 | 服务与正式文件 |
|---|---|---|
| `121.43.231.173` | 主服务器 | Nginx、Web、稳定 API Router、API slot、Scheduler、Executor、PostgreSQL、正式测试数据和上传文件 |
| `8.149.141.112` | 阿里云 Judge 1 | Judge Client、本机 go-judge、磁盘数据缓存、编译缓存和临时工作目录 |
| `122.51.82.44` | 腾讯云 Judge 2 | 与 Judge 1 相同；初始并发均为 1 |

部署顺序：安装并校验固定 Node 与 go-judge 制品；构建新环境代码并通过文件分发测试和文档/架构门禁；
以不可变 baseline 初始化独立空库 `oi_manager_new` 并执行后续 migration；初始化唯一随机密码管理员；
配置 loopback 服务、受限节点 SSH 通道与临时 HTTPS；启动主服务后签发公开受信任的 IP 证书，启动两台 Judge；分别验证两节点普通
提交、Checker、文件缓存复用与基础设施错误；最后创建并校验数据库/资源的本机备份。

源码工作树位于 `/data/oi-manager/source`，可回滚发布位于 `/data/oi-manager/releases`，配置位于
`/data/oi-manager/config`，正式题目文件位于 `/data/oi-manager/storage/testdata`，上传位于同级 `uploads`。
Judge 使用 `/data/oi-judge/cache` 与 `/data/oi-judge/work`，没有正式存储写入凭据。
Node 为受限的 `/opt/oi-manager/runtime` 部署运行时，不安装全局项目依赖。

无域名时访问 `https://121.43.231.173`。主机采用 Let's Encrypt `shortlived` IP 证书，签发前自签证书仅用于
初始化；不要把浏览器证书警告当作部署验收通过。禁止禁用 Judge 的 TLS/SSH 主机校验。
数据库、Web/API、go-judge 和转发端口仅监听 loopback；公网只允许 SSH 与 HTTPS 入口。
网络无法访问 Docker Hub 时，使用 Ubuntu 官方 PostgreSQL 包和官方 go-judge 发布制品，以 systemd
管理原生服务；编译执行仍在 go-judge 的 namespace/cgroup 沙箱中完成，禁止本地开发 fallback。

两台小内存 Judge 首先各使用一个任务并发；题目 memory limit 不得超过节点真实可用容量。检查沙箱内
命令无法访问主机正式存储及 SSH 凭据，并核对内存与超时判定。变更不得扩散到旧服务器或百度云。
本次异机备份未启用；本机备份不能当作已经完成异机灾备。

原生 PostgreSQL 的本机备份使用 `deploy/multinode/backup-main.sh`，成对保存数据库、正式文件与受限配置；
快照期间短暂停止新环境 API、Scheduler 和 Executor，文件归档完成后恢复原先运行的服务；
校验归档哈希并恢复到本次独立创建的临时验证库，记录恢复后账号、题目、提交和迁移数量并验证表结构，
数量使用单条结构化查询保存，成功后只清理该验证库。该检查不代表异机完整应用恢复演练。
`oi-manager-new-backup.timer` 每天北京时间 03:30 运行。备份保存在 `/data/oi-manager/backups/automatic`，
本次尚未启用自动删除策略，须监控容量并另行确定保留周期；未建立异机备份或完成旧站切换。

### 无域名的受信任 IP HTTPS

[Let's Encrypt 官方说明](https://letsencrypt.org/2026/03/11/shorter-certs-certbot.html)支持公开 IP SAN，
IP 证书采用约六天的有效期，必须自动续期。Ubuntu 22.04 自带旧版 Certbot 不适用；本新主机在
`/opt/oi-manager/runtime/certbot` 的独立 Python 3.10 venv 中固定安装 Certbot 5.8.0，依赖清单保存于
同目录 `installed-requirements.txt`，不改变系统 Python 包。

Nginx 80 端口仅为 `/.well-known/acme-challenge/` 提供 `/var/www/oi-manager-acme` 文件，其余 HTTP
仍跳转 HTTPS。初始化后执行 `deploy/multinode/configure-public-ip-tls.sh`，证书保存在
`/etc/letsencrypt/live/oi-manager-ip`，Nginx 读取 `fullchain.pem` 和 `privkey.pem`。签发在不中断应用的
webroot 模式完成，配置验证失败恢复原 Nginx 文件；原自签证书仅留作受限回退副本。

`oi-manager-ip-cert-renew.timer` 每六小时检查一次，最多随机延迟十分钟；Certbot 在接近到期或 CA
给定续期窗口时更新，成功后 root 所有的 deploy hook 先 `nginx -t`，再 reload。续期演练使用
`certbot renew --cert-name oi-manager-ip --dry-run --run-deploy-hooks --no-random-sleep-on-renew`，
演练的暂存证书不得替换线上证书。失败见 `journalctl -u oi-manager-ip-cert-renew.service` 和
`/var/log/letsencrypt`；续期告警的异机通知仍未配置。ACME 账户和证书状态属于 `/etc/letsencrypt`，
不在现有 `config.tar.gz` 中；恢复主机时需另行保存该 root 受限目录或重新签发。

### 本次验收与后续计划

实际服务、节点提交、程序任务、备份和限制记录在[三节点部署验收](multinode-deployment-evidence.json)。
正式数据仅由主机维护，两节点上的缓存可以重建；题目程序在节点沙箱执行。普通 Checker 当前仍按任务
编译，现有 Hack/生成程序编译缓存继续复用，不能把预留 `compile-cache` 目录当作全部程序已持久缓存。
文件缓存目前无自动磁盘淘汰，应监控容量，后续增加有任务引用保护的容量上限与预热流程。

后续顺序：先落实容量、备份失败与 Judge 离线告警及备份保留周期；在用户授权的其他目的地增加异机备份，
完成数据库与正式文件一起恢复的演练；再按真实题库容量、主机带宽和跨云下载量决定是否接入私有 OSS。
接入 OSS 后仍使用节点本地缓存、受限对象读取与主机发布权限。百度云需要单独明确授权后才能配置。

新主机的运行时位于 `/opt/oi-manager/runtime`；本次最终采用原生服务，未使用的本次新装 Docker、
containerd 已停用。主机 `current` 指向只读发布约定的目录；构建在 `source` 完成后生成新的 release，
通过候选 API readiness、Router 原子指针与节点重连切换，不在正在运行的发布目录直接修改源码。
API 指针位于 `/data/oi-manager/config/api-active-upstream`。回滚代码时先启动保留 release 的候选实例并验证，
再切回指针及 `current`，重启 Worker、Executor 和 Web；不要因此回滚数据库或清理正式存储。

## 发布前门禁

```bash
pnpm install --frozen-lockfile
pnpm --filter server test
pnpm --filter @oi-manager/judge test
pnpm --filter server exec vitest run tests/chat.test.ts
pnpm test:chat:race
pnpm test:chat:release
pnpm test:stress:blue-green
pnpm db:install-paths:verify
pnpm build
pnpm docs:check
pnpm runtime:audit
pnpm security:audit
```

双 API 演练只允许使用显式 `schema=e2e` 数据库、独立端口和带所有权标签的独立 go-judge 容器。演练覆盖重复结果 CAS、Worker 单例、Router 切换/回滚、旧 API drain、Judge 1012 重连和客户端 RST。

## Server/API 发布

1. 确认 Git 工作区只包含本批交付文件，提交并推送 `main`。
2. 使用 `scripts/backup-db.sh` 创建并校验新备份。
3. 执行标准 Prisma `migrate deploy`；禁止修改历史 migration 或校验和。
4. 构建 Server，并在非活动端口启动候选实例。
5. 检查候选 `/api/health`、`/api/readiness`、数据库投影一致性和日志。
6. 使用 `scripts/promote-api.sh` 原子切换 Router 指针。
7. 旧实例收到 drain 信号后向 Judge 发送 1012，等待连接和在途请求退出。
8. 重启唯一 `oi-manager-worker.service` Scheduler 和 Executor 实例；第二个 Scheduler 必须被 leader lock 拒绝，多个 Executor 通过逐任务 lease 协作。
9. 验证 Judge 已重新注册、队列继续消费且没有残留 `judging/finalizing` 任务。

### Stable/Evolving 数据槽发布检查

当前每题最多只有 Stable 与 Evolving 两个数据槽，不存在 Revision 或历史版本。涉及测试数据槽的发布必须额外确认：

1. 数据库中不存在旧 Revision 表或 revisionId 列，物化目录只包含 `slots/stable` 与可选的 `slots/evolving`。
2. Contest 使用 Stable 长期 Reader；Training 每次提交读取 Evolving，缺失时回退 Stable；Assignment 每次提交读取 Stable。
3. Writer 关闭目标槽 gate 后等待已有 Reader 释放，再以 fencing token 原子替换槽；不得绕过屏障直接覆盖文件。
4. Promotion 验证当前 Evolving 后更新 Stable；临时验证副本不进入业务模型，底层 `TestdataObject` 按内容寻址复用。
5. 候选 API、Worker、Executor 和 Judge 必须通过 Stable 练习、Evolving 训练、Contest Stable Reader 与 Promotion 闭环后才能恢复流量。

旧 Revision 到双槽的一次性迁移已经完成，历史步骤只保存在 Git 与归档发布记录中，不得在日常发布时重复执行。

### 经济闭环扩展发布

涉及 Contribution Reward、Carits 账本或 Evaluation Credits Schema 时，必须在 API 提升前额外执行：

1. 验证 `CaritsTransaction.requestFingerprint`、付费钱包/Reservation 表、外键和账本触发器已由新 migration 安全扩展。
2. 在 API 提升前运行服务器离线经济闭环审计，确认孤儿 Evaluation Ledger、不平衡交易、旧预占和系统账户均无阻塞；HTTP 不提供维护迁移入口。
3. 候选阶段使用 `CONTRIBUTION_REWARD_MODE=observe` 核对拟投递记录；核对通过前不得启用真实发币。
4. 提升 API 后启用单例奖励 Worker，同时确认 Evaluation Reservation 30 秒对账器在 Scheduler 中正常运行。
5. 发布验收必须包含：差异幂等请求被 409 拒绝、购买响应丢失重试不重复扣款、
   终态/孤儿 Reservation 可对账、已冲正奖励仍计入当日毛发放上限。

详细处置与不变性检查见 [Runbook](RUNBOOK.md#贡献奖励与-evaluation-credits)。

## Web 发布

生产机首次启用消息闭环探针时执行：

```bash
pnpm chat:probe:provision
pnpm exec playwright install chromium
```

该命令幂等创建两个无组织/团队关系的专用账号，并将随机凭据以 `0600` 权限保存到 `.run/chat-probe.env`，不得复制到仓库、日志或普通用户环境。

```bash
pnpm preview:build
pnpm preview:canary
pnpm preview:health
pnpm preview:promote
```

Validator / Classifier / STD / Generator 改动发布后，使用短期超级管理员
Session Token（通过 Cookie 发送） 在不可见的草稿题上执行一次完整线上闭环。探针会创建初始 OI
Stable 槽、异步编译并预检四类程序、激活版本、生成数据并等待 Evolving 写入成功，
再确认贡献 Candidate 的 Classifier 命中 Subtask。正式 Promotion 更新 Stable 另需匹配的 READY 质量证书，
此探针没有绕过或覆盖该门禁：

```bash
BASE_URL=http://127.0.0.1:3002 SESSION_TOKEN='<short-lived token>' pnpm judge:workflow:live
```

探针不输出认证信息或程序源码，只输出草稿题 ID、槽 fencing token、程序版本 ID 和候选
阶段。草稿题保留为发布审计证据，不出现在普通题库；不得使用真实用户题目代替
探针题。

生产 systemd 环境中的 `preview:promote` 会在 3200 候选和 3000 正式端口各执行一次双浏览器消息闭环；候选失败时不切换，正式探针失败时自动恢复 `.next-previous`。提升脚本只把 mode-600 凭据文件路径交给低权限探针进程，并由进程内部加载，禁止把探针密码写入命令行参数或进程清单。提升后核对 `.next-current/BUILD_ID` 与候选构建 ID 完全一致。Web 失败使用 `pnpm preview:rollback`，不会修改 API 指针或数据库。

## 回滚

- API 代码失败：Router 原子切回旧 slot，再停止候选实例；已经执行的向前兼容 Schema 扩展通常保留。
- Web 失败：恢复上一 `.next` 构建并重启 Web unit。
- 只有数据库 Schema 或数据已经不可向后兼容时才执行数据库恢复；恢复前必须停止所有写入进程并获得明确授权。
- 回滚后必须重新检查 Router readiness、Judge 注册、Worker 单例、提交队列和公网关键流程。

## 当前线上说明

正式入口为 `https://www.carits.top`，HTTP 自动跳转 HTTPS，HSTS 已生效；Secure Cookie 与 CSP 尚未完成。部署完成不能只凭构建成功判断，必须核对候选与正式 BUILD_ID、API readiness、Router 指针、Judge 注册和外部 HTTPS 探针。真实外部告警、异机日志或备份等需要所有者资源的事项，只有取得实际送达或恢复证据后才能标记完成。
