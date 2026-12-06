# Judge 协议包

源码唯一归属：`carits/oi-manager/packages/judge-protocol`。

`@carits/oi-manager-judge-protocol@3.0.9`（当前开发版本，发布以 registry 核验为准）定义任务、结果、注册、程序协议及 Dataset Manifest。独立 Judge 不依赖业务 Shared、Contracts、Prisma 或组织数据。协议发布状态以 registry 的不可变版本和锁文件为准；版本升级不等于启用 strict 或迁移题目。

`interactive_std_preflight_v1` 是可选注册能力。具备该能力的节点可以通过 go-judge 双向管道执行交互 STD 预检。主服务把评测配置中的行内交互器或物化槽文件转为任务中的源码。任务仍使用 `judge_program_verification`。

`std_fixture_checker_v1` 是自定义 Checker 的可选预检能力。主服务按该能力路由带 Checker 快照的 STD 预检任务。评测节点把 Fixture 保存的预期输出交给 Checker。

当前 WebSocket 协议版本为 3，服务端接受范围为 1–3；注册必须携带 judgeVersion、protocolVersion、capabilities 和 languages。不兼容节点不得启动任务消费。JUDGE_CAPABILITIES 仍是 v1 的六项基础必需能力；dataset_replication_v1 属于 JUDGE_OPTIONAL_CAPABILITIES。supportsDatasetReplication 同时检查兼容注册、v2 和复制能力；兼容注册本身不表示副本 READY。

## 执行能力测量

3.0.4 增加独立可选 execution_profile_v1。capacity_report.execution 为当前可信沙箱能力白名单，
包含有限 cgroup 内存预算、实际可用内存、临时盘空间、CPU/墙钟、单命令与任务聚合上限、
执行并发、语言和题型。缺少测量时为 null；旧报告未提供字段也会撤销服务端执行证据。
数据容量健康与执行能力健康分别判断，不以宿主机总内存或管理预算推定可执行。
parseJudgeExecutionProfile、judgeExecutionRequirements 和 executionProfileBlocker 提供两端一致的
结构、资源需求及准入判断；编译、测试点覆盖值和交互/通信聚合预算均计入，不改选手题目限制。

## 单题归属与容量契约

single_home_capacity_v1 同时要求协议 3、dataset_replication_v1 和 processBootId。register 成功返回服务端 connectionId；严格模式使用节点独立凭据，不接受共享密钥任意声明 judgeId。基础六项能力及 legacy_local 过渡不因此删除。

capacity_report 使用十进制字符串表达 totalBytes、availableBytes（bavail）、datasetUsedBytes、availableInodes 和 reportSeq。服务端使用接收时间判断新鲜度，报告只能更新当前 connectionId/processBootId/dataVolumeId 的观测，不能改管理员预算。capacity_quote 描述缺失对象、最大临时对象和元数据峰值；capacity_receipt 必须确认写入已停止和临时文件已计入，再原子结算预留。相同 operationId 不允许改变 disposition。

所有题目关联 lane 的任务和结果预留 home 身份（homeJudgeId、homeEpoch、connectionId、processBootId、dataVolumeId）。严格模式的 sync plan 还必须携带 reservationToken、reservedPeakBytes 和 operationId；未完成相应两端运行时验收不得启用。协议类型存在不代表调度、结果 fence 或持久回执已经接入。

## 执行尝试租约

3.0.1 新增 task_progress_v1 能力。每个 Hack 领取也有独立 fencingToken，不能用数据槽 fence 替代；正常、失败结果均回显原请求令牌。六类任务使用服务器持久化 executionDeadlineAt，本次尝试墙钟从领取后开始，编译、测试点执行上限及平台开销计入预算，最长 24 小时；同步排队不占执行预算。

Judge 对真实 active 执行每 20 秒发送 task_progress，携带 taskType/taskId、可选 judgeAttemptId、fencingToken、递增 sequence 和原 Home。主服务仅为当前会话、当前令牌、尚未失效且未超过墙钟的运行尝试续租 120 秒，节点 ping 不续任务租约；重复序号或过期租约不能复活。task_progress_ack 回显身份、序号和 accepted。拒绝或墙钟结束后，Judge 禁止提交该尝试结果；断线任务不能借重连套用新会话，执行器真实结束前仍保留 Reader/数据 pin。

## Canonical Manifest

JudgeDatasetManifest 包含 schemaVersion:1、problemId、slot、graphHash、judgeConfigHash、manifestHash、objectCount、totalBytes 和 files。每个文件只包含 logicalName、objectSha256、size、role。slot 为 STABLE 或 EVOLVING，role 为 input 或 output。

