---
status: current
audience: operations, development
last_verified: 2026-10-18
source_of_truth: scripts/ops-collect-main-service-identities.py, deploy/oi-manager-ops-service-identities.service
---

# Main 非 API 进程运行身份事实

Ops Agent 的低权限账号不能读取 Router、Scheduler、Executor 的 `/proc/<pid>/cwd`。仅凭可变槽位指针或 `installed.json`，无法证明活跃进程已经加载该版本。主机上的固定采集器 `scripts/ops-collect-main-service-identities.py` 由 root 的 systemd oneshot 调用，接受零参数，不执行远程命令或 SQL。

采集器只查询三个固定 unit：`oi-manager-api-router.service`、`oi-manager-worker.service`、`oi-manager-executor@1.service`。对每个活跃 MainPID，读取 `/proc/<pid>/cwd`、`stat` 的启动 ticks 和内核 boot ID；要求 cwd 严格位于 `/opt/oi-manager/releases/<64位摘要>/apps/server`。从这个不可变目录读取 root-owned 普通文件 `release-identity.json` 和 `installed.json`，确认组件、commit、contentDigest 与 archiveDigest 相符。采集前后再次核对 unit PID、启动 ticks、cwd 与 boot ID。任何一步失败，该服务所有版本字段均为 null、状态为 `unknown`。Router 的组件身份是承载它的 API 包，不表示 Router 拥有独立制品摘要；也不根据当前活动 API 槽推断 Router 版本。

输出固定在 `/var/lib/oi-manager-node/verified/main-service-identities.json`，由 root 原子写入，属主为 `root:oi-manager-telemetry`、权限 `0640`，最大 4 KiB。`verified` 目录为 `root:oi-manager-telemetry 0750`，上级 `/var/lib/oi-manager-node` 为 `root:root 0755`；Agent 的附加组可读，但既不能写文件，也不能替换目录项。不能把文件放进 `oi-manager-read` 拥有的现有 `telemetry` 目录，否则目录 owner 可替换 root-owned 文件。协议版本为 `schemaVersion: 1`，顶层 `generatedAt`、`quality` 和固定顺序的 `services`；每项包含固定 `service`、`unit`、`state`、`component`、`releaseId`、`commit`、`archiveDigest`、`pid`、`startTicks`、`kernelBootId`、`observedAt`。值缺失时使用 null；Agent 必须校验新鲜度、固定映射和完整 Schema 后才能上报，旧文件或解析错误不能填充版本。

安装时先建 root:oi-manager-telemetry `0750` 的固定 `verified` 目录，把脚本以 root:root `0644` 放到 `/usr/local/libexec/oi-manager/`，两个 `deploy/oi-manager-ops-service-identities.*` unit 放到 `/etc/systemd/system/`，`daemon-reload` 后启用 timer。oneshot 有固定执行入口、只允许写入白名单事实目录，`CAP_SYS_PTRACE` 仅留给这个 root-owned 固定进程以读取三项跨用户 cwd，不赋予 Agent。撤销时禁用 timer、移除固定文件和白名单输出，执行 `daemon-reload`；Agent 在缺项后应显示未知。
