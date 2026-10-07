# Judge 协议包

源码唯一归属：`carits/oi-manager/packages/judge-protocol`。

`@carits/oi-manager-judge-protocol@1.0.0` 定义任务、结果、注册和程序协议。独立 Judge 不依赖业务 Shared、Contracts、Prisma 或组织数据。

当前 WebSocket 协议版本为 1，服务端接受范围为 1–1；注册必须携带 judgeVersion、protocolVersion、capabilities 和 languages。不兼容节点不得启动任务消费。

协议更新必须先验证服务端和 Judge，再发布新的不可变包版本；Judge 固定使用精确包版本。仅新增可选字段可在同一协议版本迭代，删除字段或改变语义必须升级协议版本与接受范围。

发布：在主仓库手动运行专用协议发布 workflow，或推送与包版本一致的 `judge-protocol-v<版本>` 标签。普通业务提交不触发发布；已发布版本不能覆盖。私有 GitHub Packages 安装需要具有 read:packages 的凭据；凭据仅由环境传入，不提交 npm token。