- canonicalizeJudgeDatasetManifest(value) 校验不可信输入、重建白名单载荷并计算统计；serializeJudgeDatasetManifest(value) 返回该载荷的规范 JSON，不含 manifestHash。
- createJudgeDatasetManifest(value)、computeJudgeDatasetManifestHash(value)、verifyJudgeDatasetManifest(value) 为异步 Web Crypto SHA-256 API；不导入 Node 内置模块，不新增运行依赖。环境需提供 globalThis.crypto.subtle 和 TextEncoder（现代浏览器安全上下文或 Node 20+）。verify 对无效结构、统计或 hash 返回 false。
- 固定顶层键顺序为 schemaVersion/problemId/slot/graphHash/judgeConfigHash/objectCount/totalBytes/files；文件键顺序为 logicalName/objectSha256/size/role。逻辑名按 ASCII 比较排序，不使用 localeCompare。64 位十六进制摘要统一为小写。
- objectCount 与 totalBytes 按唯一 objectSha256 去重；同摘要不同 size 拒绝，size 与总字节数必须是非负安全整数。输入携带统计时必须与重算一致。
- 文件名为相对 POSIX 路径，每段使用 ASCII 字母、数字、点、下划线或连字符；拒绝绝对路径、反斜杠、空段、`.`/`..`、Windows 保留名、尾点、同名重复以及文件/目录覆盖。problemId 必须为单个安全段。未知字段（含源码路径、Token）不会进入 canonical payload；物化必须使用重建后的载荷，不应再使用原始清单。

## 副本控制消息

仅在认证、注册为 v2 且具有复制能力的会话启用；不在 WS 传对象内容、SSH 私钥或数据源凭据。库存和状态的 judgeId 由服务端会话绑定。

| 方向 | type | payload |
| --- | --- | --- |
| Server → Judge | dataset_sync_plan | replicaId, problemId, slot, manifest |
| Judge → Server | dataset_sync_status | replicaId, problemId, slot, manifestHash, status, transferredBytes, verifiedObjectCount, errorCode?, safeMessage? |
| Server → Judge | dataset_inventory_request | {} |
| Judge → Server | dataset_inventory | replicas:[{replicaId, problemId, slot, manifestHash, status, transferredBytes?, verifiedObjectCount?}], complete:true |
| Judge → Server | dataset_replica_report | problemId, slot, manifestHash, replicaId?, status:missing/corrupted, errorCode?, safeMessage? |
| Server → Judge | dataset_replica_control | problemId, slot, manifestHash, action:activate/stale |

sync_status 的 status 为 syncing/verifying/ready/failed/corrupted；inventory 另允许 missing/stale。plan 的外层 problemId/slot 必须与 manifest 一致；READY 身份为 problemId+slot+manifestHash，不能只按 hash 判断。库存为完整快照，仅能更新当前认证节点，重连前的 READY 不可直接视为本会话可信状态。progress 数值必须为非负安全整数且不超清单统计；safeMessage 只允许脱敏固定文案。控制 activate/stale 只保护或释放本地缓存，不更新业务槽、fence 或租约。

固定 Home 的非完整 `home_inventory` 消息必须带 `chunk`。`chunk.sha256` 覆盖该消息中全部 `files` 的规范串（按 `filename` 排序，逐行编码 `filename:sha256:size:role\\n`），与完整清单使用同一组文件身份字段；分片序号和数量是传输元数据，不进入摘要。服务端在持久化前重新计算并拒绝摘要不匹配、重复占用或跨会话的分片；合并后仍须重新校验完整清单摘要、文件/对象数量、总字节数和当前连接、进程启动及数据卷身份。

JudgeRequest、HackJudgeRequest、CandidateEvaluationRequest、QualityEvaluationVerificationRequest 共享 JudgeDatasetTaskReference，增加可选 datasetManifestHash 和 datasetSlot。v1 legacy_local 保留 testdataPath；v2 远程数据模式必须同时给出 problemId/slot/hash，仅从已校验 READY 本地副本解析路径，忽略 Server 的 testdataPath，执行阶段禁止同步/下载。缺失或损坏时返回 retryable 基础设施错误并发送 replica_report。Data Generation 和 Program Verification 无数据依赖时不要求 Manifest。此包提供契约，认证、READY 调度、输入映射和禁止 inline sync 由两端实现。

## 配置程序资产

