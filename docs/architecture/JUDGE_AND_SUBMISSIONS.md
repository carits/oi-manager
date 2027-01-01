---
status: current
audience: development, operations
last_verified: 2026-12-30
source_of_truth: apps/server/src/modules/judge, apps/server/src/modules/submission, apps/server/src/modules/testdata, apps/server/prisma/schema.prisma, packages/judge-protocol, carits/oi-manager-judge/src
---


评测协议的 Server 单元测试使用统一的无数据库配置，通过模拟仓储验证注册和心跳。测试进程不接收数据库凭据。

源码编辑器同时用于代码提交和评测程序。代码提交沿用本机草稿，评测程序使用其独立的服务端草稿。

标准答案程序与本地提交共用 C、C++ 和 Python 3 运行时。标程的选定语言随任务派发，生成、预检、Checker 自检和质量验证沿用该语言。发布顺序为先更新 Judge，再更新主站。

数据生成模板提供 C++17 和 Python 3 的通用上传文件和分类示例，保持现有生成器协议及编译环境。通用上传文件只依赖系统提供的随机种子和测试点编号，参数规则为空。下载包的「上传用」目录只上传 generator.cpp 或 generator.py，Context 文件用于说明与本地运行。协议头、参数、可复现性和造数结构见[评测程序协议](JUDGE_PROGRAM_PROTOCOLS.md#生成器上下文)。

## 题库普通提交与私人试评

## 教学活动评测版本

活动快照在槽位事务锁内创建。legacy_local 校验物化清单及用例后，将文件、检查程序和附加依赖按目录内容摘要保存在题目目录 .activity-snapshots 下。同题同摘要复用。首次提交和重测均读取该活动快照，派发前复算目录摘要，发现不符拒绝执行。replicated 和 single_home_local 保留节点分发机制，仅允许匹配固定版本的槽位。旧活动无快照时保留原就绪与读锁机制，已有绑定摘要不匹配则阻断。


普通提交要求传入十进制字符串 `problemInternalId`。服务端先按当前工作区授权目标，再从同一条记录读取来源与题号。私人试评在本人启用题目的正式槽可用后开放。每个评测运行在创建提交和获取 Reader 的同一事务中预占免费额度，终态回执用于结算。样例与正式点都占用评测资源。私人试评仅在本人的个人评测记录中展示。公开排行、其他人的资料页与全局批量重评均过滤此类提交。

## 题目级双赛制评测

协议包 3.0.7 发布库存消息/摘要规则和可选 `cross_standard_v1` 能力。只有声明该能力的 Judge 可以领取包含交叉 STD 的生成、质量验证及平台语义任务。平台任务使用 `platform-data:<uuid>` 任务身份，沿用 quality verification lane，但持久化在独立语义任务表，并参加租约续期、Home/会话结果栅栏和断连 Reader 恢复。交叉 STD 运行固定源码并按原 Checker 比较，超过适用域显式报告 out_of_domain，基础设施失败保持重试，不制造通过证据。真实 Hack 资格分别调用正确程序、错误程序和非法输入三次判题；样例校验与正式计分保持分离。

交互 STD 预检沿用程序验证队列。评测配置支持行内交互器源码和物化数据槽中的交互器文件。文件转为源码快照后，服务端记录评测配置摘要和测试数据快照。交互器源码或配置变化后须重新提交预检。任务由当前连接声明 `interactive_std_preflight_v1` 的节点领取，在 go-judge 内由交互器和 STD 双向通信完成。Fixture 的输入采用交互器的数据格式，题面展示的问答记录供阅读。

数据生成任务的 Judge 断连恢复按原连接和 fencing token 精确重排队，并释放本次执行 Reader。生成器返回可重试的基础设施错误时不写入部分结果；正常回执必须覆盖全部生成 case 且每个 ID 唯一，服务端才会进入终态。

普通 STD 预检的输出按题目配置交给默认、严格或自定义 Checker。默认和严格比较需要保存预期输出。自定义 Checker 接收原来的参考答案、测例输入及程序输出。Checker 源码从物化数据槽或题目已上传文件生成快照，配置与源码摘要随预检证据校验。任务派发到声明 `std_fixture_checker_v1` 的节点。题目配置的文件输入输出从实际文件读取，缺失输出文件单独报告。
## 资料文件边界

比赛资料和训练资料是独立私有业务文件，由所属领域授权；单题配套文件仍走比赛题目或训练快照下载。专属资料上传沿用文件服务的内容校验与 50 MB 限制，不执行或自动解压文件，不进入 Judge 测试数据、提交、重评或计分流程。文件通用入口同样遵循资料开放时机和撤下状态，详见[文件存储](FILE_STORAGE.md#活动资料文件)。

## 题库资产协作的执行权限

草稿贡献者可以准备本人标准程序和校验程序，无需先创建正式数据；程序审核不自动激活，数据贡献仍受当前配置与数据屏障约束。后台领取重新核对账号、授权版本及组织成员关系，撤权后取消未执行贡献任务并按现有额度规则释放。此变更不改变 Judge 协议、沙箱职责、评分或历史数据，权限细则见[题库协作](modules/PROBLEMS_AND_OJ.md#题库贡献者与评测资产授权2026-10-25)。


比赛私有文件要求当前组织上下文与比赛归属一致；账号同时属于多个组织不能跨当前工作区读取文件。文件列表、上传和删除入口与底层元信息、下载检查均应用此边界，再按原比赛权限判断；公开文件规则不变。

## 当前生产准入状态（2026-10-26，只读核验）

单节点使用 `JUDGE_SINGLE_HOME_ID` 显式指定固定归属，并配置配套中继地址与独立令牌。新题使用与多节点一致的权限、节点可用性和首次上传事务，既有题只联系原 Home。配置缺失、节点不匹配或离线时拒绝交付，不会改派到线上节点。未配置单节点参数的双节点环境保留原分配方式。单节点注册后，对有文件且未隔离的待核对题目发起持久库存请求。如果旧 API 未完成断连处理，仍标记 READY 但缺少连接凭证或凭证属于旧连接的题目也要重新核对。仅当前认证清单可以证明就绪。迁移步骤见[部署与回滚](../operations/DEPLOYMENT.md#boe-从共享目录迁入固定节点)。

当前 BOE（120.48.150.34）正式服务继续使用 `observe + legacy_local`，不会因为协议、迁移或本地测试通过就自动开启严格准入。2026-10-26 02:38（北京时间）现有只读审计确认：178 道题、92 条 Home 归属、96 条放置、86 道未分配、1 个节点；归属冲突、约束违规及未结算预留均为零。节点上报的数据卷标识及容量时间仍为空，审计保持 `physicalInventoryVerified=false`、`importAllowed=false`；历史 1359 道未分配题目的计数不再代表当前 BOE。该结果不表示评测服务停止，而是表示在完成逐题 Home 归属、当前节点库存及受控同步前，不能安全切换到 `enforce` 或 `replicated`。

审计入口 `apps/server/scripts/audit-single-home-inventory.ts` 只读运行。最近一次物理源核验为 2026-10-25 的 156 份清单、2068 个去重对象、658002602 字节，均通过大小、摘要及稳定性检查；这只是 Main 源证据，不是当前认证 Judge 的完整物理库存，02:38 的计数复核也没有重复执行文件核验。02:46 的进程证据进一步确认 Judge 在线且连接已认证，但运行身份 `supported=false`，提交号及发布号为空。清单路径、权限及摘要检查正常，按当前磁盘产物重验则为 `ARTIFACT_MISMATCH`：202 个记录中 3 个产物不匹配；不能根据仓库 HEAD 或启动参数推断实际运行提交，也不能用磁盘复核倒推启动时点。后续须经授权的正式构建、身份安装及发布闭环修复，再核对实际进程、当前卷、容量及路由；本轮只读核验未重启、迁移或修改生产。详细范围和剩余项见[全面质量审计清单](../archive/history/development/FULL_QUALITY_AUDIT_20261025.md)。不得通过补写放置记录、改身份清单或手工修改门禁数字绕过检查。

提交详情的资源身份字段与数据库保持一致：`userId`、`trainingProblemId` 和 `activity.id` 均为数字资源 ID。比赛与训练详情共用这一响应契约；平台原始题号等自然编号仍为字符串。响应不符合契约时应修正生产者或契约，不在页面层吞掉接口错误。

题目评测配置通过 YAML 的 `mode` 字段选择赛制：`acm` 为通过制，`oi` 为分数制。未设置该字段时，含有子任务的历史配置按 OI 解释，其余按 ACM 解释。

ACM 模式按测试点串行执行；首个非 Accepted 结果后，尚未开始的测试点返回 `Skipped`，题目总分为全通过 100 分，否则 0 分。编译失败不产生测试点，System Error 终止整题。

提交派发会同时校验 Run 保存的槽位、fencing token、graph hash、Judge Config hash 和 dataset manifest hash；
本地物化模式还会读取 `.slot-manifest.json`，逐个核对输入/答案文件与内容对象的 SHA-256。任何槽位记录、
manifest 或文件字节不一致都会回收任务重试，不会回退到题目可变数据目录。

OI 模式保留子任务、依赖及 `min`、`max`、`sum` 计分语义。当前阶段不启用题目级测试点并发。

# 评测机与提交

## 资源 ID 数字化（开发分支，未部署）

比赛原有数字 `publicId` 将直接成为 `Contest.id`，`Submission.canonicalContestId`、重评批次和评测预检中的比赛引用同步改为数字；`Submission.id` 保持现有编号。隔离演练已核对比赛及关联记录，不重新评测。题目 `Problem.id` 尚未切换，测试数据目录、Blob 键、清单哈希及 Judge 协议必须在全库维护窗口内随最终映射共同核验，不能因为比赛局部演练通过就切换 strict 或发布新服务。

题目 ID 的只读存储盘点在本机找到 92 个映射内的 Judge 数据集目录和 96 份含旧题目 ID 的 manifest；
隔离库 96 个槽位均可对应到 manifest 与目录，数字目标目录暂没有冲突。主服务测试数据根目录另有
286 个非当前题目映射目录，不能按孤儿目录自动删除。正式硬切必须在停写并完成在途任务后，
按旧新映射重建 manifest 内容与哈希、迁移路径及数据库/Judge 引用，并逐对象验原哈希；
当前只完成只读库存和数据库层演练，没有执行文件搬迁或 Judge 发布。

## V3 正式结构迁移状态

2026-10-08 在隔离演练、迁移文件校验和、备份与历史对账通过后，正式 Prisma 已执行
`20261009121500_judge_task_home_identity`、`20261009122000_quality_slot_input_guard`、
`20261009122500_judge_task_progress_lease`、`20261009123000_judge_execution_profile`。
九张历史业务表的记录数和内容摘要保持一致，不重评、不迁移测试文件。
应用仍为上一批基础版本，observe + legacy_local；节点核定、逐题同步及 strict 实机验收尚未完成。

## V3 本机逐题导入（开发中，未部署）

平台管理员使用 `POST /api/admin/data/judge-nodes/:judgeId/bootstrap-current-home` 显式确认题目、
当前清单集合和原因。证明来自此 API 进程的当前认证 WS 完整库存，不接受客户端提交库存证明。
库存含未知缓存、残留任务 pin、未结算预留、不同卷/启动/会话或超过30秒时禁止导入；
新一次不完整库存立即撤回许可。该库存证明独立于 GC roots，不授予数据删除权限。

容量事务再次核对真实管理员、当前全部槽/配置/图摘要、无活动 Writer 和原 Home。
只在所确认节点选点；其他题 HELD/SETTLING 未结算时拒绝新题，不能一次性占住全部历史题。
Home、首槽峰值预留及导入审计共用事务；重复调用复用原 Home/token，已有其他 Home 不移动。
在 observe + legacy_local 期间也可以显式同步已批准 Home；后台不会据此批量认领未批准旧题。

`apps/server/scripts/bootstrap-single-home.ts` 只用鉴权 API，登录会话来自 JUDGE_ADMIN_SESSION，使用现有 Cookie 契约而非 Bearer。
按题串行检查全部当前槽精确 Home READY 且预留 RELEASED 后才开始下一题；超时保留原占位，
错误不自动删数据或释放额度。管理快照单独返回 homeReady/预留状态，不把普通 READY 当严格证明。

47.99.222.76 用户批准节点级至少20GiB物理保留、实际盘70%预算、执行槽1及串行同步；
全局50GiB默认不变。此批准不是在线配置或 strict 已启用的声明，实际接入和评测仍须验收。

## V3 原任务数据占用恢复（开发中，未部署）

协议 3.0.5 增加精确 releasedTaskPins 授权，绑定原任务、原 fence/Home、原沙箱 generation 摘要、
pin 摘要和当前认证会话。派发前在执行墙钟事务中记录不可猜补的原领取审计事实；重复原身份只能复用，
不能改题或清单。普通提交核对原 JudgeAttempt；辅助任务核对原审计、对应终态及原 Home，
清空业务 fence 不代表丢弃原领取事实；仍运行、未知历史、原卷变更或 ACTIVE Reader 均禁止恢复。

解除停止任务 pin 与删除数据是不同动作。即使原任务使用当前清单，也可以精确解除已停止占用，
但当前槽、比赛和其他根集合继续保护数据，不能把该授权当作 GC 许可。Judge 仍须原进程及
原沙箱 generation 停止证明，并在固定恢复锁中复查；此阶段尚未完成最终部署或 strict 激活。

## V3 队列准入收口（开发中，未部署）

六类领取沿用原队列，通过稳定时间/ID 游标按页扫描，跳过当前节点不支持的语言或资源任务，
不以固定首条或前 32 条决定整条队列无法执行。每次扫描固定本轮入队时间上界；SQL 页有界，
锁与整体扫描仍受现有短事务期限约束，不宣称无限规模下的延迟保证，也不新增持久队列或扣额度。

Candidate 使用预算真正选中的样本语言，Program 使用预检实际注入的辅助程序，
Quality/Hack 使用真正派发配置，Generation 包含行内生成器语言；显式程序和配置内辅助程序
都须同时通过当前注册会话与 execution profile。资源/语言等待不建立 Reader、不增加尝试。
本轮真实隔离 PostgreSQL 11 项通过，其中六 lane 均验证 65 条不支持任务后第 66 条可领取。
专项使用 `vitest.judge-claim.integration.config.ts`，复用精确隔离库护栏并独立初始化临时源目录，
不让该夹具的环境要求影响其他集成套件。

实际本机 go-judge 另验证 ACM Accepted/100、Wrong Answer/0 与 OI 部分分 30，
沙箱文件库存前后为空；该检查不连接数据库或正式队列，不等于 strict 全链路部署已验收。

## V3 同机物理源核验（开发中，未导入）

受控导入之前，`audit-single-home-inventory.ts` 可显式指定 `--physical-source`、
`--expected-device` 和可选 `--object-sources` 映射，逐份校验数据库槽身份、清单摘要、
实际设备、实体文件大小与流式 SHA；检查前后槽身份及文件指纹不变。不写库、不复制文件、不重新评测。
标准源目录中的符号链接不自动跟随；旧上传目录必须通过显式按题目映射、同设备核验后才能读取。

当前 47.99.222.76 的 96 份源清单全部通过，题目内跨槽去重后 766 个对象、392838188 字节。
其中 10 题来自明确登记的旧上传目录。这只是 Main 源数据证据，不是当前认证 Judge 的物理库存、
READY、GC 或 Home 导入授权；报告保留 `importAllowed: false`。正式库仍无 Home 或放置记录，
后续还须完成节点当前会话/卷/预算接入、受控归属及同步，再决定 strict 激活。

## V3 节点执行资源证据（开发中，未部署）

受控源规范化使用 `normalize-single-home-sources.ts`，必须明确旧源映射、设备、确认目录和原因。
应用写入服务停止、无未完成 Writer、槽身份稳定才允许切换；复制前后校验全部文件摘要，
保留旧实体目录及回滚链接，不写业务表、不更改配置或重新评测。
2026-10-08 本机十个旧链接已规范化，96 份清单再次核验通过，766 个对象及392838188字节不变。
此变更仅提供规范化 Main 源，不代表 Judge 已同步、归属或 strict 已开启。

协议 3.0.4 的 execution_profile_v1 将当前沙箱版本、实际编译器、题型、执行并发、CPU/墙钟、
单命令及聚合内存、输出、进程与临时盘能力纳入容量报告。报告仍绑定当前连接、启动身份、卷及递增序号；
新注册、缺少 profile 或失效测量清空执行证据，管理员不能用容量预算替代沙箱能力。
严格模式在领取前比较捕获配置与当前 profile，六类任务共用核定槽位和运行时最大并发；
历史批处理题的 `type: standard` 与 Judge 的普通题执行路径一致，执行能力门禁按 `default` 核算；其他未知题型继续拒绝。
超限、未知、内存或临时盘不足保持队列，不新增尝试、不提前扣额度。比赛预检同时检查数据与执行能力，
吞吐规划取核定槽和运行时槽的较小值；缺测量不产生可执行绿灯。

Writer 验收包含真实隔离 PostgreSQL、Linux 文件系统及独立进程 SIGKILL：六个安装/DB 提交崩溃点、
阶段时钟、租约/flock、双恢复器竞争、READY 掉线补偿、旧无 opID 安全阻塞共 10 项通过。
这不是线上 strict、多节点、完整磁盘压力或整个 72 项矩阵通过的声明。

## V3 单题归属基础发布边界

`codex/judge-single-home-capacity-v3` 正在实现单题唯一 Judge 归属。开发基础使用
`ProblemJudgeHome` 固定整题节点和独立 `homeEpoch`；两个槽及各清单复用现有
`ProblemTestSetReplica`，不新增第二份队列或第三个业务槽。

固定 Home 的物理测试数据由 Judge 独占。平台通过认证 WebSocket 的
`single_home_inventory_v1` 能力请求 `home_inventory`，保存不可变库存快照和逐文件条目；
`ProblemJudgeHome.dataState=READY` 必须同时拥有完整快照、当前连接/进程/数据卷证据，且
`TestdataFile`、`TestdataObject`、测试点摘要逐项一致。上传、替换、删除和复制均记录
`TestdataOperation` 并可重试；主平台不得通过自己的测试数据目录推断 Judge 文件存在。
节点重连时只重新请求因库存能力缺失、已有库存快照失效或写入后节点离线而阻断的 Home。新上传由写入流程独立请求核验。发出请求后超过 15 分钟没有回执时，保留请求并标记核验超时，原文件及业务写入的状态由各自流程维护。
固定本地模式没有容量上报时，沿用调度使用的节点逻辑标识 `legacy-local:<judgeId>`，并核对当前认证连接、进程和文件清单。复制模式仍核对物理卷标识。

分配器只考虑管理员核定预算、执行槽位、卷身份和 60 秒内的新鲜容量，按整题 SHA 并集与同步峰值
做 BigInt 准入；物理可用空间使用节点的 `bavail`。新题留出 15% 更新余量，不侵占已归属题的增长预算。
数据库统一事务锁串行处理选点、预留、报告和结算；重复清单复用原 token，TTL/取消未确认不能归还占用。
报告、Quote 与完成回执绑定连接、启动身份、数据卷和单调序号，节点不能写管理员预算。

此处只说明正在开发的基础，不代表调度、所有辅助任务、Writer、GC 和运维入口已接入。
协议包 `3.0.0` 已真实发布；Judge 精确锁定 registry 版本，容量报告已绑定 WS 会话和独立节点凭据。
已上线的基础版本尚未接入持久预留同步运行时，strict 下拒绝新同步；不能用类型存在代替执行与结果 Home 栅栏。
三项追加 migration 已经隔离演练、备份和历史对账后按用户授权在正式库执行；线上继续 observe + `legacy_local`。V3 的 72 项矩阵必须逐项记录，纯规则和数据库
测试不得代替跨机器传输、真实磁盘压力或线上启用。后续严格模式不自动导入、移动或复制旧题。

## V3 执行与同步接线（开发中，尚未部署）

六类既有任务的领取保存同一份 Home 执行身份：节点、epoch、连接、进程启动和数据卷。
普通提交和依赖数据的辅助任务要求对应清单在当前身份下精确 READY；编译任务不要求数据清单，
但不能绕过 Home、声明语言和核定执行槽。六类任务共用节点执行槽，领取在节点行锁内校验。
结果写入、候选采纳和相关额度结算必须在各自事务中再次核对原身份；旧会话结果不改变成绩或资产。

严格同步通过现有容量 Quote、持久预留和同步计划字段接线；只同步已经由受控操作确定 Home 的题，
定时扫描不能自动认领旧题。READY 回报同时保存当前连接、启动和卷；库存只刷新已有绑定的缓存，
不能将旧绑定升级为新会话 READY。API 严格模式重启只恢复过期任务，不抢占其他实例的有效租约。
当前槽或活动 Writer 的 Quote 到达时立即规划对应清单，避免报告序号在下次定时扫描前失效。
重连后主控仅向同一 Home epoch、同一数据卷上已完成的精确副本重发原 token 的计划；
Judge 收到当前会话授权后重新校验缓存，再以新会话回报 READY。库存不能代替该重证。

重连以当前认证节点的同卷持久 token 报告重新授权原预留，不创建新 token、释放或减少额度。
已结算回执重放仍须当前认证会话、相同操作与结果、原数据卷；历史结算身份不被重写。
本批四项迁移现已完成正式执行，见上方迁移状态；线上应用仍为上一批基础版本和 observe + legacy_local。
3.0.1 协议另增加 task_progress_v1 能力；严格消费只准入明确支持该能力的节点。
六类任务派发前持久化独立墙钟截止时间，以编译、测试点墙钟上限、执行次数及平台开销推导，
最长 24 小时；队列和同步等待尚未领取任务，不消耗执行时间。真实 active 执行每 20 秒报告一次任务脉冲，
当前 token/Home/session 的未过期租约才可续 120 秒；重复序号、失效租约或超过墙钟不得续期，
节点心跳不能替代任务脉冲。主服务结果入口也核对持久墙钟，重连或翻转 observe 不能套用新执行身份。

Hack 每次领取生成独立 fencingToken；初次结果 CAS、后续采纳步骤及恢复均携带原尝试身份，
不是数据槽的 baseFencingToken。结果持久化开始后，Hack 使用独立 15 分钟 finalizing 恢复窗口。
客户端失租或墙钟到禁止提交结果并关闭原连接；关闭连接不等于沙箱已退出，执行器真实结束前不释放数据 pin。

本批字段与迁移已在隔离及正式迁移中验证；协议与结构发布不代表应用已部署。
当前接线不等于完整严格运行：比赛聚合容量、实机库存和核定预算仍需完成。
不得据此开启 strict。

### 数据引用与 GC 授权（开发中）

协议 3.0.2 独立协商 `dataset_references_v1`。主服务在 RepeatableRead 只读事务中收集
当前槽、ACTIVE Reader、排队/运行提交、比赛终局评测、Writer、Hack、生成、候选评估、Quality 和正式更新捕获。
租约过期不视为读者释放，比赛结束时间不视为评测结束；未知库存、旧读者 fence 或无法映射的历史 graph
都不能产生完整清理授权。尚未加入清单的候选和 Writer 对象通过题目与 SHA 单独保护。

授权绑定认证连接、进程启动与数据卷，使用递增序号和 45 秒有效期。只有完整、仍有效的快照中
明确列为无引用的旧清单才可清理；新一轮库存开始、断连、不完整或过期立即停止破坏性 GC。
任务 pin 还需本地原启动身份与沙箱结束的独立证明，PID 不存在或已复用均不能单独授权清理。
当前进程持有的 pin 永不被控制面解除。沙箱状态未知的残留 pin 继续保留；固定审计恢复入口仍待实现。
此接线不引入自动搬题、冗余副本或当前数据的 LRU。

此批不新增数据库迁移，仍需与比赛预检、受控实机导入及完整矩阵一起验收后部署。

### 比赛唯一 Home 与聚合容量预检（开发中）

管理员基础设施预检采用只读 RepeatableRead，核对每题唯一 Home、比赛资格、管理员预算、
当前连接/启动/卷、新鲜容量，以及捕获 Stable 的 graph、配置 hash、fence、Reader 和精确 READY。
其他节点的 READY 不替代 Home；缺少 Home 不触发自动规划，基础设施故障不改变比赛状态、时间或成绩。
比赛节点资格默认关闭。平台管理员须在节点容量、连接、启动身份和数据卷核验通过后，
通过 `POST /api/admin/data/judge-nodes/:judgeId/contest-eligibility` 显式设置布尔值并确认动作；
服务端同事务记录操作者、原因和变更前后策略，节点失去资格时允许立即关闭。
比赛结束但尚未 FINALIZED 时仍要求原 Reader；不以 endAt 或过期时间释放保护。

每个 Home 汇总所有归属题的六类等待队列与当前执行占用，管理者通过固定规划请求提供该 Home
预期提交速率、比赛语言、安全系数和压力阈值。测量只取近一小时内该比赛题目、当前启动/连接/卷
的成功或用户错误尝试，从领取至完成计算服务时间；至少五个有效样本。缺峰值或样本返回未评估，
按速率乘平均服务时间除以核定执行槽并加入风险系数，不把逐题 READY 当作聚合吞吐保证。
该结果只是规划风险提示，不能代替同配额压测；注册语言只读取当前认证会话，另一 API 实例缺会话时也不得猜测。

协议 3.0.4 已加入题型与沙箱资源上限证据；预检复用当前认证容量报告中的 execution profile。
缺少或过期测量仍返回 CONTEST_EXECUTION_RESOURCES_UNASSESSED，完整 ready 为 false；
dataReady 单独表达数据检查，管理员填写预算或通过值不能绕过执行能力。源码接线与协议发布
不代表线上已经部署或完成实机严格运行验收。

节点管理仅固定配置/暂停/启用新 Home、排空和原 Home 同步重试。路由与服务都核对有效平台管理员，
要求匹配节点与动作的确认及原因；配置和 PlatformAuditLog 在同一容量事务内写入。
预算收缩不删除数据、释放 R 或搬题，只阻断新接纳；已有归属节点不能直接更换卷或挂载。
同步重试保留原 Home/epoch/token/全 R，只允许当前槽或原 REPLICATING Writer，不能复活任意历史缓存。
排空请求停止新领取，不冒充沙箱已终止，也不丢弃在途结果身份。恢复执行须管理员批准和新鲜节点身份；复制容量模式还须核对当前卷与预算，固定本地严格模式须核对节点在线、当前心跳及任务进度能力。恢复执行不自动恢复新题接纳；未知残留 pin 的审计恢复及实际管理页面仍须按完整任务包收尾。


## 开发分支收口（待整体验收）

开发分支补充：实际模式切换写事务同时停用该题 Hack 配置并递增配置版本，待管理员按新模式重新确认；排队不提前停用。测试图第一次尚无配置时提供首次配置入口，历史异常图仍保持只读诊断。未知响应只读取原记录或明确的当前事实，不宣称上传已进入评测。

## 提交类型

- 本地代码提交：`oj/problemId` 只记录题目来源，`submitMethod=local` 选择本站 Judge；Carits、

  Codeforces、洛谷、HDU 等来源题统一走该路径。
- 正常远程提交：平台绑定仍可用于主动提交到外部 OJ，`ojRemoteId` 保存远端评测身份并供结果轮询使用。
- 活动提交：比赛使用规范 `Contest/ContestProblem` 身份；训练使用 `trainingSessionId`、`trainingSessionProblemId` 与 `trainingRoundId`；作业使用独立 Assignment 身份。三者分别按自身权限控制可见性。
- 全局提交：题库上下文中的个人提交，按题目所有权和角色决定可见性。

代码提交要求题目已有本地 `judgeConfig` 和测试数据记录；任一缺失时接口返回
`409 LOCAL_JUDGE_NOT_CONFIGURED`，不会回退为远程评测。旧客户端传入的 `robot` 或
`myAccount` 会兼容规范为 `local`。远端 OJ 历史提交、题目归档与源码回抓能力已经退役，数据库约束拒绝
再次写入 `submitMethod=archive`。

训练提交列表、详情和排行榜使用同一套 Current `JudgeRun` 状态事实，不以 `cases` 是否存在作为“已评测”
的可见条件。因此 OLE、CE、RE、Judge Error 等没有测试点明细的终态记录仍可查询；Queuing/Judging
可显示为进行中。比赛题目标识统一返回规范 `ContestProblem.id`；`TrainingSessionProblem` 和阶段身份只属于训练领域。

## 本地提交语言

按提交实际使用的评测配置解释 `langs`。明确配置空数组时使用在线评测节点支持的所有本地语言。该字段缺失时沿用有效的历史本地语言数组，外部 OJ 的语言对象列表单独使用。语言配置损坏、无兼容语言或节点不可用时返回明确原因。
练习使用正式数据，作业使用活动的配置快照，训练沿用训练增强数据和正式数据的现有选择规则，比赛沿用 Reader 固定的版本。语言选项和提交校验共用服务端解析规则。练习与训练通过现有数据状态接口读取，作业沿用语言接口，比赛通过当前题目详情读取且不暴露隐藏来源。

## 题目管理就绪与更新反馈

题目管理的只读就绪检查与普通本地提交使用同一检查服务。提交在原幂等写入回调中核对捕获的正式数据基准、
评分结构、实际测试文件及内容摘要、Checker 和题型所需程序；写入等待或基准已变化时拒绝创建新提交。
OI 检查实际分组测试点，ACM 检查平铺测试点，不能用“配置字段存在”代替可评测，也不因就绪检查触发重评。

程序编译与运行规则检查在发送前固定请求编号，沿用现有验证任务 ID；同编号、同题、同程序版本、同操作人与
同验证样例可复用原任务，冲突请求被拒绝。按编号读取同版本原任务不受最近 20 条列表限制。
读任务不会再排队；编译或检查完成不代表已启用程序，启用仍为独立操作。

测试文件批量上传仍保持原事务边界。唯一输入与唯一答案配对在该事务中进入测试点池，歧义不自动选择，
登记不代表用于评测。传输结果未知时先核对服务器文件，不能通过重发上传或应用来确认成功；
同名替换不改变现有评测槽固定对象和历史提交。
赛制切换在 Writer 真正生效的事务中停用旧 Hack 配置并提升其编辑基准，管理者须重新核对后启用；排队时不提前改动 Hack 配置。

以上为 `codex/problem-management-workflow` 的新增实现边界，尚未进行整体类型、接口和浏览器验收，
未推送、合并或部署；运行状态不得据此认定已切换。

## 提交列表详情与个人工作区权限

评测记录列表的非交互区域点击在当前列表页打开详情弹窗；题目和用户链接保持各自导航，不触发行弹窗。
校园评测记录由服务端同时按 `workspaceScope=campus` 和当前 `organizationId` 过滤；学生只读取自己的提交，教师/负责人只能查看当前学校有效成员的提交。同一账号在多个学校的记录不得因为 `userId` 相同而跨学校出现，详情读取执行同样的组织校验。前端不需要也不能用当前页数据自行模拟这一隔离。
`/personal/submissions/[id]`、组织和管理端对应的独立详情页继续作为可分享、可书签的深链入口。

列表筛选字段使用可见标签明确用户、平台、题号、结果和语言语义；学生视图不展示无效的用户筛选。
筛选控件覆盖共享表单控件的全宽默认值，桌面按字段并排，900px 以下两列、520px 以下单列，
操作按钮始终留在筛选容器内。

个人工作区对普通账号统一执行“仅本人提交”规则，不因账号的全局角色是学生、教师或校园负责人而扩大；
查看他人个人提交统一返回 404。校园工作区仍按当前组织隔离：学生只看本人，教师和校园负责人可查看
当前组织的有效成员提交，全局管理员继续使用全量管理视图。

列表弹窗和独立详情页共用 `useSubmissionDetail`、同一 DTO 和同一内容组件，只在 Queuing/Judging
状态轮询；列表本身在当前页存在进行中记录时每五秒刷新，并在详情进入终态后立即同步。终态或 OI
隐藏状态立即停止。401/403/404 等永久失败同样停止，页面只提供关闭或返回，不显示无意义的重试；
网络、超时、限流和 5xx 临时错误保留局部重试，并显示可供排障的请求编号。

全局 `/api/submissions/:id`、比赛 `/api/contests/:id/submissions/:submissionId` 与训练 `/api/training-sessions/:id/submissions/:submissionId` 委托同一个详情策略。训练列表按阶段和分组分页，学生只能读取本人记录，训练管理者也只能读取当前范围内的学生；单条详情再次核对 Submission 实际绑定的训练，URL 中的活动 ID 不得替代真实归属。


训练/比赛提交即使从全局端点访问，也必须重新验证活动成员、开始时间、本人/管理权限、题目身份隐藏和
OI 赛中脱敏，不能通过切换 URL 绕过活动规则。OI 隐藏响应固定为 `hidden=true`、
`displayResult=pending`，真实 result、score、资源指标、测试点、Subtask、错误和远端 ID全部置空。
活动管理者与提交本人以统一的 `canViewCode` 字段决定代码可见性，HTTP route 不再各自拼装详情 DTO。

## 提交级文件 IO Adapter

新普通练习、训练（包括 OI/IOI/ACM 分组）、作业及订正、IOI/ICPC 比赛只允许标准输入输出；
提交文件名时在创建 Submission、JudgeRun 和队列任务前拒绝，不消耗提交额度。不检测或改写源码中的 `freopen`。
仅 OI 比赛可由管理者在赛前配置每道题的输入输出，四种标准/文件组合继续由同一 IO Adapter 执行。
`ContestProblem.submissionIo` 独立于题库配置；赛前、无提交且无 Reader 时才能修改。题面（含 PDF）
与提交弹窗读取同一只读描述，新提交由服务端复制该配置，客户端不能自选或伪造覆盖。
现有空配置只从仍匹配冻结摘要及 fencing 的原槽位推导；不可用时明确报错，不使用实时题库前缀兜底。

历史 Submission、已排队/运行的 JudgeRun 及其结果、代码和文件名不回写；重试沿用原 Run 快照。
重新评测把原 Run 的 IO 固定到新 Run（版本零从原配置快照解析），不从最新题库重新推导。
缺少可恢复的历史配置时拒绝重评，不猜测文件名。复制历史代码后重新提交仍受当前新提交规则约束。

文件名只允许 1～128 位 ASCII 字母、数字、点、下划线和连字符，禁止路径、`..`、输入输出同名以及
`main`、`stdin`、`stdout`、`stderr` 等沙箱保留文件。交互、通信、提交答案和客观题传入文件名会返回
`422 SUBMISSION_IO_UNSUPPORTED`。文件输出缺失时以空 Candidate Output 进入 Checker，并在对应测试点
记录 `outputFileMissing`；TLE/MLE/RE 优先保留，已确认存在却无法读取才是 System Error。stdout、stderr
和命名输出分别按 UTF-8 字节数执行输出上限，命名输出不能绕过 OLE。

每个测试点拥有独立沙箱文件系统，本地开发 fallback 也会复制编译产物到独立临时目录，避免上一个
测试点遗留输出污染后续结果。命名输出模式下 `stdout` 仍表示交给 Checker 的内容，程序真实标准输出
限长保存在 `capturedStdout` 供诊断。STD、Validator、Generator、Classifier 和 Checker 始终使用标准 IO。

历史 `judgeConfig.filename` 仅供 `ioAdapterVersion=0` 的旧任务兜底。超级管理员通过
`GET/POST /api/admin/submission-io/migration` 检查并幂等回填旧 Submission/JudgeRun；新任务为 version 1，
完全忽略旧题目级文件名前缀。迁移不修改活动快照、历史结果、成绩或排行榜。

本轮追加迁移只增加可空 JSONB 列，不回填比赛或提交。受控演练入口为
`apps/server/scripts/verify-submission-io-migration.ts`（参数 `--apply`），须显式配置 `OI_MANAGER_SERVER_ENV`、
`OI_MANAGER_DB_CONTAINER` 与绝对路径 `SUBMISSION_IO_AUDIT_DIR`；先备份及落盘摘要验证，再恢复独立库升级，
逐表数量与历史摘要对账，并与官方 baseline 空库初始化的结构签名比较。来源库始终只读；正式迁移仅由
自动部署入口执行。专项接口测试的终态注入不等于真实沙箱评测；实际 IO Adapter 须另验标准及文件 IO。

## 比赛远程提交 ID 可见性

训练和比赛提交可能会在 `Submission.ojRemoteId` 保存运行用的远程提交 ID。训练或比赛 API 只向拥有对应管理权限的用户返回该标识。非管理参与者在提交详情中会收到 `ojRemoteId: null`、`hideRemoteId: true`，列表接口同样返回 `ojRemoteId: null`。

此规则适用于所有比赛赛制和状态，并独立于 OI 赛中结果隐藏。OI 赛中还可能隐藏分数、结果、时间、内存、测试点和子任务；而每种比赛赛制都会向非管理者隐藏远程提交 ID。

提交独立页和比赛/训练弹窗复用同一 `SubmissionJudgeResult`。展示模式只取题目提交时的
`judgeMode`：OI 显示总分、Subtask、测试点分数、耗时、内存和 checker message；ACM 显示最终
Verdict、首个失败测试点、耗时和内存，不显示点分或子任务分数。比赛 format 只参与权限与赛中脱敏，
不决定评测结果布局。

详细测试点默认折叠，总 Verdict、OI 总分和 ACM 首个失败点保持可见；用户通过带测试点数量的
Disclosure 展开完整表格，切换提交后恢复折叠。OI 赛中脱敏不返回测试点，也不显示 Disclosure。
详情来源统一为来源平台与原始题号：比赛读取 `ContestProblem` 的来源快照，训练读取对应 `TrainingSessionProblem` 和规范题目来源，题库提交读取题目或提交来源；活动别名只用于活动标题。隐藏原题身份时来源字段从 DTO 中省略。远端提交 ID 仍供
正常远程评测轮询和授权业务使用，但不再显示在提交详情界面。

## ICPC 首 A 判定

ICPC 榜单按题目分别标记首 A。判定以当前评测结果为准：在计入该榜单的提交中，最早获得 `accepted` 或达到题目满分的用户取得该题首 A；先前的错误提交只影响该用户罚时，不影响首 A 的通过时刻。

- `includeAdminInRanking=false` 时，团队所有者/管理员以及校级比赛创建者/学校负责人不会进入榜单，也不会抢占首 A。
- 提交先按 `createdAt` 排序；同一毫秒内按递增的提交 ID 稳定决胜。
- 重新评测改变通过结果后，查询榜单时会根据当前有效结果重新计算首 A。
- 排名接口在对应题目数据中返回 `isFirstAccepted`；Web 只使用该字段展示首 A，不在浏览器内自行比较提交时间。
- 排名接口在每题数据中同时返回 `acceptedAtMinutes`，表示从比赛开始到有效通过提交的完整分钟数；未通过或未提交时为 `null`。该字段与包含错误罚时的 `penalty` 分开，前端不得从总罚时倒推通过时间。
- Web 排名矩阵以“提交次数/通过分钟”展示通过结果；首 A 使用深绿色白字，普通通过使用浅绿色，尝试但未通过使用浅红色并显示负提交次数（如 `-1`、`-2`），未提交保持空白。

## WebSocket 连接

Judge 连接 `ws://<server>/ws/judge`，流程如下：

1. 建立 WebSocket。
2. 10 秒内发送 `auth`，携带 `JUDGE_TOKEN`。
3. 收到 `auth_success` 后发送 `register`。
4. 收到 `registered` 后发送 `start` 和并发数。
5. Server 下发 `judge`，Judge 返回 `result`。

未认证连接不能发送其他消息。无效 Token、认证超时或缺少服务端 Token都会拒绝启动
或断开连接。

## 心跳与重连

- Judge 每 30 秒发送 `ping`。
- Server 收到有效 `ping` 或 `pong` 都刷新活跃时间，并在需要时回复 `pong`。
- Server 每 30 秒扫描，60 秒无心跳时关闭连接。
- Judge 断开后等待 5 秒重连。
- 旧连接仍占用节点身份时，Server 关闭未完成注册的新连接，Judge 沿用原有重连节奏。已完成注册的连接继续独立处理库存核验。

- 编译和协议预检任务因断连或租约失效而恢复时，领取不足 10 次的任务重新排队。达到上限后以 `PROGRAM_INFRA_ERROR` 结束并记录审计，保留版本和验证证据。全局恢复扫描也会处理已到上限、无节点、无令牌且无租约的旧排队任务。严格模式下仍在租约内的运行任务由原会话持有。
- 领取任务时，如果数据库明确报告事务未能在时限内启动，Server 保留连接并在一秒后再轮询。事务已启动后发生的异常仍由原有错误恢复流程处理。
- 再次请求固定节点的文件清单时，如果同一题、同一归属版本的只读核验仍在等待旧连接，则保留原请求号并重新排队，供持有当前连接的实例派发。重新排队不会使题目就绪，仍须通过当前连接的完整文件核验。

## 原子领取

每个 Judge Consumer 在 PostgreSQL 事务内执行：

```sql
SELECT id
FROM "Submission"
WHERE result = 'queuing'
  AND "problemInternalId" IS NOT NULL
  AND ("submitMethod" IN ('local', 'demo_scenario') OR oj = 'carits')
ORDER BY "createdAt"
FOR UPDATE SKIP LOCKED
LIMIT 1;
```

同一事务把任务更新为 `judging` 并记录 `judgeId/judgeStarted`。多个 Judge 不会领取
同一任务。创建 JudgeRun 时先取得 `(Problem, STABLE|EVOLVING)` Reader；Submission/JudgeRun 固化 `testSetSlot + fencingToken + graphHash + judgeConfigSnapshot`。Judge 从 Reader 对应的物化槽目录读取数据，终态后释放 Reader；不存在 Revision ID 或历史版本回退。

## 状态恢复

- Judge 断线：该 Judge 正在处理的任务恢复为 `queuing`。
- Server 重启：遗留的 Carits `judging` 任务恢复为 `queuing`。
- 超过 5 分钟没有完成的任务由定时扫描恢复。
- 重新评测会清除旧 Judge 归属并重新进入队列。

## 沙箱

Judge 通过 `SANDBOX_HOST` 调用 go-judge，完成编译、运行、资源限制和 Checker。
Docker 服务需要 cgroup/privileged 能力才能可靠检测内存限制。测试数据路径由
`TESTDATA_DIR` 指定，不应与上传临时目录混用。

## 观测

重点日志事件包括认证失败、注册、任务派发、心跳超时、任务恢复、编译失败和结果写入。
日志可以记录 `judgeId/submissionId`，不得记录 Judge Token 或用户源码全文。

Checker 上传仅接受 C/C++ 源文件，`testlib.h` 由系统提供；下载接口只返回受鉴权的 API 地址，不返回服务器绝对路径，且题目目录必须位于 `TESTDATA_DIR` 下。
go-judge 模式下自定义 Checker 的 stdout/stderr 必须显式重定向为沙箱 `copyOut` 文件后再解析；
用户程序输出上限默认 64MB，可由题目或单个测试点的 `outputLimit` / `output_limit` 覆盖，数值按字节、
字符串支持 `B/KB/MB/GB`。

## 题目级 ACM / OI Hack

传统源码型 ACM/OI 批处理题（`default`，以及历史兼容名称 `standard`）可在评测设置中配置
C++17 标准程序和 Validator；OI 题还必须配置 Classifier。Validator 与 Classifier 可引用 Judge
内置的 `testlib.h`；启用前 Server 会通过 go-judge 编译检查全部系统程序。任何拥有该题提交权限的用户都可提交直接输入，或提交 C++17/Python3 生成器，
同时提供一份使用题目允许语言的被 Hack 程序。
客观题、交互题、通信题和提交答案题不进入该流程。

Hack 使用独立的 `ProblemHackAttempt` 队列，不创建 `Submission`：

1. 生成或读取候选输入，并在沙箱内通过 Validator。
2. 运行标准程序生成候选点答案。
3. 使用当前完整测试集评测被 Hack 程序，取得 baseline Verdict。
4. 把候选点放在最前面，再运行候选点和当前完整测试集。
5. 两次确定性最终 Verdict 不同时接受；测试点编号、耗时或 message 变化不算有效。

有效结果限定为 Accepted、WA、PE、TLE、MLE、RE 和 OLE；CE、System Error 或通信失败
不能构成有效 Hack。技术有效数据形成 Candidate，经去重、质量评估和 Selector 后串行写入 Evolving；不会直接改写 Stable。
ACM 中被选择的 Hack 数据在 Evolving 内按规则排序。Hack 不查询或修改任何比赛、训练和作业；历史提交、成绩和排行榜不重新评测。

Hack 领取前重新读取有效账号、已发布题状态和当前访问权限；组织题重新解析有效组织成员及教学能力，不信任创建时的旧身份，也不以草稿贡献授权代替 Hack 提交权限。失效的排队任务标记为过期，恢复排队时已有的 Reader 在同一事务释放，继续扫描后续有效任务。已发布平台题的原有 Hack 权限不因撤销草稿贡献授权或关闭公开数据贡献而改变。

已经领取的任务仍按原 Judge、fencing token、会话与租约保存实际执行结果；账号后续停用不赋予新执行权，重复终态不能覆盖事实。此规则不意味着自动采用候选数据、自动发奖或允许无权限用户读取评测资产。

同一用户同题最多一个排队或评测中的任务，同一题最多一个正在评测的 Hack；PostgreSQL
部分唯一索引提供最终并发约束。配置 revision 或评测配置哈希变化会把旧任务标记为 stale，
不会写入数据。用户只可查看自己的完整记录，题目管理者可查看全部记录并重新执行系统错误
任务；其他用户只能看到有效 Hack 数量。列表接口只返回摘要，候选输入、生成器和被 Hack
源码必须通过单条详情接口按权限读取，避免历史记录较多时一次返回大量源码。失败记录使用
`failureStage` 标明输入、生成器、Validator、标准程序、baseline、candidate、配置一致性或
数据入库阶段；STD 未生成任何答案输出时按标准程序阶段系统错误处理，不能成为有效 Hack。
测试数据先以互斥创建方式写入两份暂存文件，再逐一提升并提交数据库事务；暂存写入、任一文件提升或事务
失败都会清理本次已经产生的暂存及最终文件，禁止留下半份 Hack 测试点。

接口为 `GET/PUT /api/problems/:id/hack-config`、`POST/GET /api/problems/:id/hacks`、
`GET /api/problems/:id/hacks/:hackId` 和 `POST /api/problems/:id/hacks/:hackId/retry`。
源码上限 256 KiB，候选输入和标准答案各 1 MiB。Judge WebSocket 使用独立的 `hack` /
`hack_result` 消息，并与普通提交交替领取，避免任一队列长期饥饿。

OI Hack 由 Classifier 返回候选数据命中的全部 Subtask，并把通过 Validator/STD/Checker 自检的数据
放入相应的系统 `hack_gate` Group。证明程序只有在加入候选点后总分严格下降才构成有效 Hack；历史
提交不自动重测。关系型 Test Graph 是 Subtask、Official Group、Hack Gate 和 Testcase 关系的唯一
编辑事实源，`Problem.judgeConfig` 仅为 Judge 执行投影。

## Stable / Evolving 双槽与读写屏障

### 迁移背景

旧 TestSet Revision 把“当前可写测试数据”“活动运行隔离”和“永久历史版本”绑定在同一模型中，导致
Revision、latest 指针、活动 pin、Candidate 晋升和 GC 互相牵制。当前产品并不需要用户浏览或恢复任意历史测试集；
真正需要的是在 Judge、Contest 和 Promotion 使用数据时阻止槽被替换。因此 2026-09-28 起，测试集身份改为
`Problem + STABLE|EVOLVING + fencingToken + graphHash`，并以 writer-priority 读写屏障提供运行隔离。

这不是把 Revision 改名为 Slot：系统只维护两个“当前值”，不保留旧槽快照。JudgeRun 固化的是一次执行实际
读取的槽身份和 Judge 投影；它用于审计执行结果，不允许把旧数据重新挂回当前槽。Contest 的长 Reader、Training/
Assignment 的逐提交 Reader 和 Promotion 的事务临时文件分别解决运行期稳定性，不形成第三套数据版本。

- 每个 Problem 最多只有 `STABLE` 与 `EVOLVING` 两条 `ProblemTestSetSlot`。普通题只有 Stable；启用 Hack/贡献后创建 Evolving。没有历史版本表、latest 指针或 revisionId。
- 测试输入/答案继续复用 `(problemId, sha256)` 内容寻址的 `TestdataObject`；槽只保存当前关系图、Judge 投影、哈希、fencing token 和物化目录。槽替换不会复制对象字节。
- Reader 以 `(problemId, slot, ownerType, ownerId)` 持有当前槽。`legacy_local` Writer 关闭 gate 后等待已有 Reader；`replicated` Writer 先进入 `REPLICATING`，旧槽 gate 保持开放，目标 manifest 至少有一个可用 READY 后才进入 drain、关闭 gate 并等待已有 Reader。队首 Writer 最后以 staging → rename → 数据库事务原子替换槽。
- Writer 使用期望 fencing token。排队期间槽已变化的写入以 `TEST_SET_SLOT_FENCE_CONFLICT` 失败，必须重新验证；同题 Evolving 的 Hack、贡献和管理写入因此严格串行。
- 普通题库提交和 Assignment 每次提交动态读取当时 Stable。Training 每次提交动态读取当时 Evolving，若题目没有 Evolving 则回退 Stable。
- Contest/Exam 发布或开始强逻辑前取得长生命周期 Stable Reader；比赛及其 Judge/Rejudge 全部结束后才释放。Stable 更新在此期间保持排队，不能穿透屏障。
- ContestProblem 只保存 `testSetSlot=STABLE`、graph/judge hash、fencing token 和 readerId，用于审计实际数据身份；不是历史版本引用。
- Promotion 先把当前 Evolving 捕获到事务临时目录并执行 Validator、STD、Accepted/Wrong replay 与质量门禁。验证通过后排队原子替换 Stable；临时副本不进入业务模型，也不形成第三槽。Evolving 可在捕获后继续前进，Promotion 仍验证捕获时的哈希/fence。
- 普通 Judge Config PUT 与 ACM/OI 转换同样经过槽 Writer；`POST /api/problems/:id/judge-mode-transition` 必须携带目标槽和 expected fencing token。
- 无引用内容对象由 GC 回收；STABLE/EVOLVING 当前关系、ACTIVE Reader、排队 Writer staging 和 Promotion 临时目录都纳入活跃判断。
### 管理写入结果与推广鉴权

配置写入响应透传实际 Writer 状态；`SUCCEEDED` 才表示生效，等待中的时间、内存和题型不提前写回
Problem。必要投影随持久暂存清单保存，在槽写入成功的同一数据库事务内更新，恢复任务沿用该清单。
配置应用使用编辑时读取的 fencing token；首次初始化以不存在槽为基准，不能覆盖后来出现的槽。

`GET /api/problems/:id/test-set-writers/:writerId` 仅题目管理者读取，校验 Writer 真实题目归属，
返回安全摘要，不返回暂存路径或原始错误。正式推广完成接口同样校验 URL 题目与任务归属；
质量证据须属于同题的演进数据、捕获时的 fence、配置与活动程序，且质量任务实际完成语义验证。
不能用其他题目的任务、旧配置证书或同图但不同 fence 的证书凑数。已有完成或等待任务重试时
返回原 Writer，不重复排队。捕获校验失败时保留任务，不把失败解释为正式数据已更新。

## OI 数据与分组工作台

题目管理者在「测试数据 → 数据与样例」中使用三栏工作台维护 Subtask、Official Group 和 Testcase 池。
已迁移 OI 题不再允许旧 Subtask 表单或 JSON textarea 反向覆盖 Test Graph；Hack 配置页只维护 STD、
Validator 和 Classifier。未迁移历史题必须先查看检查结果并显式执行单题迁移，文件缺失、ID 非法或总分
不闭合时保持只读，不猜测修复。

测试数据上传后先按 `.in` 与 `.out/.ans` 配对，再注册为稳定 `ProblemTestcase`，同一测试点可以关联多个
Official Group。被 Group 或 Hack Gate 引用的文件返回 `409 TESTDATA_IN_USE`，不能直接删除；同名替换
保留文件 ID 并同步 Testcase 哈希。整图保存携带 expected fencing token，陈旧写入返回 `409 TEST_GRAPH_STALE`，结构
错误返回 `422 INVALID_TEST_GRAPH`，成功后重新生成 YAML 投影。

OI 正式图还有不可绕过的产品边界：最多 15 个 Subtask；每个 Subtask 在全部 Group 中去重后最多
10 个测试点；至少保留 3 个 Official Core。题目管理者可填写原因永久保护测试点。自动 Selector 在
Subtask 达到 10 点时执行 11 选 10，并保护手工点、新增 7 天点、有效 Hack 14 天点；退出成员只在
`TestcaseMembershipRetirement` 中记录，只记录成员替换审计，不保留旧槽快照；仍被当前槽或其他业务引用的内容对象不会删除。

## 独立 Judge 仓库

协议包 3.0.6 的注册可选 `releaseId` 仅代表 Judge 同 PID 启动时加载的受信制品身份；
身份未知时省略，Main/Ops 不得从可变版本指针推断。协商 `result_persisted_ack_v1` 后，
Main 只对原任务、attempt、fence、Home 和连接身份匹配且业务数据库写入成功的结果发送
`result_persisted_ack`。单个结果回执不证明整台节点已排空；停止领取、跨 API 进程及服务端
未终态任务对账仍需独立完成。
Ops 的 Main 只读状态通过可选的 `OPS_JUDGE_CONTROL_SOCKET` 私有 Unix socket 回报，不暴露公网 HTTP。
`judge.status` 以当前 API 槽实际认证的连接、数据库中的连接身份和 Judge 启动时登记的 `releaseId` 为依据。
旧节点可继续注册，但版本事实保持未知。排空协议尚未完整接通时，状态明确为 `supported=false`、`drained=false`；
`claiming`、`pendingWrites` 和 `processing` 是当前 API 进程实测值，不冒充跨进程或数据库未终态总数；
Ops 不能根据空队列、WebSocket 关闭或本地处理数为零启动 Judge 升级。

协商 `result_persisted_ack_v1` 后，Main 仅在六类结果所属原领取完成数据库终态或受控重排写入后，
向同一认证连接回 `result_persisted_ack`，绑定任务类型、ID、attempt、fence、Home、连接与启动身份。
过期结果、所有权丢失或写库异常不发确认；写库异常关闭连接触发既有租约恢复。
该回执证明单个结果的持久化，不证明服务端所有未终态任务归零，仍不能单独宣布排空。

Judge 执行代码、运行测试、checker-includes、go-judge Dockerfile 和节点安装归属 [carits/oi-manager-judge](https://github.com/carits/oi-manager-judge)。主仓库不再包含 apps/judge；Web、Server、Prisma、Scheduler/Executor、WS Server、任务租约和测试数据事实继续由本仓库维护，不再额外拆分。

唯一协议源码为 packages/judge-protocol，发布为 @carits/oi-manager-judge-protocol。业务 Shared 仅重新导出该包的程序协议；独立 Judge 不依赖 Shared、Contracts、Prisma 或组织模型。主工作树 workspace 解析必须指向本树协议产物；独立 Judge 使用精确发布版本与锁文件，不能读取另一工作树的 Shared。

注册强制携带 judgeId、judgeVersion、protocolVersion、capabilities、languages。协议版本范围和执行能力不满足时，WS 返回 JUDGE_PROTOCOL_INCOMPATIBLE 并关闭连接；节点不加入注册表，不能启动消费。任务与结果的 JudgeRun/JudgeAttempt、fencing token、IO adapter 和租约语义保持原样，拆仓不改变 ACM/OI 评分。

TESTDATA_DIR 只表示本节点可访问的授权目录；测试槽、对象与业务数据事实仍由主平台管理。正式同机部署保留 `legacy_local` 和原数据。开发分支的 `replicated` 使用独立 Judge 持久 CAS，不建立第二套业务版本库，启用条件与发布证据见部署手册。

协议或任务语义变化先提升协议包版本、验证两端再发布；不兼容旧节点不做静默降级。独立节点构建/回滚与主平台构建/回滚分别进行；变更协议接受范围时需要协调两端切换。详见 [部署手册](../operations/DEPLOYMENT.md#judge-独立发布)。

## Dataset Manifest 与节点放置

协议源码包版本为 `2.0.0`，WebSocket 协议版本为 `2`，主平台接受范围为 `1–2`。原六项基础能力保留；`dataset_replication_v1` 为可选能力，不要求 v1 节点声明。兼容注册不等于允许 v1 节点执行 replicated 任务：此模式需协议 v2、复制能力及本节点 READY。

Canonical manifest 的身份为 `(problemId, slot, manifestHash)`，`slot` 仅 STABLE/EVOLVING。固定字段包括 schemaVersion、graphHash、judgeConfigHash、files、objectCount、totalBytes；文件仅含 logicalName、objectSha256、size、role，role 只允许 input/output。白名单重建剔除额外字段，文件按逻辑名稳定排序，`manifestHash` 不包含自身；SHA-256 为 64 位十六进制，大小为非负安全整数，同名、绝对路径、路径穿越与文件/目录冲突均拒绝。objectCount 与 totalBytes 按唯一对象 digest 计数，同 digest 大小不一致拒绝。Manifest hash 标识内容，不替代业务 fence 或租约。

`dataset_sync_plan/status` 负责异步同步与校验状态；`dataset_inventory_request/inventory` 在重连时对账；`dataset_replica_report/control` 报告缺失/损坏及控制 activate/stale。主平台校验报告所属节点与身份、进度和新鲜度，不能只凭数据库残留 READY 派发任务。控制消息只控制缓存引用，不改变业务槽或 fencing token。

节点 HTTP 控制面仅 `GET /api/judge/datasets/current`，由 `apps/server/src/modules/judge/transport/judge-dataset.routes.ts` 固定机器路由承载。它使用 `Authorization: Bearer <JUDGE_TOKEN>` 与 `X-OI-Judge-ID`，校验服务密钥和节点授权，不接受用户 JWT，不供浏览器调用；这是浏览器/业务 Bearer 禁令的唯一机器控制面例外，不能推广为目录级或用户鉴权兼容入口。管理员基础设施查询仍走既有用户会话与管理员授权，不能使用机器凭据替代。响应、错误与规划副作用见 [API 参考](../reference/api/README.md)。

现有 `ProblemTestSetReplica` 表承担 dataset placement 记录，不因概念调整机械全仓改名，也不表示全节点都应存完整题库。默认同步规划只选择一个符合槽授权与可用性要求的目标，已有放置记录用于对账和修复；扩容或额外副本须显式规划。比赛预检默认每题至少一个符合比赛资格的可用 READY，不要求所有节点 READY。

Judge/Hack/Candidate/Quality 四类数据任务携带 `datasetManifestHash` 与 `datasetSlot`；replicated 模式 `testdataPath` 为空，执行只读取本地已验证对象，禁止在任务执行时下载补齐。领取前按当前节点过滤 READY，再在锁内复核；无 READY 保持 QUEUED，不创建执行 attempt、不消费候选额度或改变基准，也不先获取 Reader 再以基础设施失败计次。Quality promotion 使用捕获的 immutable manifest，不猜当前槽 hash；题目领域的捕获与幂等规则见 [PROBLEMS_AND_OJ.md](modules/PROBLEMS_AND_OJ.md#replicated-辅助任务与捕获)。

Manifest 只传测例。Checker、Interactor 和 Manager 由 `portableProblemConfig` 从任务选定的物化槽读取安全 basename 文件（单文件上限 1 MiB），转换成 `code + language` 源码快照并删除 `file`。题目设置中的 `user_extra_files` 保存文件名列表。物化测试槽时复制同题的 UTF-8 辅助文件，replicated 任务从选定槽捕获文件名和内容。本地数据模式支持评测节点从任务选定的数据目录读取该列表。普通 ACM 和 OI 评测在执行提交时将辅助文件与输入一起交给沙箱。列表只接受普通文件，所有文件合计最多 1 MiB。测试输入、答案、评测程序文件、运行产物和提交输入输出文件的名称不能充当辅助文件。Promotion 必须读取 capture 的目录，不能引用 current。程序快照检查、编译、节点 testlib 头文件与其他依赖仍是独立前置条件；数据 READY 不能冒充整个题目可执行。

主平台拥有 placement 规划、Reader/Writer、调度、租约与结果持久化；独立 Judge 拥有对象同步、SHA-256 校验、持久 CAS、运行时消费、节点遥测和缓存 GC。监控、运行审计与事故取证的部署职责见部署手册。该能力不修改历史结果，不调用 Judge 自动重评历史提交。

## 组织 V3 关联说明（2026-10-22）

组织创建、成员审批、教练归属和工作台聚合不改动 Judge Runtime、提交结果或测试数据版本语义。提交查询在组织场景仍由活动与成员授权边界过滤，JudgeRun 和历史结果保持原有事实来源；组织 V3 不增加按组织复制的评测链路。

## 单机数据流式上传首次归属

single_home_local 的受认证、题目管理权限校验后的流式上传，在接收首个数据字节前为没有 Home 的题目持久化唯一归属。首次归属按内部 `Problem.id` 分配，偶数选择阿里 Judge，奇数选择腾讯 Judge。外部平台题号用于展示和检索。题目级锁保护并发首次请求，已有归属直接复用。

先保存评测配置的题目可以首次上传，条件是该题无归属、无文件或对象、无测试点和副本，且已有的 ACM 数据槽明确记录零对象、零字节，没有测试点、子任务或组，当前也没有读取或更新任务。已有数据、发现存量物理目录或槽位数据状态不明时，先完成归属盘点。固定节点暂停接收新题、未连接、停用、排空、心跳过期或未配置 relay 时，首次上传仍由节点准入规则拒绝。

## BOE 只读准入复核（2026-10-25）

当前库 178 道题、92 条 Home、96 条放置、86 道未分配，不能继续引用旧 1359 数值代表现状。物理核验 156 清单和 2068 个去重对象全部通过，但唯一节点的卷标识、容量上报和运行身份仍不足以证明严格准入；没有导入记录或启用严格模式。数据库资源编号进入物理清单核验前规范为十进制文本。完整证据与差距见[全面质量审计](../archive/history/development/FULL_QUALITY_AUDIT_20261025.md)。

## 市场交付与有界对象读取

数据市场通过短期交付窗口和对象引用固定一次清单，复用底层内容寻址对象，不保留全量历史副本或长期占用数据槽 Reader。对象读取在开始前和流处理中响应取消，超时及已取消请求不会继续创建无消费者的读取任务；数据大小、摘要、授权和窗口有效性仍分别校验。该路径不改变 Judge 评分或数据放置准入，生命周期与上限见[文件存储](FILE_STORAGE.md)及[贡献经济](CARITS_AND_CONTRIBUTION.md)。

## 上传与评测反馈

每次批量上传使用独立暂存目录，清单通过后再移交操作目录，重复请求不得清理已接收的批次。兼容上传入口复用相同的接收流程。评测配置收到排队结果后按任务号核对，等待期间禁止重复保存。提交记录刷新失败时同时展示旧数据、错误及重试入口。

## 管理员评测机追踪

管理员通过 /admin/judges 或 /platform-admin/judges 查询节点。心跳、接单资格和固定归属数据独立判断。占用与实际并发只取同一连接的任务消费者，其他任务单列。节点在其他服务进程时并发可能未知。轻量状态读取队列、库存聚合、当前任务、最近结果和拒绝事件，分页明细按需加载。连接对端不代替登记地址，登记表与节点独立凭据必须逐一对应；此处的主机身份表示登记凭据持有者，不能证明物理设备不可复制。配置轮换时撤销旧凭据并重建连接。

领取在同一事务中核对在线会话、进程和登记身份，按物理尝试写入快照。既有调度状态的 RUNNING 不证明已经执行。确认进度和回传依赖当前会话、任务、尝试和围栏校验。重试沿用同一轮，重测显示独立轮次。历史 IP 不回填；清单摘要变化不能单独说明失败原因。只投影测试点序号和结果。普通列表和详情保持原有权限及字段边界。

## 独立快照预检

协议制品 3.0.10 新增可选能力 program_verification_fixtures_v1，保持原有传输版本范围。仅 judge_program_verification 的 compile 和 preflight 可不带数据 Home。单归属严格评测机需声明该能力并核验执行卷和会话，旧机仅取归属任务。固定本地模式的旧客户端已允许此类消息省略 Home。领取事务在 homeIdentity 记录 scope=program-fixtures、judgeId、hostId、connectionId、processBootId，仅用于服务端会话绑定，不伪造归属。校验租约、进度、回传时按任务类型核验，新连接不可接管旧执行结果。开关 true 可强制恢复按题分配。先升级支持此能力的运行端，确认后逐节点观察验证成功率和接单超时。管理员数据的时间相关性需要结合服务日志确认。

数据同步控制接口与 WebSocket 使用同一份节点凭据登记，HTTP 的 X-OI-Judge-ID 必须与该节点凭据匹配，之后核验在线同步权限。

### 后台全量重测的数据版本

管理员全量重测覆盖已结束的公开本地练习、作业和训练提交，排除比赛和私人练习。作业和训练按原数据槽当前发布的版本申请读锁，训练槽缺失时沿用现有稳定槽回退规则。入队后按新运行绑定的数据和配置评测，保留原提交的文件输入输出约定。提交和活动上的原始版本、旧运行及其判定继续保留。当前成绩取新运行，普通提交和比赛的版本校验保持生效。全量任务分段入队，各段在同一批次累计进度。
