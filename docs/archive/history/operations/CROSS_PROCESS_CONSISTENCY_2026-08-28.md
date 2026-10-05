---
status: archived
audience: historical
last_verified: 2026-08-28
source_of_truth: e2e/stress/blue-green-finalization.spec.ts, e2e/stress/infrastructure-faults.spec.ts
replacement: docs/architecture/JUDGE_AND_SUBMISSIONS.md
---

# 跨进程评测、Hack 与旧版本机制验证

> 本文是历史验证快照。旧 Revision 晋升和 `latestTestSetRevisionId` 断言已在 2026-09-28 被 Stable/Evolving 双槽迁移取代；当前跨进程测试必须验证数据槽 fencing 和读写屏障。

本次验证关闭了当时剩余的跨进程写一致性事项。所有破坏性写入都在独立 `e2e` Schema、隔离端口、隔离测试数据目录，以及测试自有的 go-judge/PostgreSQL 容器中执行，没有修改生产记录或公共 Schema。

## 蓝绿实例重复终结

执行命令：

```bash
pnpm test:stress:blue-green
```

隔离环境在稳定 Router 后启动两个 API 进程、一个受 PostgreSQL 单例锁保护的 Worker 和一个真实 go-judge，并把同一份已完成提交结果与同一份 Hack 接受结果同时发送给两个 API 进程。

当时验证了以下不变量：

- 100 对重复提交结果只产生 100 条终态提交。
- 陈旧结果不能覆盖终态 Accepted。
- 同一 Hack 结果并发到达蓝绿实例时只产生一个 Hack 测试点和一个下一版本。
- 重放 Hack 结果不会再生成版本，晋升版本成为当时题目的 latest 指针。
- Router 切换、回滚、WebSocket 以 1012 排空、Judge 重连和 Worker 单例替换保持健康。

2026-08-28 结果：`1 passed (34.0s)`。

## PostgreSQL 与沙箱中断

执行命令：

```bash
pnpm test:stress:faults
```

故障代理重置一次沙箱请求，并在结果持久化期间中断专用 PostgreSQL 连接。

当时验证了以下不变量：

- 沙箱传输中断重试后不会丢失提交或产生错误计分。
- 提交持久化期间 PostgreSQL 中断，重试后仍只产生一个 Accepted 终态。
- Hack 终结期间 PostgreSQL 中断会产生预期的持久化重试事件，恢复后只晋升一个测试点和一个版本。
- 晋升后不残留 `.pending` Hack 文件。
- 两次故障注入后 API readiness 均返回 200。

修正隔离 Judge token 后，2026-08-28 结果为 `1 passed (22.4s)`。

## 范围边界

这些测试只证明真实独立进程和传输故障下的应用行为，不能替代生产数据库覆盖演练、云控制台审计、外部告警送达、异机日志保留或 TLS 验收；这些事项仍需各自的外部授权和配置。
