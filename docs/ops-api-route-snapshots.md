---
status: current
audience: operations, development
last_verified: 2026-10-18
source_of_truth: apps/server/src/modules/telemetry/ops-api-routes.ts, scripts/ops-merge-api-route-snapshots.py, deploy/oi-manager-ops-api-routes.service
---

# Ops API 路由只读快照

主 API 在进程启动时遍历实际注册的 Express Router，生成方法与模板目录。请求结束时仅通过 Express 选中的 `req.route` 对象查目录，按状态码和固定延迟桶计数；请求 URL、参数、查询串、用户和正文都不进入 Ops 路由快照。现有通用指标和访问日志仍按原用途运行，不作为此接口的数据源。

每个 API 槽只写本机私有目录中的 `api-3302|3303-route-catalog.json` 和 `api-3302|3303-route-window.json`，使用 `METRICS_SNAPSHOT_PATH` 的父目录。文件上限 96 KiB，写失败不会阻断 API。进程刚启动时跳过不完整的首个五分钟窗口；重启或时间跳跃造成的缺口保持缺项。每个窗口至多记录 256 个不同路由，有截断时给出真实 `totalSeries`。目录超过 1024 条时停止上报，不截断后声称完整。

主机定时器运行 `scripts/ops-merge-api-route-snapshots.py`，只读取活动 API 槽的私有文件，核对目录摘要、窗口身份、新鲜度和当前 `/api/readiness` 的 PID/进程启动 ID/releaseId，再原子写入 `/var/lib/oi-manager-node/telemetry/api-catalog.json` 与 `api-routes.json`。两槽同时活动时需窗口和目录一致；缺项写为 `quality=missing`。Agent 只读这两个白名单文件并上报 Ops。主机脚本不接受远程路径、命令或 SQL。

安装时从已核验的 Main 提交复制脚本和 `deploy/oi-manager-ops-api-routes.service`、`.timer`，分别安装到 `/usr/local/libexec/oi-manager/` 和 `/etc/systemd/system/`，均为 `root:root 0644`；执行 `systemctl daemon-reload` 后启用 timer。oneshot 仅能写 Agent 白名单目录，保留 `CAP_DAC_OVERRIDE` 以在 root 运行但白名单目录由 `oi-manager-read` 拥有时创建临时文件；缺少这项权限时首个完整窗口前的 missing 快照也会写入失败。检查 `systemctl status oi-manager-ops-api-routes.timer`、两份输出的权限及目录摘要；等待一个完整五分钟窗口，再从 Ops 中心确认来源质量和实例 `bootId/releaseId`。初始缺项属于预期，不能显示为零流量。

撤销时停止并禁用 timer，移除这三个固定安装文件与两份 Ops 白名单输出，执行 `systemctl daemon-reload`。API 私有原始快照可留作排查；业务服务无需重启。Ops 将来源显示为缺失。
