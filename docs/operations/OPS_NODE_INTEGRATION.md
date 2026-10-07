---
status: current
audience: development, operations
last_verified: 2026-10-07
source_of_truth: packages/shared runtime identity and telemetry, modules/system Ops adapters, deploy/ops and delivery workflow
---

# Ops 节点适配安装与接口

2026-10-07 已在前三节点安装默认关闭写入的只读工具；业务运行时尚未发布。代码、隔离、生产和未接入状态分别记录在 [验收报告](OPS_ACCEPTANCE_20261007.md)，不能将草稿 PR 或旧 v2 镜像视为新协议已上线。

## 边界与放行

本仓库交付业务摘要、Judge 协议、组件制品与待放行 unit。Agent/readctl/opsctl 位于独立的 `oi-manager-ops-preparation` 工具包，后续导入 Ops 仓库；管理台、BOE 调度器和中心接收端不安装在生产节点。首次安装必须 `writeEnabled=false`、`queryEnabled=false`、`endpoint=null`。生产运行时代码、迁移、工具链升级与只读监控安装分开。

接口 Schema 为 1。未知动作/协议返回 `unsupported` 或 `unsupported_version`；数据状态为 available/missing/stale/unsupported/error，不把未知填零。Agent Token 按节点/环境单独绑定；只读 SSH、部署 SSH、数据库查询身份另行配置，禁止使用业务 Token、admin 和既有 Judge 隧道密钥。

## 业务适配配置

| 变量 | 用途 | 未配置时 |
|---|---|---|
| RELEASE_MANIFEST_PATH | 只在进程启动读取的制品 manifest | 版本未知 |
| RUNTIME_IDENTITY_DIR | 每 15 秒输出各组件启动身份 | 不输出 |
| OPS_TELEMETRY_DIR | 白名单 JSON 副本，不替代原始 0600 指标 | 不输出 |
| OPS_READ_SOCKET | 本机固定 GET 接口 | 不监听 |
| OPS_CONTROL_SOCKET | 本机固定节点控制 POST 接口，0600 | 不监听 |
| JUDGE_CONTROL_STATE_DIR | 节点暂停记录，0700 目录/0600 文件 | 不支持节点控制 |

API 原 health/readiness 的公网路径和响应不变。私有 socket 只允许 GET `/v1/status`、GET `/v1/judges/:judgeId/status` 和控制 socket 的 POST `/v1/judges/:judgeId/drain|resume`，body 仅 `operationId`，最多 4 KiB；不接收命令、文件路径、SQL 或服务名。建议采用每个 API 独立 RuntimeDirectory；不能把只读 socket 当作允许写入的入口。

## 遥测与固定查询

遥测源为 `api-3302/3303`、`judge`、`business`、`node`，均携带真实 generatedAt。Agent 读取注册源，并按源的 maxAgeSeconds 标记过期；业务建议 900 秒，主机/进程建议 60 秒。完成窗口与未完成窗口分开，只有完成窗口可进入聚合；Agent 重启不能再次累计同一业务窗口 UUID。

业务摘要分别输出 Stable/Evolving、Reader/Writer、生成、推广、贡献认定和奖励结算。比赛长 Reader 和正常写等待保持业务原因，不能把所有等待都算基础设施失败。原始详细错误、SQL、密码、测试输入、答案、源码、授权与 fencing token 不进入遥测。

固定模板为 submission.lifecycle、infrastructure.failures、data.waits、contribution.states、database.health、database.migrations。目标身份是 `oi_ops_readonly`，本机查询系统身份是 `oi-ops-query`。安装 `readonly.sql` 前审核视图、权限与模板；服务文件由查询身份读取，密码不传入命令行或仓库。权限不足显示未接入；不回退业务超级用户。查询只读事务、statement timeout 三秒、lock timeout 250 毫秒、最多 200 行与 1 MiB；模板参数有固定类型范围。

## 分批安装

1. A：先安装独立工具包的只读 exporter/Agent 与独立账号。旧 v2 指标可桥接成脱敏副本，保留原时间，明确窗口完成身份未知。新协议未发布时，版本、业务摘要、精确任务阶段都标记缺项。
2. A：在隔离环境验证业务采集与查询授权；生产授权独立执行。完整业务汇总需 `build:ops` 与专用 timer，新运行时代码尚未放行时不启用它。
3. B：可信 CI 构建不可变包；人工核验来源、哈希、完整迁移 inventory 与隔离验收，生成 root 所有、不可由 Ops 账号修改的批准记录。BOE 未确认不得置 true。
4. B：为两个 API、Web、Router、Worker、Executor/Judge 建立独立槽；先复制旧 unit 和指针作为撤销记录。只读安装不得覆盖当前 unit。没有 manifest 的旧发布不能被自动“认领”为可信制品。
5. C：主服务器/Judge 新协议共同上线后逐台排空。检查备用节点容量、心跳与接单状态；有结果待确认或六类任务未终态就不升级。主机签名的排空证明只有 60 秒有效，Judge 校验签名、环境、节点、当前版本和本地空闲状态。恢复接单要等待代次回读确认。
6. D：隔离完成断线、重启、重复 ID、领取竞争、写回延迟、两槽不同版本与回退验证后，生产只做已批准的非破坏性检查。记录代码、隔离、生产和中心接入四种状态。

## 撤销与恢复

只读组件可停止并禁用 `oi-manager-ops-agent.service` 与 `oi-manager-ops-export.timer`，删除独立 SSH 公钥授权和固定 sudoers，再保留节点状态/任务证据。不要递归删除 `/data/oi-manager` 或 `/data/oi-judge`；正式存储、秘密配置、数据库和业务 unit 不属于只读组件撤销范围。撤销业务新 unit 时回装事先保存的 unit/独立指针；暂停记录保留，恢复接单须显式动作。

operation.status 先回读远端持久任务，再观察固定 unit 和实际版本。任务处于 running/reconciling/manual_intervention 时不可盲目重发新 ID。代码回退仅切换组件；不执行反向迁移，不恢复题目或奖励数据。

新备份脚本依赖 root 安装的固定 `verify-backup-proof.py`，需先安装并在隔离归档验证再替换生产脚本。旧备份缺 proof 明确为未验证；不能因为 COMPLETE 文件存在就推断完整恢复通过。异机副本和完整应用灾备另行验收，证书恢复步骤见主部署文档。

制品保留 Web standalone 的相对依赖链接，并将 pnpm 的工作区自身别名改为组件目录；打包和准备阶段均拒绝外部或缺失链接。运行依赖必须在移出的制品内重新加载验证，不能以构建目录能启动作为依据。
打包在制品依赖目录重新生成 Prisma Client，并验证全部后端/Judge 生产依赖、Prisma 实例化、Judge 模块和 standalone Next 依赖；这些步骤不连接生产数据库。
