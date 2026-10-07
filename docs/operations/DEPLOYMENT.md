---
status: current
audience: operations
last_verified: 2026-10-08
source_of_truth: deploy/systemd/*.service, scripts/install-systemd-services.sh, scripts/promote-api.sh, scripts/promote-preview.sh, offline invariant audits and scheduler services
---

# 部署与回滚

当前线上使用 systemd 管理 Web、稳定 API Router、蓝绿 API、单例 Scheduler、可并行 Executor 和 Judge。PM2/Nix/开发 watch 进程不属于现行部署链。详细 unit 参数见 [SYSTEMD_DEPLOYMENT.md](SYSTEMD_DEPLOYMENT.md)。

仓库不再提供旧 PM2 ecosystem manifest 或 `start:production` 入口；`architecture:check` 会拒绝重新引入 PM2 生产脚本或 manifest。生产安装、提升和回滚必须使用 `deploy/systemd` 与对应脚本。

正式域名已启用 HTTPS 与证书自动续期。Secure Cookie、HSTS 和 nonce CSP 的配置与回滚依据当前 Nginx、环境变量和安全检查；首次切换过程保存在[已归档的 TLS 发布记录](../archive/history/operations/TLS_ROLLOUT.md)。

## 服务拓扑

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

## 发布前门禁

```bash
pnpm install --frozen-lockfile
pnpm --filter server test
pnpm --filter @carits/oi-manager-judge-protocol test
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
Stable 槽、异步编译并预检四类程序、激活版本、生成 Candidate 更新 Evolving，
再验证 Promotion 原子更新 Stable，并确认 Classifier 命中 Subtask：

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

## Judge 独立发布

执行仓库为 [oi-manager-judge](https://github.com/carits/oi-manager-judge)。主仓库 systemd 安装器不再安装、重启 Judge；主 Compose 只管理数据库。节点目录、go-judge 镜像、运行单元和环境配置由独立仓库维护，协议事实保留在本仓库 packages/judge-protocol。

1. 通过 Judge protocol 发布工作流发布新的精确协议版本。GitHub Packages 读取需 read:packages，人工发布需 write:packages；SSH 公钥不代替包注册表权限。工作流使用最小 packages:write 的 GITHUB_TOKEN，消费仓库必须获准读取私有包。
2. 在独立 Judge 仓库使用固定锁文件安装并执行 build、test、templates:check 与 smoke:program-protocols。专项联调在本仓库显式传入 JUDGE_ROOT=/data/oi-manager-judge，不属于普通 Web/Server 构建测试。
3. 记录旧节点提交、运行单元与环境文件；等待 processingCount 为 0 后停止旧节点。必要时停止新任务分配，沿用主平台 drain/租约恢复，不直接修改任务状态。
4. 环境文件使用 /etc/oi-manager-judge.env（0600）。配置 JUDGE_TOKEN、WS/WSS 地址、沙箱与主平台授予的数据目录；禁止提交凭据或复制正式测试数据到 Git。
5. 同机现存 oi-judge 与 oi-postgres 沿用 Compose project oi-manager；Judge 仓库仅 up judge，不 down、不使用 --remove-orphans，避免删除主平台容器。
6. 通过独立仓库 deploy/install.sh 安装单元，核验新注册的运行版本、协议版本、能力与心跳；执行隔离 C++/程序协议 smoke，检查队列恢复。
7. 回滚仅恢复对应 Judge 提交/产物/单元；协议范围变化时同时恢复匹配 API。无 Schema 变化，不执行数据迁移或手改数据库。

新平台必须和匹配的新 Judge 协调切换，不能先启用严格协议校验却继续保留不报告协议版本的旧执行器。独立运行手册见 Judge 仓库 docs/RUNBOOK.md。

Judge 遥测由独立仓库写入 `.run/judge-metrics.json`；主平台监控和事故取证默认读取 `/data/oi-manager-judge/.run/judge-metrics.json`，支持 `JUDGE_ROOT` 或 `JUDGE_METRICS_SNAPSHOT_PATH` 显式覆盖，不再读取主平台旧快照。2026-10-08 已完成 API/Judge 协调切换，运行版本 1.0.1、协议版本 1；旧 API drain 剩余任务为 0，注册与消费已通过日志核验。
