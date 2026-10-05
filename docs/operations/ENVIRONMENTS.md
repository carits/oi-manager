---
status: current
audience: development, operations
last_verified: 2026-10-06
source_of_truth: deploy/systemd, runtime audit scripts, Playwright config, production host inspection
---

# 环境边界

## 环境分类

| 环境 | 进程与端口 | 数据 | 用途 |
|------|------------|------|------|
| 受控开发 | `pnpm dev`、Web HMR `3001`、tsx watch | 隔离开发 Schema 与开发存储 | 局部开发，不承载公网流量 |
| 端到端测试 | `3100/3102` 临时进程 | PostgreSQL `e2e` Schema、`test-results/storage` | 确定性写入、Judge、Hack 与浏览器测试 |
| 线上运行 | systemd Web `3000`、Router `3002`、API `3302/3303`、Worker/Executor/Judge | 正式数据与 `/data` 资产 | `https://www.carits.top` 当前正式入口 |

单元测试使用 PostgreSQL `test` schema。E2E 使用独立 schema、端口、存储和任务开关，禁止复用
生产 `public` schema。

## 当前公网运行环境

当前服务器已经启用生产式运行拓扑，不再使用 PM2、Nix、`pnpm dev` 或 watch 进程承载公网流量：

```text
Nginx :80/:443（HTTP 跳转 HTTPS）
  ├─ Web systemd :3000 (.next-current)
  └─ API Router systemd :3002
       └─ active blue/green API :3302 or :3303

PostgreSQL :5432 loopback (Docker)
go-judge :5050 loopback (Docker)
Scheduler leader / Executor / Judge (systemd)
```

Web/API/Judge 使用构建产物；Router 通过 readiness、原子上游切换和旧实例 drain 完成蓝绿发布。
数据库、go-judge、Router 和 API 均不直接暴露公网。

正式域名已启用 HTTPS、HTTP 强制跳转和证书自动续期。当前槽位、构建编号、进程健康和仍待外部资源完成的告警或异机留存事项以 [STATUS](../STATUS.md)、[运行手册](RUNBOOK.md)和实时健康检查为准，不能从历史“未完成事项”报告推断。

## 开发环境

- 只用于本地或受控开发。
- Web HMR 使用 `127.0.0.1:3001`；Server/Judge 可使用 watch。
- `JUDGE_TOKEN` 仍必须配置，维护 API 默认关闭。
- 开发服务不得占用公网稳定 Router 或活动蓝绿 slot。

## 端到端测试环境

- `NODE_ENV=test`、`E2E_BUILD=true`。
- `DATABASE_URL` 必须包含 `schema=e2e`。
- `DISABLE_BACKGROUND_JOBS=true`，外部 OJ 默认 Mock。
- `NEXT_DIST_DIR=.next-e2e`，JWT/Judge Token 动态生成。
- 写入、并发、故障注入和破坏性流程只能在该隔离层执行。

## 尚未完成的线上安全基线

当前 TLS、HTTP 强制跳转和 HSTS 已生效；以下项目仍是待完成条件，不能因为 HTTPS 可访问就视为全部完成：

- `NODE_ENV=production`、`APP_ENV=production`。
- 正式域名使用 HTTPS 同源入口，HTTP 强制跳转。
- 显式设置 `COOKIE_SECURE=true`；HSTS 已启用，仍需完成最终 CSRF 复验和严格 CSP。
- CSP 通过构建输入 `CSP_MODE=report-only|enforce` 分阶段控制；历史切换和回滚证据见[已归档的 TLS 发布记录](../archive/history/operations/TLS_ROLLOUT.md)。
- `CORS_ORIGINS`、`CSRF_TRUSTED_ORIGINS` 只包含正式域名。
- JWT、Judge Token、账号加密密钥使用独立强随机值。
- 外部告警和异机日志/备份必须有真实送达及校验和证据。

完整变量见[环境变量参考](../reference/ENVIRONMENT_VARIABLES.md)，部署操作见
[systemd 部署](SYSTEMD_DEPLOYMENT.md)和[部署说明](DEPLOYMENT.md)。