Manifest 的 role 只允许 input/output，READY 只证明测例清单完成，并不自动证明程序资产或题型执行能力已满足。Checker、Interactor、Manager 沿用现有 CompilableSource.code/language 源码快照，由主服务在任务派发前从已捕获的配置事实提供，不在 Judge 执行阶段下载。快照必须删除 file（及历史字符串文件引用），因为现有执行器优先读取 file；旧 lang 必须规范为 language，不能只保留 lang 或保留冲突值。isPortableReplicatedProblemConfig(value) 检查配置程序为非空 code 快照、没有 file，并检查额外文件名/内容；该函数不代替完整 ProblemConfig 验证、来源鉴权或执行能力判断。

user_extra_files/judge_extra_files 是安全逻辑名到内容的快照，不是磁盘引用。内置 testlib.h 由 Judge 安装资源提供；任意外部 include 或尚未被执行器消费的额外程序资产不能被假定支持。主服务必须将源码快照绑定到捕获的配置/任务身份，不能在派发时静默读取已变化文件并沿用旧 judgeConfigHash。无法形成便携配置的任务应被拒绝或显示基础设施阻塞，不以测例 READY 冒充整题可执行。本次不引入模板拆分 P2，也不新增 Manifest role。

协议更新必须先验证服务端和 Judge，再发布新的不可变包版本；Judge 固定使用精确包版本。仅新增可选字段可在同一协议版本迭代，删除字段或改变语义必须升级协议版本与接受范围。

发布：在主仓库手动运行专用协议发布 workflow，或推送与包版本一致的 `judge-protocol-v<版本>` 标签。普通业务提交不触发发布；已发布版本不能覆盖。私有 GitHub Packages 安装需要具有 read:packages 的凭据；凭据仅由环境传入，不提交 npm token。

## 3.0.6 Ops 启动身份与结果回执

注册消息可携带 `releaseId`（64 位小写 SHA-256），由 Judge 启动时冻结的制品身份提供。
缺失或不合法的身份不能被 Main 或 Ops 猜测为当前版本。该字段不构成排空确认；
协商 `result_persisted_ack_v1` 后，Main 可以对六类结果返回 `result_persisted_ack`，
回执绑定原任务、attempt、fence、Home、连接与进程启动身份，且仅在业务数据库写入完成后发送。
停止领取和服务端未终态任务对账仍须单独实现和验证。

## 3.0.5 原任务占用精确恢复


库存 pin 可携带原 taskType/taskId/attempt/fence/Home、sandboxGenerationId 和 pinDigest，三份证据必须同时存在。
快照 releasedTaskPins 绑定该 pin、原领取事实和当前 Home 会话；解析器裁剪路径、PID 及额外字段，
拒绝半份证据、重复授权或跨当前连接/启动/卷授权。旧裸 releasedTaskLeaseIds 不能解除带新证据的 pin。

精确授权只解除已停止原任务的数据占用，不授予清单删除资格；当前两槽等仍引用清单时继续保护。
控制面核对派发前持久原领取与任务终态，执行端另核对原进程与原沙箱 generation，并在恢复锁内重新检查。
缺失历史证据不猜补。协议字段和开发测试通过不表示正式库、Judge 或 strict 已部署。

## 3.0.2 数据引用授权

新增可选能力 `dataset_references_v1`，不改变基础协议版本或旧节点注册能力。
完整库存可携带当前连接、进程启动和数据卷身份及本地任务 pin；主服务基于一致性数据库快照返回
`dataset_reference_snapshot`。授权包含递增序号、最多 60 秒有效期、保护清单、保护对象和明确允许清理的旧清单。
未协商能力、未知库存、引用缺失、断连、过期或完整性为 false 均不能执行破坏性 GC。
本地 pin 仍需执行端独立核实原进程及沙箱退出；控制面授权不能取代本地证明。

## 3.0.7 固定 Home 库存与交叉验证

包含固定 Home 库存消息、规范摘要和分块导出。新增独立可选能力 `cross_standard_v1`，不改变六项注册基础能力；配置交叉 STD 或平台真实语义验证的任务必须调度到声明该能力的执行器。

生成和质量验证请求可固定最多两个交叉 Standard 的版本 ID、源码 SHA-256、语言、输入规模上限及执行时限。结果按用例和版本分别记录通过、冲突或超出适用域，使用题目 Checker 语义判断；冲突和缺失证据都不能按通过采用。

质量验证可携带独立 Hack 探针，真实检查正确程序不误杀、错误程序被反例识别、非法输入被 Validator 拒绝。样例仍参与输入和答案校验，但以 `source: sample` 明确排除评分子任务分类。协议字段并不代替 Main 的资产身份复核、任务租约和 Judge 的真实执行。
