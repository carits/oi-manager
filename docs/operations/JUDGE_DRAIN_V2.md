---
status: current
audience: operations
last_verified: 2026-10-18
source_of_truth: packages/contracts/src/ops-maintenance.ts, apps/server/src/ws/judge.ts, apps/server/src/modules/judge/application/judge-ops-nonterminal.service.ts
---

# Judge 排空事实 v2（分阶段接入）

本契约定义主服务器本机 Ops socket 的 `judge.status`、`judge.drain` 与 `judge.resume`。仅当前认证连接协商 `ops_probe_v1` 与 `result_persisted_ack_v1`、主服务器运行严格单归属模式且 Judge 上报可信运行版本时，状态才声明 `supported: true`；其他情况拒绝写动作。Ops 中心的生产写入开关仍默认关闭。调用方只能将 `drained: true` 作为升级放行依据，不能由 `draining`、本地 `processing: 0` 或本机结果发送成功推断。

`JudgeNode.drainGeneration` 和 `drainRequestedAt` 与 `draining` 在同一数据库事务更新。人工 DRAIN 产生 UUID，重复 DRAIN 保留原代次；人工 RESUME 清除两字段。迁移会为已有 `draining=true` 的行补上代次，不会恢复接单。注册、断线和 API 槽切换不会清除排空标志。

v2 响应在原字段之外增加 `schemaVersion: 2`、`connectionId`、`processBootId`、`serverNonterminal`、`serverNonterminalByType` 与 `localProbe`。六类未终态数量直接查询业务数据库，分类依次为 `submission`、`hack`、`data_generation`、`candidate_evaluation`、`judge_program_verification` 和 `quality_evaluation_verification`；总数必须等于分类之和。未知 Judge 本机事实用 `localProbe: null`，不能填零冒充已确认。

以下为当前可返回的未知状态示例，所有计数为零仍不表示排空：

```json
{"schemaVersion":2,"judgeId":"aliyun-judge-1","generation":null,"supported":false,"accepting":false,"claiming":0,"pendingWrites":0,"processing":0,"connected":false,"connectionId":null,"processBootId":null,"serverNonterminal":0,"serverNonterminalByType":{"submission":0,"hack":0,"data_generation":0,"candidate_evaluation":0,"judge_program_verification":0,"quality_evaluation_verification":0},"localProbe":null,"stoppedReceivingConfirmed":false,"drained":false,"releaseId":null,"remainingSlots":0,"observedAt":"2026-10-18T05:00:00.000Z"}
```

完全排空的契约样例只用于验证解析器；只有主服务器与独立 Judge 的新代码同时部署并完成联调后，生产者才可能发出该状态：

```json
{"schemaVersion":2,"judgeId":"aliyun-judge-1","generation":"8ef9e2f0-e42a-4d09-bd68-af4c6354ffbd","supported":true,"accepting":false,"claiming":0,"pendingWrites":0,"processing":0,"connected":true,"connectionId":"session-1","processBootId":"ae4b7492-1258-4816-b476-fcf90a87ce78","serverNonterminal":0,"serverNonterminalByType":{"submission":0,"hack":0,"data_generation":0,"candidate_evaluation":0,"judge_program_verification":0,"quality_evaluation_verification":0},"localProbe":{"connectionId":"session-1","processBootId":"ae4b7492-1258-4816-b476-fcf90a87ce78","observedAt":"2026-10-18T05:00:00.000Z","executing":0,"awaitingAck":0,"unknownSinceBoot":false,"serverAckSupported":true},"stoppedReceivingConfirmed":true,"drained":true,"releaseId":"ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff","remainingSlots":1,"observedAt":"2026-10-18T05:00:00.000Z"}
```

`judge.drain` 在全局容量事务中核对至少一个健康且有剩余槽的指定 peer，并与六类任务领取共用节点行锁。成功后持久阻止新领取；重试保留同一代次。主服务器只对当前认证连接发送带随机 nonce、代次、连接 ID、进程启动 ID 的 probe，重读节点门禁与六类数据库未终态后才可能回报 `drained: true`。历史未知结果只有在数据库已为零、本地无执行和待 ACK 时才由当前会话对账清除。`judge.resume` 必须提供同一代次和实际加载的 `expectedReleaseId`，并在事务里复核当前会话与零未终态；恢复执行不自动重新开放新题归属。

服务端契约拒绝六项和不符、probe 身份不匹配或超过五秒、待确认写回非零，以及任何未知事实上的 `drained: true`。Ops 中心部署新契约、六类竞争与重连隔离测试通过之前，生产写开关保持关闭。

## 发布迁移基线

发布清单将最低数据库版本固定为 `20261018060000_judge_drain_generation`。新增的
`deploy/ops-migration-baselines/20261018060000_judge_drain_generation.sql` 是主服务器
在迁移前、已有 112 条迁移的纯结构快照，不含业务行、所有者或权限命令；已去除
`pg_dump` 的 `\restrict` 和 `\unrestrict` 客户端指令。它供 Ops 在私有隔离库
建立旧结构并测试迁移。生产迁移不会执行这份快照，代码回退也不会用它回退数据库。
在全新、低权限 PostgreSQL 14 隔离库中，快照可由 `pg` 客户端整段执行；写入
112 条已完成迁移记录后，Prisma `migrate deploy` 只执行新增的第 113 条迁移。
既有排空行的代次回填、一致性约束及迁移记录均已通过实际数据库验证。
