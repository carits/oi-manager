---
status: current
audience: operations
last_verified: 2026-10-26
source_of_truth: scripts/deploy-production.sh, scripts/lib/*.sh, deploy/systemd/*.service, scripts/install-systemd-services.sh, scripts/promote-api.sh, scripts/promote-preview.sh, offline invariant audits and scheduler services
---

# 部署与回滚

## BOE 协同发布

从 Windows 仓库运行 `scripts/deploy-boe.ps1`。`-Plan` 在 BOE 现有源码上列出可清理及保留目录。`-SyncOnly` 只快进 BOE 的部署源码。接受本地 `develop` 或 `-Ref` 指定的本地分支，快进和实际发布分别持有同一部署锁，实际发布再次核对目标提交。

首次发布通过 `-JudgeRelease /opt/oi-manager/releases/judge-<短提交>-<时间>` 指定已编译且带可信运行清单的制品，或用 `-JudgeSource /data/oi-manager/<Judge源码仓库> -JudgeCommit <完整提交>` 触发冻结安装、构建和测试。后续可沿用最近一次成功回执中固定的 Judge 制品。应用和 Judge 来自独立仓库，分别固定 Git 提交，并核对实际协议包的版本、线上协议号和 JavaScript 文件摘要。协议不一致、没有可信制品或发现未纳入此发布入口的在线 Judge 时，在切流前停止。

API、Web、Worker、Executor、API Router 和 Judge 数据中继使用同一应用制品。Judge 使用同批次固定的制品，验收其当前 PID、可信启动身份、已认证连接和 Server 注册变化。BOE 当前管理本机 `oi-manager-judge.service`。套件回执写入 `/var/lib/oi-manager-runtime/deployments/`，记录应用和 Judge 的完整提交、运行 PID、制品身份及协议摘要。未通过验收时用 `/run` 内的临时启动配置恢复流量和服务，已应用的数据库迁移走既有恢复流程。

成功回执落盘后自动清理应用及 Judge 的历史程序目录，不复制旧程序，不保留固定数量的历史制品。清理限定两个发布根目录中符合命名且可识别的程序目录。当前制品、槽位或服务配置指向的制品、活进程仍引用的路径，以及持有挂载或业务文件的目录会保留。BOE 的快速发布、全量发布和数据迁移均不自动备份数据库。全量发布保留数据完整性检查。数据库、题目数据、提交记录和独立备份任务均在程序清理边界外。历史制品回收后，若需恢复旧软件，应从其已记录的源码提交和协议版本重新取得制品。

## 主站与 Judge 独立验收

同机 BOE 按跨机边界验收。主站和 Judge 运行进程必须同时使用 `single_home_local` 或同时使用 `replicated`。主站的 `TESTDATA_DIR` 与 Judge 的缓存、当前模式数据根目录经真实路径解析后不得相同或相互包含。协同发布在迁移前、切流后各查一次。切流后每隔 2 秒重试整套验收，最多 60 轮，为旧连接的 60 秒占用保护及新连接的逐题库存核验留出时间。仍未通过时按原流程回退。沿用 `legacy_local` 时会阻止发布，`-SyncOnly` 仍然只同步源码。已有环境须先单独完成数据交付和切换，普通应用部署不会替它分配 Home、搬运文件或修改环境变量。

- 迁移前按 Server 的注册清单逐台检查协议兼容范围、基础能力和 `cross_standard_v1`。普通发布检查所有启用且未排空的节点，空清单、离线、超过 60 秒未更新心跳、缺少能力都会阻断发布。相同的版本号、协议文件或生成器预检结果不能证明另一项能力。
- 普通主站切流后最多核验 60 次新心跳和节点能力，每次失败间隔 2 秒，覆盖旧会话保护、重连及下一次心跳。失败时不写成功回执，此时流量已经切换，按恢复流程处理。普通发布不根据本机日志重启 Judge，`--restart-judge` 只重启本机服务。
- BOE 仍要求唯一在线节点。切换到不同 Judge 制品时，允许旧节点先通过拓扑检查以便升级。新制品必须重新认证、换连接并通过完整能力核对，失败走原协同回退。
- 排查时分别记录主站和各 Judge 的仓库提交、上报能力及对应任务结果。缺能力先升级对应 Judge，禁止修改注册记录或放宽领任务条件。数据交付另查 Home、清单和摘要，并通过业务入口分别验收生成器预检、正式数据验证、发布前检查。目录隔离和注册检查通过只代表前置条件满足。

## BOE 从共享目录迁入固定节点

此流程仅适用于原 BOE 的单台 `judge-1`。普通发布不做历史迁移。迁移只改变评测数据的存放位置与节点关联，题目所有权不变。已有业务引用、文件名和原始目录全部保留。未获维护窗口和数据变更授权时止于预览。

1. 通过 `scripts/deploy-boe.ps1` 的 `-SyncOnly` 同步已审阅的脚本，再运行 `-Plan`。当前 API 仍为 `legacy_local` 时，核对旧库身份、节点、逐题归属、操作状态、原文件真实路径、大小、SHA-256、对象及测试点，输出摘要及计数。预览不改数据，不表示可以发布。摘要变化时重新核对。已隔离的 `legacy:training-fixture` 必须仍为私有、归档的历史夹具。空题保留现有归属，未分配的空题留到首次上传。
2. 进入维护窗口，关闭业务写入，排空任务并核验结果已确认。记录当前配置项和运行回执，原始文件留在原位，不另行备份。为中继单独创建仅 root 可读写的 `/etc/oi-manager-judge-relay.env`，只包含 `JUDGE_SINGLE_HOME_ID=judge-1` 和独立生成的 32 字节随机令牌 `JUDGE_DATA_RELAY_TOKEN`（64 位小写十六进制）。不要在命令参数、记录或代码中放入值。确认 `/data/oi-judge/data` 独立且由运行用户管理，初次迁移应为空。停止 API、Worker、Executor、原中继和 Judge，临时阻止自动拉起。保留数据库。此时仍使用原部署与业务配置。
3. 单独使用 `scripts/deploy-boe.ps1` 的 `-PrepareJudgeData <预览摘要>`。在发布锁内复查停写、双配置一致及摘要，不生成备份，启动独立临时中继。每个文件按内部 ID 传输，校验回读。同名文件只能原样复用。冲突时停止，保留已交付文件以便核对重试。再次锁定并核对原始记录，只为有文件且未分配的题创建指向该节点的 Home。原 Home 不改派，脚本不置 READY。导入结束关闭临时中继，留存迁移摘要。
4. 保持外部维护。主站的发布环境和两槽、Worker、Executor 实际使用的环境文件须保持一致，均配置 `JUDGE_DATA_MODE=single_home_local`、`JUDGE_HOME_MODE=observe`、`JUDGE_FIXED_HOME_MODE=strict`、`TESTDATA_INVENTORY_READY_GATE=enforce`、`JUDGE_SINGLE_HOME_ID=judge-1`、`JUDGE_DATA_RELAY_URL=http://127.0.0.1:13003`、匹配的独立中继令牌和 `JUDGE_LOCAL_DATA_ROOT=/data/oi-judge/data`。保留主站原 `TESTDATA_DIR`。Judge 的私有环境采用相同的数据模式、observe 和节点数据根，单独设置 `TESTDATA_DIR=/data/oi-manager-judge/testdata-cache`，预建可写缓存。核对 unit 及覆盖文件，移除 Judge 对旧目录的写入授权，Judge 不接收主站数据库配置。中继只使用独立环境文件。
5. 在维护隔离内启动原槽和 Judge 载入新配置，确认没有业务流量后用统一入口执行 `-Full`。首次版本切换前禁止写入。新 API 在已认证连接上请求清单，核验文件后由既有库存服务补齐缺失的对象。验收逐题检查当前连接、启动标识、卷、归属版本和全部文件，另通过中继回读；不接受旧连接的快照。核对系统隔离、任务队列及经授权业务入口的生成器预检、正式数据验证、发布前检查后再开放服务。
6. 发布前失败保持停写，核对原文件、迁移摘要和日志。发布中失败按协同回退恢复进程及流量指针。该回退不会自动撤销离线数据变更。需要退回原数据模式时，先保持隔离，撤销本次新增的环境设置并恢复原权限和服务配置，核对新增 Home 的审计摘要、原文件及全部新增操作。涉及数据回退须另行审批并遵循恢复流程。已经开放写入后必须先对账新增文件，禁止直接切回旧目录或覆盖数据库。

## 当前 BOE 发布边界（2026-10-26）

当前使用唯一自动发布入口部署教学与数据市场第一批 `0851803b`，脚本执行正式备份、全新构建、迁移状态检查、身份安装和蓝绿/金丝雀切换；本批无Schema变化，另一分支未验证的迁移未纳入发布。应用提交、制品、实际PID、可信运行身份及公网认证只读探针已核对，准确回执和未完成范围见[稳定状态](../STATUS.md#2026-10-26-boe-教学与数据市场首批修复发布)及[教学正确性记录](../archive/history/development/TEACHING_CORRECTNESS_20261026.md)。此前 `2f71209a` 商品绑定守卫迁移演练及结构签名证据仍按历史发布记录保留。

本次保留旧产物和备份用于回退，不手工清理 release 目录。独立 Judge 未重新构建或部署，不据主应用发布成功宣称其严格准入完成。难度标准及校准资料仍为草案。

## 稳定发布入口（当前唯一日常入口）

生产环境只允许从仓库根目录执行：

    pnpm deploy:production

部署采用**轻量级蓝绿平滑发布 + 保留最近 3 个稳定 Release + 人工紧急恢复**（不做自动回滚）：

1. 在部署锁（`/run/lock/oi-manager-production-deploy.lock`）内完成代码同步（`--sync-commit <sha>`）、依赖安装、构建与向前兼容的数据库迁移；CI（`.github/workflows/deploy-boe.yml`）不再在无锁状态下执行 `git reset --hard`。
2. 完整制品在 `/opt/oi-manager/releases/.staging/<release>.<pid>` 中构造并生成校验全部 4 份运行清单后，同文件系统原子 `mv` 晋升至 `/opt/oi-manager/releases/<release>`。
3. 同时拉起非活动 **API 候选槽（3302/3303）** 与非活动 **Web 候选槽（`oi-manager-web@3000` / `oi-manager-web@3001`）**，通过 API `readiness`、业务探针与 Web `/login` + `/ops-version` 校验后才执行切流；任一失败则停止候选实例、线上零影响。
4. 原子切换 API 活动指针（`api-active-upstream`）与 Nginx Web 上游配置（`/etc/nginx/conf.d/oi-manager-web-upstream.conf` + `nginx -t && systemctl reload nginx`），排空旧槽位，再交接 `oi-manager-worker` 与 `oi-manager-executor@1`。`api-router.mjs` 未变更时不重启 Router，独立 `oi-manager-judge.service` 默认不随主应用发布重启（需更新时显式传入 `--restart-judge`）。
5. `--cleanup` 默认保留当前活动版本与最近 **3 个**历史稳定 Release（`OI_MANAGER_KEEP_RELEASES=3`），不删除历史备份与任何被槽位、systemd 或活进程引用的制品。

`main` 正式发布在改动工作树、迁移或安装服务前读取 Router 返回的活动 API 运行身份，并验证活动提交是候选提交本身或祖先。本地缺少活动提交、运行身份无法确认、候选遗漏线上热修复时，日常发布停止。先把线上修复纳入发布主线，再重试。经批准的历史版本回退使用下述恢复入口。

人工紧急恢复入口：

    sudo pnpm deploy:restore -- --list
    sudo pnpm deploy:restore -- --release <Commit|Release目录名|previous>

紧急恢复与日常发布共用同一部署锁：校验历史 Release 完整性和可信清单 → 拉起旧 API/Web 候选并通过健康检查 → 管理员确认后平滑切流并交接 Worker/Executor → 记录恢复回执。

发布前演练使用：

    pnpm deploy:production:dry-run

新版本健康验收通过后，才允许执行：

    pnpm deploy:production --cleanup

--cleanup 只清理超出保留策略且已解除引用的过期代码与 Web 产物，不删除数据库备份。生产禁止手工执行 prisma db push、prisma migrate dev、复制 .next/dist，也禁止直接删除 /opt/oi-manager/releases。本节以下手工提升脚本仅用于受控故障回退或维护，不是日常发布入口。

本次稳定发布的提交号、发布目录、数据库迁移状态、备份校验值、API/Web 构建身份和服务验收结果见 稳定状态记录。

Web 金丝雀及监控导出默认使用与发布构建一致的 Node 运行路径。首次安装 Web 运行身份时，允许旧 runtime-identity.conf 不存在；发布会记录原配置是否存在。Web 金丝雀或健康检查失败时，恢复原身份配置的内容或缺省状态，并恢复原版本指针。

## 启动时运行身份

### BOE 环境差异

BOE `120.48.150.34` 使用系统 Node 与 Docker PostgreSQL。统一发布入口支持显式设置 `OI_MANAGER_DB_CONTAINER=oi-postgres`：备份、归档验证和只读计数使用该容器内同版本客户端，通过标准输入输出保存到宿主机备份目录。不设置该变量时继续使用主机 PostgreSQL 客户端。数据库配置按受信任的环境文件加载，支持带引号的连接串，不把连接凭据写入发布日志。
含已验证的字段迁移时，先完成候选构建，再执行迁移与切流，避免构建失败后只留下数据库变化。Web 在 3200 端口通过登录与 API 代理就绪检查后才重启正式实例；失败时恢复原 Web 身份配置。备份、迁移和切换仍由同一发布锁保护。


BOE 发布时显式设置候选仓库的 `OI_MANAGER_ROOT`、现有 `OI_MANAGER_SERVER_ENV`、Router 实际使用的 `API_ACTIVE_UPSTREAM_FILE`，以及 `OI_MANAGER_NODE_DIR=/usr/bin`、`OI_MANAGER_NODE_BIN=/usr/bin/node`、`RUNTIME_USER=ecs-user`、`RUNTIME_GROUP=ecs-user`；仍只执行 `pnpm deploy:production`，不得复制其他服务器的目录或数据库配置。

依赖安装使用锁文件与工作区中已登记的构建许可，不使用当前 pnpm 不支持的 `--allow-build` 参数。正式产物携带本次安装的依赖和 Prisma Client，不链接到工作树的可变依赖目录。API、Worker、Executor、Web 分别生成和安装身份清单；安装器按组件使用对应入口和工作目录，不能把所有组件启动成 API。

发布入口固定构建文件掩码为 `022`，避免调用者的 `077` 导致服务账号无法读取新产物；数据库备份、凭据与私有回执仍使用各自显式的 `0700/0600` 权限。每次生成 Prisma Client 前，解析当前工作树 pnpm 安装的真实生成目录，只清理白名单内的 `.prisma/client`，拒绝越界或指向外部的符号链接；不复用旧生成文件及其权限，不操作活动发布目录。
运行身份安装器只开放本次制品的 `.run` 与 Web 缓存写权限，不开放业务代码写入；`.next-current` 无论目录还是符号链接都必须被 Git 忽略。已有监控快照服务同步使用正式制品内的导出脚本和工作目录，导出器只接受明确的旧目录或 `/opt/oi-manager/releases/main-提交-时间/apps/server`，禁止越界路径。


发布前仍需验证最新备份恢复升级和空库安装路径；未通过时不迁移共享业务库、不切换服务。BOE 现有题目、测试文件和附件不属于部署清理范围。

systemd 的 API、Web、Scheduler、Executor、Judge 使用同 PID launcher。先提交源码并构建，再运行 `node scripts/create-runtime-manifest.mjs <component> <relative-entry> <output> <artifact-path...>`。Server 输入包含应用 dist、Contract/Shared/协议 dist、schema 与锁文件；Web 输入包含实际 Next 发布目录（不含可变 cache）、配置、锁文件与入口；Judge 输入包含 dist、锁文件及入口。禁止将未知来源的旧构建标为当前提交。

`sudo bash scripts/install-runtime-identity.sh <root> <component> <instance> <manifest>` 校验制品后安装 root 所有的 0444 清单到 `/etc/oi-manager/releases/<commit>/<component>.json`，并在实例 drop-in 固定摘要；不重启、不迁移。实例为 api/3302、api/3303、web/3000、worker/singleton、executor/1、judge/local。同一提交已有不同制品时拒绝覆盖清单。

启动器核验清单所有者、全部父目录不可替换性、摘要、入口和制品文件，固定 commit、releaseId、processBootId、pid。releaseId 为组件制品清单 SHA256，不含部署路径和提交号。后续 Git 或清单变化不更新已启动身份；缺少可信清单时 supported=false、commit/releaseId=null，不以包版本代替。

每实例向私有 `.run/runtime-identities/<component>-<instance>.json` 以 0600 原子写入，每 10 秒刷新 observedAt。Judge metrics 同时携带 runtimeIdentity，最长 30 秒采样。验收核对 systemd MainPID、安装摘要、独立启动 UUID 与时间戳；不得通过公共 Web/API 暴露文件。

这只是可信部署者安装的本机启动身份，不是签名 CI 制品、整个执行目录不可变、业务 drain、六类 durable ACK 或完整安全滚动升级证明，也不替代已有发布门禁。


当前线上使用 systemd 管理 Web、稳定 API Router、蓝绿 API、单例 Scheduler、可并行 Executor 和 Judge。PM2/Nix/开发 watch 进程不属于现行部署链。详细 unit 参数见 [SYSTEMD_DEPLOYMENT.md](SYSTEMD_DEPLOYMENT.md)。

Judge 本地数据中继的候选安装文件为 `deploy/judge-data-relay.mjs` 与
`deploy/oi-manager-judge-data-relay.service`。它只监听回环地址的 13003/13004，
按节点 Token 校验请求，并先写临时文件再原子改名；启用前须把两个节点 Token 写入受保护的
`server.env`。发布脚本会用本次发布显式传入的 `RUNTIME_USER`、`RUNTIME_GROUP`、
`OI_MANAGER_NODE_BIN` 和 `OI_MANAGER_SERVER_ENV` 渲染 unit，避免依赖其他主机的固定账号、Node
路径或环境文件；安装后核对端口监听、鉴权失败响应、目标目录权限和上传、下载摘要。下载以只读文件描述符流式返回，并从同一个文件计算 SHA-256。该文件存在于仓库不表示
生产机已经安装或已切换，正式启用仍需走标准候选发布、Judge 重连和数据生成队列验收。

仓库不再提供旧 PM2 ecosystem manifest 或 `start:production` 入口；`architecture:check` 会拒绝重新引入 PM2 生产脚本或 manifest。生产安装、提升和回滚必须使用 `deploy/systemd` 与对应脚本。

正式域名已启用 HTTPS 与证书自动续期。Secure Cookie、HSTS 和 nonce CSP 的配置与回滚依据当前 Nginx、环境变量和安全检查；首次切换过程保存在[已归档的 TLS 发布记录](../archive/history/operations/TLS_ROLLOUT.md)。

安装运行身份时，API、Worker 与 Executor 会各自安装 `library-compatibility.conf`。它在启动前调用发布目录外的 `/usr/local/lib/oi-manager/check-library-runtime.cjs` 检查数据库与待启动制品。已有新题库数据时，回退操作必须选择支持这些数据的制品。题库功能开关、转移盘点和恢复步骤见[运行手册](RUNBOOK.md)。

## 浏览器故障接入监控平台

React 路由和应用外壳错误边界调用现有 `/api/telemetry/client-errors`，服务端只记录脱敏指纹、路由和构建标识，不记录原始堆栈。活动 API 的五分钟指标窗口包含 `client_telemetry` 事件。

本机 `oi-manager-ops-runtime-snapshot.timer` 每分钟将活动 API 槽的指标转换为运维平台采集器支持的 `runtime.json`；`errorCount` 包含 API 5xx 与浏览器错误数量。读取活动槽时以 Router 指针及对应 systemd 工作目录为准，不把候选槽误报为正式服务。快照位于 `/var/lib/oi-manager-node/ops-snapshots`，只含聚合数值；数据过期时标记 `stale`，不伪报健康。采集器的 `snapshotRoot` 指向该目录后，通过现有受限本机隧道向运维平台上报，不配置邮件或其他外部收件通道。

安装时先以 `ecs-user` 创建快照目录，再安装 `deploy/systemd/oi-manager-ops-runtime-snapshot.{service,timer}` 并启用 Timer；采集器配置变更前保留原文件，设置 `snapshotRoot` 后重启 `oi-manager-agent.service`。每次切换发布根目录时同步更新导出 Service 的脚本路径。验收必须检查快照 `source=runtime`、采集器没有拒收日志，并从运维平台读回该节点的 runtime 来源；仅 HTTP 202 或本地日志不能证明平台已收到。平台侧告警规则与通知渠道由运维平台配置，本导出器不直接发送告警。

### 运维 Agent 上报地址配置

超级管理员在 OI-manager 的“运维上报”页面配置目标，不直接编辑数据库或 `/etc/oi-manager-agent/agent.json`。配置按环境和节点 ID
保存，地址修改与 Token 轮换分别提交并使用 revision 防止旧页面覆盖新配置。Token 使用独立密钥加密保存，页面只显示“已配置”。

主机安装 `scripts/install-ops-agent-sync.sh`（参数为 `/etc/oi-manager/ops-reporting-sync.env`），并准备权限 600 的同步器 Token 文件。同步器由
`oi-manager-ops-agent-sync.timer` 每 15 秒运行，从回环内部接口拉取期望版本，原子更新 Agent 地址和 `secretRef` 指向的 Token 文件，
重启 Agent 后回报应用结果。首次安装会导入现有 Agent 配置；如果现有 Token 文件不可读，页面会保持未注册，禁止伪造已应用状态。

同步器配置示例见 `deploy/observability/ops-reporting-sync.env.example`。生产环境必须配置 `OPS_REPORTING_ENCRYPTION_KEY`、
`OPS_REPORTING_SYNC_TOKEN`，并确保同步器环境文件和 Token 文件权限为 600。远端地址必须使用 HTTPS，本机隧道只允许回环 HTTP。
发布脚本会在同步器已安装时自动更新其脚本路径；部署验收需同时检查同步器、Agent、`/api/readiness`，并从运维平台回读实际 runtime 来源。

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
6. 使用 `scripts/promote-api.sh` 原子切换 Router 指针。该脚本是 API 重新部署的唯一切换入口：默认读取 `/data/oi-manager/config/api-active-upstream`，使用发布锁防止并发，候选槽必须通过 `/api/readiness` 且运行身份为 `loaded` 后才切流；切流后再次探针失败会自动恢复旧槽。

API 重新部署只执行：

```bash
cd /data/oi-manager/governance
OI_MANAGER_ROOT=/data/oi-manager/governance \
API_ACTIVE_UPSTREAM_FILE=/data/oi-manager/config/api-active-upstream \
bash scripts/promote-api.sh
```

只修改 API 时使用 `bash scripts/promote-api.sh --api-only`，Worker 和 Executor 继续使用原版本。Router 返回的提交与制品标识必须与候选槽一致才完成切换。

禁止手工修改 Router 指针、直接重启活动槽或跳过候选 readiness。Web 仍使用 `scripts/promote-preview.sh`，不与 API 槽切换混用。
7. 旧实例收到 drain 信号后向 Judge 发送 1012，等待连接和在途请求退出。
8. 重启唯一 `oi-manager-worker.service` Scheduler 和 Executor 实例；第二个 Scheduler 必须被 leader lock 拒绝，多个 Executor 通过逐任务 lease 协作。
9. 验证 Judge 已重新注册、队列继续消费且没有残留 `judging/finalizing` 任务。

### Stable/Evolving 数据槽发布检查

当前每题最多只有 Stable 与 Evolving 两个数据槽，不存在 Revision 或历史版本。涉及测试数据槽的发布必须额外确认：

1. 数据库中不存在旧 Revision 表或 revisionId 列，物化目录只包含 `slots/stable` 与可选的 `slots/evolving`。
2. Contest 使用 Stable 长期 Reader；Training 每次提交读取 Evolving，缺失时回退 Stable；Assignment 每次提交读取 Stable。
3. legacy_local Writer 关闭目标槽 gate 后等待已有 Reader；replicated Writer 在 REPLICATING 期间保持旧槽可读，目标达到可用 READY 后才关闭 gate、排空 Reader，再以 fencing token 原子替换槽；不得绕过屏障直接覆盖文件。
4. Promotion 验证当前 Evolving 后更新 Stable；临时验证副本不进入业务模型，底层 `TestdataObject` 按内容寻址复用。
5. 候选 API、Worker、Executor 和 Judge 必须通过 Stable 练习、Evolving 训练、Contest Stable Reader 与 Promotion 闭环后才能恢复流量。

旧 Revision 到双槽的一次性迁移已经完成，历史步骤只保存在 Git 与归档发布记录中，不得在日常发布时重复执行。

### 数据库安装与历史迁移边界

上文的双槽迁移记录不代表历史 migration 全链空库重放通过。真实安装阻塞是旧 baseline 的 empty bootstrap 在 `20260925` 迁移的 drop_constraint 阶段失败；不得改历史 SQL、校验和或旧 baseline 修饰结果。新 baseline 安装成功也不等于旧 baseline 或历史全链成功。

本轮由 Goodall 使用官方 `pnpm db:baseline:create`（scripts/create-database-baseline.mjs）创建新不可变 epoch `20261008_judge_dataset_v2`，使用验证过的备份恢复库结构签名作为输入。生成器创建新的 schema.sql/manifest.json 并拒绝覆盖已有 epoch；所有历史 migration 与旧 baseline 原样保留，`apps/server/prisma/baselines/current.json` 仅切换 epoch 指针，不改写历史内容。不得以手工编辑快照、删除迁移、任意 resolve 或只切指针代替安装验证。

首个未发布候选暴露另一真实安装阻塞：empty bootstrap 中，生成时使用的 `apps/server/prisma/bootstrap/supplement.sql` 的 `BlogReference_target_shape_check` 引用了已删除的 `problemRevisionId/trainingId`。这不是可以忽略的安装问题；baseline 元数据检查通过不证明 SQL 可安装。Goodall 按 rehearsal 与现有正式 migration 的实际约束修正 bootstrap supplement，仅使安装模板同步已经应用的结构，不修改历史 migration、旧 baseline、业务接口或业务规则。失败的未发布候选只暂存 `.run` 作为审计证据，不发布、不作为正确 baseline；修正补充后用官方生成器重新生成正确 candidate，再执行两条安装路径和结构签名核验，不沿用旧候选的检查结果。

Godel 对失败候选的结构核对还确认模板多出已退役 CHECK、4 个 trigger、2 个 function，缺少 5 个 CHECK、3 个 partial index 和一个现有孤立函数；SolutionVersion 的 immutable function 旧 Revision 字段也与正式 slot 迁移定义不一致。安装修复必须同步这些已应用定义，保留历史 migration 与业务接口，不能只让 bootstrap 不报错就结束。完整规范结构签名仍要求相同，包括孤立函数，不能排除差异或已知风险来制造一致；具体存量函数边界见 [数据模型](../architecture/DATA_MODEL.md#安装对齐与存量函数风险)。

校准前最后三项严格签名差异为：模板 `ContestInvitation.updatedAt` 缺存量已有的 `CURRENT_TIMESTAMP` 默认；`TrainingRoundLifecycle` 的 PAUSED/ENDED 顺序不同；`Contest_publicId_seq` 初装 int32、存量 bigint。Goodall 已仅将 Schema 默认/枚举顺序及 bootstrap 序列元数据校准到存量，不改业务字段类型、Contest.publicId/题号分配规则、历史 migration 或签名脚本。正确 candidate 重生成后已完成两条安装路径与完整签名复验，没有放宽比较。

全新空库使用仓库官方 baseline 初始化：先确认 DATABASE_URL 指向获准的独立空库，运行 `pnpm db:bootstrap:check`，审核目标与 baseline 后才运行 `pnpm db:bootstrap`。该受控脚本读取 `apps/server/prisma/baselines/current.json`，校验快照和历史校验和、拒绝非空库，加载 baseline 并执行 baseline 之后的 migration。安装路径验收使用 `pnpm db:install-paths:verify`；不得用 `db push`、随意 resolve 或删历史迁移制造通过。

存量生产库保留数据，备份与校验后按标准 `prisma migrate deploy` 执行新增迁移，绝不运行空库 bootstrap。本轮 replica Schema 仍是工作树成果，未在正式库应用；隔离库门禁、正式备份恢复库升级与真实发布分别报告，由部署负责人授权和执行。
固定评测机 `single_home_local` 模式下，部署不执行全库测试数据写入或修复，也不扫描主服务本地测试数据目录。部署只运行只读 `pnpm --filter server testdata:check --strict`；该检查同时核对数据库文件/对象、测试点摘要以及当前固定 Judge 的 VERIFIED 库存清单，发现库存与数据库缺行、额外行或 SHA/大小不一致时阻断受影响题目的评测准入。已知物理缺失题目保持 `PENDING/ERROR`，只阻断受影响题目。需要迁移时必须独立执行 `testdata:reconcile --plan`，审核计划并备份后，再明确使用 `--apply --problem-id <id> --backup-confirmed`，逐题事务、可重跑且保留审计记录。

固定 Home 的 `READY` 只由认证 Judge 的 `home_inventory` 完整快照产生。快照必须绑定当前连接、进程启动标识、数据卷、Home epoch，并逐文件核对大小、SHA-256、对象和测试点引用；上传接口返回单文件摘要只能进入 `VERIFYING`。断线、重启、卷变化或库存不完整时自动转为 `STALE/PENDING`。普通软件发布与数据迁移分离，代码回滚不回滚数据库数据。

门禁采用分阶段开关 `TESTDATA_INVENTORY_READY_GATE=enforce`：未设置或不是 `enforce` 时保留旧 Home 的兼容读取并观察新库存，不把旧 READY 转写成新证据；Judge 能力升级、存量库存对账和抽样验收完成后，才在独立配置变更中启用 `enforce`。新上传从发布起始终进入 `VERIFYING`，不会因兼容读取重新标记 READY。

正式 migration 的前置门槛是：最新备份恢复到隔离库后升级成功、修正 supplement 后生成的正确 `20261008_judge_dataset_v2` candidate 在另一独立空库 bootstrap 成功，并且两库的规范结构签名对比一致。baseline 元数据/校验和检查通过不能替代这两条真实安装路径；不满足时阻止生产迁移，保留失败与修复证据。

2026-10-08 实际安装路径验收已 PASS。依据 `.run/replica-v2/install-paths-agent.log` 的最新记录，官方 `scripts/verify-database-install-paths.sh` 使用真实备份的隔离恢复库进行升级，并与独立空库比较：

- 空库：baseline `20261008_judge_dataset_v2`，96 条 baseline migration、0 条后续 migration、197 张表，seed 与 migrate deploy 均验证通过。
- 备份恢复升级库：197 张表、108 条 migration 记录、20,270 个用户，migrate deploy 验证通过。
- 完整规范结构签名：`af29bd0dd6d70a29acbd954720666428176c51b22b607470c28e82b6be1bc5b5`，`schema_match=true`，`exit_code=0`。

这是严格空库安装与真实备份恢复升级验收，不是正式数据库执行了 migration，也不是生产服务已部署。此前失败、未发布候选与修复记录继续保留；不据此更新 STATUS 或称历史全链、所有业务更新全面通过。本次验证事实至此冻结。

安装路径验收不代表相关业务更新已验收。两个现有库与模板共同存在的 DataProduct/QualityEvaluationJob 旧 revisionId 函数风险本轮保留，不在安装模板修复中改业务语义。此次正式 `legacy_local` 发布不新启用 quality 功能；后续启用复制质量流程前须另行处理上述风险并验收，不将 full signature 一致、构建或安装通过描述成全面业务验收。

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

当前 BOE 验收入口为 `http://120.48.150.34`；`www.carits.top` 已用于其他系统，不能作为本项目当前部署或 HTTPS 验收依据。历史 HTTPS 配置与证据不代表 BOE 当前已启用 HTTPS。部署完成不能只凭构建成功判断，必须核对候选与正式 BUILD_ID、API readiness、Router 指针、Judge 注册和外部 HTTPS 探针。真实外部告警、异机日志或备份等需要所有者资源的事项，只有取得实际送达或恢复证据后才能标记完成。

## Judge 独立发布

执行仓库为 [oi-manager-judge](https://github.com/carits/oi-manager-judge)。主仓库 systemd 安装器不再安装、重启 Judge；主 Compose 只管理数据库。节点目录、go-judge 镜像、运行单元和环境配置由独立仓库维护，协议事实保留在本仓库 packages/judge-protocol。

1. 通过 Judge protocol 发布工作流发布新的精确协议版本。GitHub Packages 读取需 read:packages，人工发布需 write:packages；SSH 公钥不代替包注册表权限。工作流使用最小 packages:write 的 GITHUB_TOKEN，消费仓库必须获准读取私有包。
2. 在独立 Judge 仓库使用固定锁文件安装并执行 build、test、templates:check 与 smoke:program-protocols。专项联调在本仓库显式传入 JUDGE_ROOT=/data/oi-manager-judge，不属于普通 Web/Server 构建测试。
3. 记录旧节点提交、运行单元与环境文件；等待 processingCount 为 0 后停止旧节点。必要时停止新任务分配，沿用主平台 drain/租约恢复，不直接修改任务状态。
4. 环境文件使用 /etc/oi-manager-judge.env（0600）。配置 JUDGE_TOKEN、WS/WSS 地址、沙箱与主平台授予的数据目录；禁止提交凭据或复制正式测试数据到 Git。
5. 同机现存 oi-judge 与 oi-postgres 沿用 Compose project oi-manager；Judge 仓库仅 up judge，不 down、不使用 --remove-orphans，避免删除主平台容器。
6. 通过独立仓库 deploy/install.sh 安装单元，核验新注册的运行版本、协议版本、能力与心跳；执行隔离 C++/程序协议 smoke，检查队列恢复。
7. 回滚仅恢复对应 Judge 提交/产物/单元；协议范围变化时同时恢复匹配 API。仅 Runtime 的发布不执行数据迁移或手改数据库；涉及主平台新增 Schema 时另走数据库发布与回退评估，不把 Judge 回滚当作 Schema 回滚。

新平台必须和匹配的新 Judge 协调切换，不能先启用严格协议校验却继续保留不报告协议版本的旧执行器。独立运行手册见 Judge 仓库 docs/RUNBOOK.md。

Judge 遥测由独立仓库写入 `.run/judge-metrics.json`；主平台监控和事故取证默认读取 `/data/oi-manager-judge/.run/judge-metrics.json`，支持 `JUDGE_ROOT` 或 `JUDGE_METRICS_SNAPSHOT_PATH` 显式覆盖，不再读取主平台旧快照。2026-10-08 已完成 API/Judge 协调切换，运行版本 1.0.1、协议版本 1；旧 API drain 剩余任务为 0，注册与消费已通过日志核验。

### V2 工作树交付与正式模式

2026-10-08 已在 `47.99.222.76` 同机部署：主平台 PR #18 合并提交 `ab5076fe`，独立 Judge PR #1 合并提交 `1b55d1f`，运行版本 `1.1.0`、协议包 `2.0.0`、WS `2`；保持 `legacy_local`。 主应用运行目录 `/data/oi-manager-response-refactor`，Judge 运行目录 `/data/oi-manager-judge`，协议发布 workflow `37671020757`。实际注册已核验六项基础能力、连接可用、集群 alerts 为空；可选复制能力不在当前模式启用。

两仓代码已合入 main 并实际运行上述提交。正式迁移完成后登记 96 个数据槽、784 个对象，重跑只读核验 changed=0；1218 条 Submission、1222 条 JudgeRun 的原字段校验值均保持不变，没有重评或新建正式测试提交。

最新正式部署范围仅同机 `47.99.222.76`，Judge 不迁往其他服务器。本轮已发布范围仅 split + metadata 与 optional replica 能力；主平台与 Judge 正式保持 `JUDGE_DATA_MODE=legacy_local`，原因是同机不复制数据，不是当前空间不足。现有测试数据和目录不搬迁，沙箱与结果保留，不调用 Judge 重评历史。经用户授权清理 `/data` 历史缓存、Penpot 和旧备份后，最新实测 `/data` 空闲 23 GB、系统盘空闲 21 GB。未来 replicated 仍须满足独立空间审计，不降低 `DATA_SYNC_MIN_FREE_GB` 或关闭校验绕过门禁。V2 能力、隔离测试与未来跨机验收分开记录，本轮没有 replicated 生产启用或跨云 PASS，不宣称跨机复制验收。

Server 最终构建、23 项定向单测、6 项真实 PostgreSQL 集成测试通过；Judge 98 项测试及 10 项节点运维测试通过。API 蓝绿由 3303 提升至 3302，readiness/health、Web 3000 与正式 HTTPS 登录页均为 200。Web 源码未变，保留正式 BUILD_ID `GnDaBhC2KwWDYQQmzVhdc`，未提升候选 `mEavPlIe5NioU_tqUwV0P`。浏览器下载受网络阻塞，未执行页面 E2E；GitHub Documentation 仍受主干未安装 TypeScript 的 CI 问题阻断，未宣称 CI 全绿。

当前保留的 Web 产物仅验证 legacy_local；未来启用 replicated 前需发布匹配 REPLICATING 契约的 Web 并完成页面验收。未来获准启用 replicated 时，先验证目标磁盘余量、持久 CAS、只读 rsync/SSH 源、独立同步密钥和固定 known_hosts，再验证断线续传、SHA-256、重连 inventory、缺失/损坏、GC 与四类任务便携程序配置。不要在任务执行中同步数据。placement 默认只规划一个选定目标，不机械全节点复制；比赛预检默认每题一可用 READY。无 READY 的任务保持 QUEUED，不消费 attempt 或候选额度。业务屏障与协议详见 [Judge 架构](../architecture/JUDGE_AND_SUBMISSIONS.md#dataset-manifest-与节点放置)。

### 监控与运行审计职责

主平台负责 API/Router、Scheduler/Executor、PostgreSQL、业务队列、placement 新鲜度和业务租约；主平台 `pnpm runtime:audit` 不再审计 Judge unit、go-judge 容器或 Judge 数据盘。平台监控与 `incident:capture` 可读取显式配置的 Judge 遥测，用于关联业务事件，不拥有节点执行进程，也不能把主平台门禁当成 Judge 节点通过证明。

独立 Judge 负责自身 service/go-judge、连接与任务、持久 CAS 空间、复制进度、节点运行审计、节点监控及事故证据。入口是独立仓库 `node scripts/runtime-audit.mjs`、`bash scripts/monitor-node.sh`、`bash scripts/incident-capture.sh`；运行前核对实际发布版本和环境路径，不在开发树误审计生产后宣称开发能力通过。遥测可读不代表新的节点监控 timer、告警通道或跨机部署已安装；安装与故障送达需独立实证。

真实发布事实已同步 `docs/STATUS.md`。节点 runtime:audit、monitor、sandbox:smoke 均通过，沙箱返回 Accepted 且文件库存 0→0。数据库备份 `/data/backups/oi-manager/automatic/pre-replica-v2-migration-20261008.dump`，旧应用/Judge 产物与环境回滚备份 `/data/backups/oi-manager/replica-v2-release-20261008` 均保留；不隐去旧安装失败或存量质量触发器风险。

## Ops 运行身份接入准备（待统一验收，未部署）

接口和字段的唯一定义见 [系统架构](../architecture/SYSTEM_OVERVIEW.md#ops-只读运行身份源码新增待统一验收)。可信制品必须包含正确组件的固定 release-identity.json；版本目录与运行代码由发布方保护为不可变。主项目只声明启动时加载的清单，不自行生产 CI 或签名证明。

接入前由管理员在独立维护计划中配置安全的应用状态目录，设置 OPS_BACKGROUND_STATE_ROOT。目录预先创建、归应用身份所有、不可被其它用户写入；不放秘密、数据库或测试数据。每个 Executor 的 OPS_RUNTIME_INSTANCE 与 Ops 策略 services.executor 的零起始位置准确对应；Scheduler 固定零。配置 unit/目录和安装不是普通配置保存或测试连接的副作用。本批未改模板或安装这些配置，当前真实节点仍缺新状态。

Web 的服务 cwd 必须是该次制品的 apps/web，启动钩子读取经 realpath 固定的目录。API、Scheduler、Executor 从各自已加载代码模块的目录寻找清单，不能共用一个可替换应用目录；Root 应先核验完整不可变制品。API readiness 的数据库 ready 可以与 release=null 同时出现，这时只说明业务数据库可用，运维发布资格缺失。Web /ops-version 的 missing/invalid/uninitialized 返回 503，不把旧磁盘 RELEASE_REVISION 补为正常。

后台的状态写入中断不重启业务、不让 Ops 终止任务。发布核对需同时核验实际 unit PID、内核 boot/进程起点、捕获身份与已安装的 commit/摘要。停机回读需原 PID/boot/ticks、准确版本、drained 与 systemd 正常退出一致；缺项保留待核对。代码回退不回退数据库或业务数据。

先完成剩余协作源码，再统一执行当前工作树依赖、定向用例、构建、文档影响/架构/API/浏览器门禁及 Linux 受限身份故障场景。源码分支 codex/ops-split-runtime-contracts 基于 11d3ae9c，所有本批命令未执行，不列为部署证据；不修改现有同机部署记录或 STATUS。

## API 逐路由只读快照（2026-10-18）

Main 上 Router、Scheduler、Executor 的低权限 Agent 读不到跨用户的 `/proc/<pid>/cwd`，因此它们的已加载版本由固定主机采集器证明，安装与权限见[Main 非 API 进程运行身份事实](../ops-main-service-identities.md)。Agent 尚未消费该协议前，这三个服务必须显示版本未知；采集器存在也不能直接等同 Ops 联调完成。

API 发布包启动时自动列举真实注册路由，仅在配置 `METRICS_SNAPSHOT_PATH` 的节点写入对应 `api-3302|3303-route-catalog.json` 与已结束窗口 `api-3302|3303-route-window.json`。这是应用私有目录；Agent 不直接读取。主机把本提交的 `scripts/ops-merge-api-route-snapshots.py` 安装到 `/usr/local/libexec/oi-manager/`，并把 `deploy/oi-manager-ops-api-routes.service`、`.timer` 安装到 `/etc/systemd/system/`，均设为 root 所有、0644；`systemctl daemon-reload` 后启用 timer。定时器只向 `/var/lib/oi-manager-node/telemetry/api-catalog.json` 和 `api-routes.json` 输出白名单快照。安装或恢复时逐项核对固定路径、属主、权限、活动 API 槽、目录摘要及已完成五分钟窗口；首次窗口之前显示缺项。不能以路由目录存在替代逐路由请求统计。

撤销时停止并禁用 timer，移除上述三个固定安装文件和两份 Agent 白名单输出，执行 `systemctl daemon-reload`。不需要停止主 API，也不因此启用 Ops 生产写权限。细节与失效行为见[Ops API 路由快照](../ops-api-route-snapshots.md)。

## Ops 准确制品 CI

Actions artifact 上传失败时，`release-package` 的同一次打包 job 可在仓库启用 Release immutability 后，将相同清单和组件归档组成有界 ZIP，发布到绑定准确 commit/run/attempt 的 GitHub Release。发布后核对 immutable 状态、tag 指向、资产 SHA-256；接收方还须独立核对三个固定 job、Release attestation、ZIP 与 manifest/组件。Release asset ID 与 Actions artifact ID 是不同来源，不能混用。发布/回读失败时整个 job 失败，不能交付生产。该回退以实际 CI 和接收端独立验收为准。

本分支新增 `.github/workflows/ops-release.yml`、`scripts/package-ops-release.mjs`、`scripts/verify-ops-release.mjs` 和 `scripts/lib/ops-package-*.mjs`。只在 carits/oi-manager 的 main push/manual run 生产制品，三个固定 job 为 release-contracts、release-tests、release-package；前两者均成功后构建/打包/归档检查，之后才上传。Node 固定24.21.0、pnpm10.33.0、Ubuntu24.04、Linux x64/glibc，Actions 使用完整提交 SHA。工作流只声明权限和执行路径，本地源码存在不等于 GitHub CI 已运行成功。

主包只有 api、web、scheduler、executor，分别为 components/<组件>.tar.gz 与自己的启动身份。两个 API 槽仍须使用独立不可变目录；此流水线不调用旧 promote-api，不重启后台或生产服务。Judge 从独立仓库构建，不放回本树。冻结锁生成 hoisted 生产部署目录，不能丢掉 .pnpm 后假称依赖完整；Prisma 生成客户端单独保留，迁移 CLI 只复制按 Node 解析得到的真实依赖闭包（准确版本、循环可见实例、缺项/越界阻断），不复制整棵开发依赖或在生产联网安装。Web 运行包会排除 `.next/cache`、类型生成和 trace 等构建缓存，仅保留部署所需产物；目标机由 systemd 提供可写 cache 挂载点。完整交付包与回退发布统一使用 512 MiB 上限，打包器为 ZIP 元数据预留少量余量。

Web 只移除构建缓存、类型和 trace，保留运行字节与编译配置。当前 BACKEND_URL 在 build 绑定3002，生产字节在 BOE 隔离网络中复用还须解决该端口/反代关系；不能改归档后继承原摘要，也不能拿另一份 BOE build 的结果放行。上传前检查准确归档的 SHA、内容摘要、固定清单与低权限 Node 加载；Web 目前仅检查依赖与编译入口，API/后台不连接业务 DB。这些检查不代替 Next 实际进程、业务 smoke、迁移兼容、BOE 或生产验收。

manifest 绑定 repository、commit、workflowPath、runId、runAttempt、平台、构建输入、各归档/内容摘要和迁移清单。下载身份由 GitHub 不可变 artifact ID/digest 补齐，不做归档自哈希。归档/展开/条目/清单均有上限，上传仅 manifest 与组件归档，保留30天，不上传认证安装目录。旧生产库的最新成功迁移是 `20261009132500_login_log_numeric_id`，而当前 Main 已包含后续数字 ID 切换；旧包声明的 `20261009123000_judge_execution_profile` 兼容范围不能用于升级。新发行只接受独立空库通过冻结 `20261008_judge_dataset_v2` Baseline 与 16 条后续迁移后形成的 `20261011050000_numeric_resource_id_cutover`，并在 Linux CI 实际运行空库安装。冻结 Baseline 的唯一键作为索引而后续迁移按约束删除，安装脚本只在该 Epoch 的初装事务中把索引挂到同名约束，不改历史迁移文件。新空库和制品都使用仓库原始迁移字节与校验和，不再按旧配置额外转换换行；隔离库已核对 `20261009123000_judge_execution_profile` 的原始与已应用 SHA-256 同为 `d22e4966a766e65c95c9d43a2cf775db6e44bfdbfe6973a4f457791fbd6fbbc3`。`migrations=[]` 表示本包不执行存量库迁移；旧生产库必须先按已授权的无数据重建流程处理，再核对数据库身份、最新迁移和所有原始校验和。代码回退与前后端并行兼容仍为 false，切换需维护窗口。制品构建、隔离建库和生产验证分别记录，不能互相替代。

本批新增7个依赖闭包与6个归档场景源码，共13项未执行；未运行本工作树依赖、构建、CI、测试或发布。统一阶段执行这些用例及实际 frozen install/build、当前协议和原生引擎、归档解包/真实启动、docs:impact-check/docs:check/架构/语言门禁，再取得 GitHub run/attempt/artifact 的真实证据。生成库存仍待统一阶段维护，不手工改统计数字。

CI 宿主实际 ImageOS/ImageVersion、glibc runtime、Node/pnpm/协议与锁摘要进入 buildInputsDigest；宿主更新使输入许可变化，缺版本证据阻断。只取 Node 运行报告的指定 glibc 字段，不保存报告或环境；宿主标签不替代真实目标 Native 兼容验收。


## 任务准入与发布数据治理（2026-10）

生产部署把任务安全准入作为独立门禁，不与容量严格模式或数据复制模式混用：

- `JUDGE_TASK_ADMISSION_MODE=observe` 只记录并保持现有行为，适用于尚未完成节点库存登记的灰度阶段。
- `JUDGE_TASK_ADMISSION_MODE=enforce` 时，普通评测、Hack、候选评估、数据生成、程序验证和质量评估都必须先满足当前题目的 `ProblemJudgeHome`、节点连接会话、进程启动标识和源槽位写入闸门。
- `JUDGE_DATA_MODE=replicated` 时，准入还必须满足对应 `ProblemTestSetReplica` 为 READY，清单哈希、Home epoch、连接、进程和数据卷全部一致；缺少数据保持排队，不转成用户错误答案。
- `JUDGE_HOME_MODE=strict` 继续负责容量、执行画像和槽位配额，不代表任务准入已经开启。

发布验收必须同时记录 Git 提交、发布目录、systemd 进程、Judge 注册会话、Home 分配和数据清单。重复发布不得留下旧进程；节点重启或会话变化会使旧任务证明失效。

审计入口：`auditSingleHomeInventory`、`auditPhysicalDatasetSource`、`auditReleaseDataReconciliation`。这些审计只读，不会创建、补写或猜测题目数据。生产开启 enforce 前，应先完成所有运行题目的 Home 分配和节点源数据/副本就绪核验。

## 单入口自动发布（2026-10）

生产发布统一使用仓库根目录的 pnpm deploy:production。该入口以发布锁串行执行，并按“检查、备份、Prisma 迁移、客户端生成、构建、候选健康检查、API 蓝绿切换、Web 切换、服务验收、产物清理、发布记录”的顺序运行。

演练使用 pnpm deploy:production:dry-run，不会写入数据库、重启服务、切换 Router 或删除产物。通过验收后才允许使用 pnpm deploy:production --cleanup 清理旧代码和 Web 构建；数据库迁移备份不由该清理动作删除。

生产数据库只执行 prisma migrate deploy，禁止执行 prisma db push 和 prisma migrate dev。迁移前通过系统 PostgreSQL 生成 custom-format 备份，并使用 pg_restore --list 验证。备份、迁移、Prisma Client 生成或构建失败时不得切换流量；代码回滚不代表数据库回滚。

每次发布使用 /opt/oi-manager/releases/main-提交号-时间 创建独立产物。API 实际活动指针固定为 /data/oi-manager/config/api-active-upstream，Web 只读取 .next-current。发布清单和状态写入 /var/lib/oi-manager-runtime/deployments。旧发布目录仅在所有 API、Web、Scheduler 和 Executor 槽位解除引用后清理，禁止直接删除发布根目录或数据库备份目录。

## Web 启动身份接线

可信自动启动器已经验证并冻结的运行清单，可通过进程内固定 Symbol 传给 Web 的启动身份捕获；捕获必须同时匹配当前 PID、web组件及正式身份契约。可变对象、错误PID、错误组件或不受支持清单均闭合为不可用，不退回另一个来源冒充成功。没有进程桥时保留原受保护文件路径；每个进程只在启动时捕获一次，不按请求刷新或从环境变量伪造提交。

单元回归不能代替部署验收。正式发布后应同时核对 /ops-version、实际 systemd PID、发布清单提交和 BUILD_ID，缺失仍视为未接线；不得手工复制其他组件身份使接口转绿。

## 评测机身份登记

先应用 20261231120000_judge_claim_trace 增量迁移。服务端 JUDGE_NODE_TOKENS_JSON 按节点配置独立随机凭据，JUDGE_HOSTS_JSON 使用相同节点键，值包含唯一 hostId、label 和可选 publicIp、privateIp。示例仅展示登记结构：

```json
{"judge-a":{"hostId":"host-a","label":"东区","privateIp":"192.0.2.10"}}
```

每台独立机只安装它自己的凭据并发送带 judgeId 的认证和带 processBootId 的注册。切换时轮换并撤销旧节点凭据，清除非评测机上的旧配置，检查挂载和新会话核验，再开放调度。生产缺少登记、重复主机、复用节点凭据或无效地址会阻止接入。保留 JUDGE_TOKEN 供原有受控服务使用，不能用于生产 WebSocket 注册。仅本机开发兼容无登记模式。注册凭据本身不能证明机器硬件归属，凭据复制时应立即轮换。回退应用保留证据表及独立身份校验。

### 程序验证队列切换

临时止损可在确认严格归属生效后通过受控配置设置 JUDGE_PROGRAM_VERIFICATION_REQUIRES_HOME=true 并滚动重启 API。无归属任务继续等待。切换新调度前核对独立节点登记、身份和能力；严格单归属执行端须具备 program_verification_fixtures_v1。配置 false 后按节点核对领取耗时、旧队列最早时间、异常断连与最近一小时事件。对照 judge_consumer_failed 和 judge_claim_timeout 日志时间，区分连接故障、查询回滚和事务启动失败。切换前排空运行中的程序验证；回退前停止新领取并等待在途租约完成，避免旧服务误认独立会话绑定。
