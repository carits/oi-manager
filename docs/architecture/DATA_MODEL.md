---
status: current
audience: development
last_verified: 2026-11-17
source_of_truth: apps/server/prisma/schema.prisma, docs/architecture/generated/ARCHITECTURE_INVENTORY.md
---

# 数据模型

## Carits 题号

`Problem.problemId` 保持文本。Carits 在所有业务题库共用从 1000 开始的十进制编号，部分唯一索引覆盖全部 Carits 行。外部来源维持各自的题号。发号事务递增 `carits_sequence.nextId`，触发器设置内部标记 `pending`。插入匹配的题目时核销，未落题不能提交，失败随事务回滚。禁止改号、重置序列和跨 Carits 来源改写。

版本迁移 `20261230160000_guard_carits_problem_numbers` 对已归档私有训练夹具核对时间、题号集合摘要及活动、题单、提交引用。任一不符时停止。保留原行、资产、数字主键及原所有者 ID，将命中行隔离到 `legacy:training-fixture`，解除个人额度关联。这个内部标记不提供业务入口。核对备份恢复升级与空库初始化结构签名，并复查序列高水位和个人使用量。回退数据依赖变更前的已验证备份，不重排业务题号。

编号修复留下的 `ProblemJudgeProgramVersion_problemId_backup_20261113` 由版本迁移 `20261230170000_archive_legacy_judge_program_backup` 移入 `oi_manager_maintenance`。迁移核对表身份和目标，使用原表转移保留全部编号映射。该表供运维恢复使用，业务模型及空库和恢复库的 `public` 结构签名按同一范围校验。

## 建题回执和教学活动留存

ProblemDraftReceipt 以账号和请求 UUID 为联合主键，同事务记录建题请求摘要和题目 ID。ActivityEvaluationSnapshot 按活动类型、引用 ID 和题目 ID 保存固定评测元数据、语言、内容及文件 ID。作业引用 ID 是作业题行，训练为阶段，比赛为比赛 ID。受管文件删除前检查快照引用。新表均不回填或迁移旧题。


## 跨库题目身份与任务

个人库的库键包含账号 ID。外部题号在库内唯一，活动、评测和历史记录继续使用持久的内部 ID。源题、隔离目标题及转移任务通过数据库外键关联。转移事件的任务 ID 和版本组合唯一。每个操作者的客户端请求 ID 唯一；同一来源同时最多有一笔未结束的 MOVE。

个人存储核算对同一账号串行。接收目标预占的字节数写在隔离目标题上，实际资产逐步替代预占。取消时释放尚未使用的额度，已写入资产按真实占用核算。已提交任务与完成清理的取消任务解除冻结对象引用，再交给内容存储的延迟回收流程。


## 本地文件删除意图（2026-11-17）

FileDeletionJob 持久保存 fileId 唯一的 SOFT/HARD 删除意图、固定源身份及摘要、回收站名称、PENDING/SUCCEEDED 状态、次数、错误码与重试时间。它不外键依赖 File，硬删除业务记录后仍保留恢复凭据。迁移仅增表和索引，不改写存量文件。生命周期见[文件存储](FILE_STORAGE.md)。

## 平台资格和收录冻结资产

`PlatformProblemQualificationRecord` 以 problem/revision 唯一保存追加历史，触发器禁止 UPDATE/DELETE；`PlatformProblemQualification.historyId` 指向当前记录。题面、评测配置、槽身份和程序依赖触发失效，发布事务仍重新计算完整身份，不仅依赖触发器状态。

`ProblemSemanticVerification` 固定平台 Writer 或独立 Hack 验证的输入摘要、源码和报告，结果必须绑定领取 Judge、会话/Home、fencingToken 和执行租约。Writer 证明按 writerId 唯一；独立 Hack 证明按题目和输入摘要部分唯一；Reader 防止验证期间双槽被换走。生成候选点的交叉 STD 结果保存在 `ProblemDataGenerationCase.evidence`。

`PlatformAdmissionCandidate` 按 admissionId 唯一，targetProblemId 唯一，保存不可修改的 frozenSnapshot/snapshotHash 和可恢复的 progress/lease。`PlatformProblemAdmission` 同源题只能有一个进行中的申请，审核 revision/status CAS 与审计在同一事务；历史申请无完整冻结资产时明确要求重新提交，不合成假复制记录。

## 比赛与训练资料

`ContestMaterial`、`TrainingSessionMaterial` 分别关联所属比赛/训练和独占 File，使用数字主键、requestKey 唯一约束以及撤下时间。比赛资料可保留 legacyResourceId 唯一映射，升级不删除原 ContestResource。资料使用私有文件，活动归属、操作者和审计由服务端写入；撤下不物理删除文件。正式迁移 `20261027090000_activity_materials` 对未绑定题目的普通比赛资源校验文件、上传账号、唯一归属和私有存储，任何无法映射的记录都中止整笔事务。训练内容快照、提交、评测和排名不改写。

## 运维上报目标

`OpsReportingTarget` 以 `(environment, nodeId)` 作为复合主键，保存 OI-manager 期望下发给对应 `oi-manager-agent` 的上报地址、修订号和应用回执。Token 只保存 AES-256-GCM 密文、随机 IV、认证标签和密钥版本，明文不进入 API 响应、审计 metadata 或 Agent 配置；超级管理员通过运维上报配置接口修改地址或轮换 Token，同步器以 revision CAS 和回执推进 `pending/applied/apply_failed/agent_offline` 状态。主机 Agent 的配置文件不是事实来源，受控同步器使用临时文件、fsync、原子替换和失败回滚，确保地址与 Token 不会交叉更新。正式迁移 `20261114120000_ops_reporting_targets` 只新增配置表和状态索引，不改已有 Agent 文件；首次同步由受保护 bootstrap 接口导入现有配置。

## 比赛题目输入输出配置

`ContestProblem.submissionIo` 是可空 JSON，仅保存比赛管理者设置的 `inputFilename / outputFilename`。正式迁移 `20261026210000_contest_problem_submission_io` 只追加该列，不回填旧比赛、不修改历史提交和评测。仅 OI 比赛的新提交使用该配置；普通练习、训练、作业及非 OI 比赛的新提交固定标准输入输出。原有 Submission 和 JudgeRun 的文件名及 IO 版本继续保留，重试和重评沿用原快照。旧比赛空值只有在原槽位摘要仍完全匹配时才可解析默认值，不能用当前题库猜测。管理权限、赛前锁定与描述展示规则见[比赛领域](modules/CONTESTS.md)。

## 聊天双重容量

`ChatStoragePolicy` 仅有主键为 1 的一条配置，保存全站/发送者正文字节上限与 revision；默认 100 MiB/10 MiB，数据库约束单人不超过全站且范围为 1 KiB～1 GiB。正式迁移 `20261026150000_chat_storage_policy` 只建配置、幂等墓碑与最旧消息扫描索引，不在迁移 SQL 删除消息。删除由受控聊天服务在发送、配置变更和 Worker 维护事务内执行。`ChatMessageTombstone` 使用会话、发送者和客户端消息键的复合主键，不保存正文，防止已清理消息被重试复活。
容量回收不删除会话/成员，不复用历史序号；举报外键置空时独立证据快照保留。配置变更和清理数量/字节复用 `PlatformAuditLog`，不把私信复制进审计。具体清理和授权规则统一见 [私信域](DIRECT_CHAT.md#双重容量上限)。


## 标签教学设置与依据审计

标签来源枚举增加 `TEACHER_SET`，评价动作增加 `SET/REMOVED`，由正式迁移 `20261025162000_context_teaching_settings` 追加，不重写已有候选。教学设置仅属题单条目或训练阶段，审核人为空。自动标签依赖原文摘要和生成评价确认归属，失效追加评价而不删除关联；程序审核只接受待审核状态的单次条件更新，不增加测试数据副本或历史版本模型。

三类组织的公共公告使用 `Organization.announcement`。正式迁移已将学校公告回填并移除 `School.announcement`；当前 Prisma Schema 与隔离库 seed 必须保持这一边界，生成 Client 后核验空库初始化和存量备份升级，不能保留已删除字段的客户端投影。

当前数据库为 PostgreSQL，Prisma Schema 是模型和关系的唯一事实源。模型数量由架构门禁自动统计，不在手写文档中固定；完整逐模型清单见[自动生成的架构清单](generated/ARCHITECTURE_INVENTORY.md)。新增或删除模型后必须重新生成清单，并同步本页与[数据库参考](../reference/DATABASE_SCHEMA.md)中的领域说明。

## 组织成员、学员与教练归属

`OrganizationMembership` 是账号在组织中的稳定成员关系；学员和教师资料分别挂在成员关系上。`OrganizationLearnerCoachAssignment` 只表达某个组织内学员与教练的当前或历史归属，支持一个主教练和多个协作教练，主教练投影仍保存在学员资料中用于快速读取。归属变更使用组织—学员事务锁和版本号，结束原因及操作者写入审计。

批量导入只匹配已存在的平台账号，先返回逐行预览，再在事务中创建成员和资料；未知账号必须走邀请，不按姓名合并、不重置密码。学员归档只改变原 Membership 与资料状态，恢复时复用同一成员关系，不删除历史教练归属。

## 组织成员、学员与教练归属

`OrganizationMembership` 是账号在组织中的稳定成员关系；学员和教师资料分别挂在成员关系上。`OrganizationLearnerCoachAssignment` 只表达某个组织内学员与教练的当前或历史归属，支持一个主教练和多个协作教练，主教练投影仍保存在学员资料中用于快速读取。归属变更使用组织—学员事务锁和版本号，结束原因及操作者写入审计。

批量导入只匹配已存在的平台账号，先返回逐行预览，再在事务中创建成员和资料；未知账号必须走邀请，不按姓名合并、不重置密码。学员归档只改变原 Membership 与资料状态，恢复时复用同一成员关系，不删除历史教练归属。

## 组织品牌与文件引用

`OrganizationBranding` 以 `organizationId` 作为一对一主键，保存当前专属入口标识、头像/横向 LOGO/可选横向横幅的 `File` 引用、显示模式、启用状态和并发版本。分享地址只保存当前标识；修改后旧地址立即失效，也不保留别名记录。根路径保留词及其他学校当前标识不可占用。历史组织由新增迁移建立空素材记录，页面按学校名称回退；新建学校必须在创建事务中把一个属于操作者的头像草稿和至少一个横向 LOGO/横幅草稿绑定给组织。`OrganizationCreationApplication` 保存 avatarFileId、logoFileId 和可选 bannerFileId 以跨越审核周期；拒绝或撤销后文件标记删除。品牌文件与申请文件均用外键避免意外失联，禁止以图片地址作为数据身份。

## 组织注册与账号安全

OrganizationRegistrationInvitation 独立于站内 OrganizationInvitation：记录哈希邀请码、签发身份、授权角色及核销状态，不作为正式成员身份。AuthCaptchaChallenge 保存一次性挑战摘要，AuthRateBucket 聚合跨实例限流，AccountRecoveryCode 保存一次性恢复码摘要。平台审计不得写入验证码、密码或恢复码原文。四张表已有版本化开发迁移，正式环境尚未执行。

## 领域聚合

### 活动作业与训练的可见性配置

`Assignment.problemIdVisible` 与 `Assignment.solutionReleasePolicy` 保存作业题目来源和题解的开放策略，`includeAdminInRanking` 保存管理员是否进入作业排名。`TrainingSession` 保存训练默认值，`TrainingSessionRound` 的同名可空字段表示阶段级覆盖；为空时继承训练默认值。创建、编辑和阶段设置均通过带权限与 revision 校验的业务接口写入，学生读取时由服务端按当前状态解析有效值，管理端保留完整配置。

| 领域 | 聚合根与关键事实 |
|---|---|
| 账号与组织 | `User`、`Organization`、`School`、`OrganizationMembership`、成员资料、加入/邀请/创建申请与审计 |
| 授权 | `OrganizationMembershipRole`、`OrganizationMembershipCapability`；旧 `memberRole` 在迁移期仅作为资料身份和兼容输入 |
| 团队与教学 | `Team`、`Assignment`、`TrainingSession` 及其题目、名单、进度、提示、反馈和事件 |
| 比赛运行与 Rating | `Contest/ContestProblem` 是比赛元数据、生命周期、提交身份、Rating 身份、终结状态、发现与跨域查询的唯一规范入口；参赛者、提交、榜单和结算均直接关联 Contest，Training 不再承载比赛业务事实 |
| 题目与评测资产 | `Problem`、`ProblemTestSetSlot`、Reader/Writer 屏障、Test Graph、测试点、Blob、Judge Program、Validator/Feature/Classifier |
| Candidate 与贡献经济 | Candidate、生成任务、Wrong Corpus、Selector、Evaluation Budget、Contribution、Carits 和 Credits 账本 |
| 提交与 Judge | `Submission` 保存提交意图与正常远程提交标识；本地执行结果唯一来自 `JudgeRun`，物理执行来自 `JudgeAttempt` |
| 知识与题解 | Solution 投稿/审核/相似度，以及 Blog 文章、不可变版本、引用、系列、标签和社区互动 |
| 私信 | 好友、拉黑、会话、单调消息序号、持久事件、举报证据和版本化表情包 |
| 文件、AI 与运维 | 内容寻址 Blob/File、AI Token 账本、迁移和平台审计事实 |

`OjPlatformConfig` 由唯一的平台代码直接标识，不再保存无业务用途的独立字符串 ID；外部 OJ 题号仍保留其原始字符串格式。

`OrganizationMembershipRole` 和 `OrganizationMembershipCapability` 不再保存独立代理 ID，分别以
`(membershipId, roleKey)` 和 `(membershipId, capabilityKey)` 为复合主键。成员、岗位和能力的业务语义不变；
这项迁移已在备份恢复的隔离库演练，尚未切换正式库。全库数字主键收敛仍在独立分支进行，不得将此局部清理视为整体切换完成。

`OrganizationContributionAttribution` 是贡献事件的一对一归因，直接使用 `contributionId` 作为主键；
不再生成无独立业务意义的归因 ID。这个调整仅收敛身份，不改贡献认定和奖励金额。

`ContestRatingConfig` 与比赛一对一，直接使用 `contestId` 作为主键，原 Rating 配置和修订版本保持不变。

全库数字主键硬切使用仅供离线迁移审计的 `ResourceIdMigrationMap`，以 `(modelName, oldId)`
为复合主键，并要求 `(modelName, newId)` 唯一。映射表不参与线上路由解析；旧字符串 URL 仍按硬切规则返回 410。
当前只有结构在独立分支和隔离库演练，完整映射与正式切换尚未完成。

迁移审计对未受 Prisma 外键约束的 `*Id` 和 JSON 字段单独统计，不能据字段名批量数字化。隔离恢复库目前有 54 个非空无外键 ID 字段和 19 个非空 JSON 字段需要逐项分类；`ProblemTestSetReader.ownerId` 的大量 `QUALITY_SNAPSHOT` 值由每次捕获生成的临时 UUID 构成，属于租约持有者标识，不映射到资源主键。`Problem.problemId` 与外部 OJ 原题号继续保留字符串；`Submission.problemInternalId` 则需跟随内部题目主键迁移。此分类仅用于制定完整切换规则，不表示数据已转换。

`LoginLog.id` 是首个按旧新映射完成隔离演练的数字资源主键：历史记录按映射保留，
新日志由 PostgreSQL 序列分配编号。其他资源与生产库尚未转换。
`LoginLog.userId` 虽未受外键约束，也属于内部 `User.id` 引用。独立隔离演练已将
1,894 条日志中的 1,789 个非空引用按映射转为数字，重复执行幂等；逐行对账确认
其余审计字段未改变。正式迁移仍需将这一转换纳入整体切换与回滚，不得只依赖受约束列清单。
`UserStatusLog.operatorId` 与 `targetId` 同样改为数字引用；当前隔离库该表为 0 行，
三列合并演练与逐行校验通过，但尚无非空状态日志样本。正式切换前应在隔离库补充
含旧用户 ID 的样本并验证映射失败会回滚，不能把空表通过视为历史数据验收。
`School.currentPrincipalMembershipId` 与 `OrganizationStudentProfile.headTeacherMembershipId`
也属于未受外键约束的成员引用。隔离库中分别有 4,903 和 97 个非空值，均唯一映射到
`OrganizationMembership` 数字主键；事务转换、逐行对账和幂等重跑通过。对账同时纳入这两张表
此前已转换的 `organizationId`、`membershipId` 等字段，不把既有数字化误报为内容丢失。
负责人与主教练的应用读写、请求契约和正式迁移仍未收口。

`School` 是 `Organization(type=school)` 的一对一资料。隔离库中 4,943 所学校与 4,943 个组织
完全对应，`School.id` 没有入站外键；独立事务演练保留旧新映射后，将 `School.id` 改为
`Organization.id` 共享数字主键，并将关系约束改为禁止级联删除。4,943 行逐字段对账、
重复执行及创建学校后主动回滚的真实 Prisma 流程均通过。平台学校管理、历史链接、
其他应用调用与正式 Prisma 迁移尚未完成，不能单独发布这一 Schema。

`Contest` 的数据层硬切已在独立克隆库预演，未纳入正式迁移：使用原 `publicId` 作为数字主键，
同时转换 16 个入站外键及无外键的 Rating 重建起点，并沿用编号序列。逐表校验器对比旧新映射后的
18 张表、3,205 行；比赛应用契约与数字路由已在开发分支调整，但其他资源主键仍未整体切换，
不能以此局部结果部署新版服务。

`Problem` 的数据库层也已在独立克隆库预演：118 个旧新映射覆盖全部题目，递归转换 49 张表的
50 列并恢复 45 条受影响外键；独立校验器比较 51 张表、280,921 行的转换前后内容摘要，
并确认全部 388 条外键定义不变。`EvaluationCreditLedgerEntry.metadata.problemId` 的 4 条
历史引用也按映射演练转换；该表有不可变触发器，演练仅在同一受控事务内核验原启用状态、
暂时停用、转换这一个 JSON 路径并重新启用，校验器对比全部触发器状态及整行内容摘要。
正式迁移仍须保留审计快照并重复此核验，不得将触发器例外开放给业务更新。
它尚不包含应用、Judge 协议、其他 JSON/历史链接和文件路径切换，
不是正式 Prisma 迁移或可发布的题目数字主键。

更大范围的隔离库批量演练已覆盖 112 个已分类为数字代理主键的模型、333,621 条主记录；
只读预检沿 366 条受影响外键确定 477 列的所属映射，没有缺失映射、列类型冲突或一列多主冲突。
事务化演练转换了 181 张表，独立校验器对比 403,206 行的完整内容摘要，并确认
全部 388 条外键、24 个用户触发器和 112 个新序列保持预期状态。
这一批仅证明受约束数据层可迁移；`Contest` 仍由单独的数字主键演练覆盖，
其他共享/复合主键去重、无外键字段、多态引用、JSON、路径、Judge 协议及应用代码仍未整体切换。
不得将本演练库或部分 Prisma Schema 用于服务发布。

独立集成分支 `codex/numeric-id-schema-integration` 已按上述 477 列映射机械更新 Prisma Schema：
112 个主键改为 `Int @default(autoincrement())`，受约束引用同步改为 `Int`；
Prisma 格式化与 Schema 校验通过。生成新 Client 后，Server 类型检查仍暴露大量旧字符串 ID
假设，涉及创建时手填 UUID、权限上下文、路由及 Judge 协议。此分支是不可部署的中间状态，
必须完成应用/协议改造、正式迁移、隔离复验和回滚演练后才能并回发布分支。
当前仅登录与组织鉴权边界的部分类型和响应契约开始按数字 ID 收敛；教师档案仍是
字符串主键，不能因账户/成员关系数字化而推断它已迁移。Server 类型检查仍有数千项
未收口错误，前端和 Judge 协议也未完成，不能以局部契约测试通过代替发布验收。
用户资料与平台用户管理已改为只接受规范数字账号 ID；旧字符串链接返回 410，
非法数字返回 400，创建平台管理员由数据库分配 ID。此处仅有纯路由参数测试，
完整权限、读写和页面流程仍待总集成验证。

只读 JSON 审计扫描了 19 个非空 JSON 字段、923 行，精确命中 11 处旧资源 ID 路径。
除上述额度流水外，还包括聊天事件、训练事件、题目程序版本/验证审计及贴纸导入报告等；
这些分别归属用户、阶段、程序版本、BlobObject 等资源，须随对应资源迁移，不可统一替换为题目 ID。
扫描仅覆盖完整字符串和 URL 片段，不证明自由文本或编码后的 ID 不存在。

无外键字段的精确匹配审计发现，`TeamOperationLog.teamId` 有 4 条历史记录未匹配到现存
`Team` 映射；这些记录必须先确认历史归属或明确保留为不可解析的历史快照，不得填入默认团队。
`File.ownerId`、`BlobReference.ownerId` 等多态属主需按类型逐类处理，不能将整列直接改为整数。

## Judge 执行能力报告

JudgeNode.executionProfile 为可空 JSON，仅保存当前认证会话测量到的沙箱执行能力。
它与 capacityReportedAt、reportedConnectionId、reportedProcessBootId 一起使用；注册和缺测量报告清空，
不从管理员 effectiveJudgeSlots 或宿主机总内存推断。追加迁移
20261009123000_judge_execution_profile 已在专用隔离库演练；尚未执行线上迁移。
它不是用户成绩、预算或跨节点迁移事实。

## Judge 执行归属快照

JudgeAttempt、ProblemHackAttempt、ProblemDataGenerationJob、CandidateEvaluationRun 和
ProblemJudgeProgramVerificationJob 增加可空 homeIdentity；
QualityEvaluationJob 使用 verificationHomeIdentity。它们记录一次执行实际领取时的五项身份，
不替代题目的唯一 ProblemJudgeHome，也不是客户端指定归属的入口。
数据库校验 JSON 字段完整性和正整数 epoch；观察模式未绑定执行仍为空，不伪造 Home。

追加迁移 20261009121500_judge_task_home_identity 定义执行身份字段与约束。
追加迁移 20261009122000_quality_slot_input_guard 修复质量任务输入不可变触发器：
使用实际 slot 和 graphHash，不再引用已经删除的 revisionId；输入快照和完成证据仍不可修改。
以上迁移目前只在独立测试库演练，尚未执行正式库迁移；历史迁移及其校验摘要不改。

六类执行模型新增 executionDeadlineAt，只属于已经领取的尝试，不使用排队时间或用户提交时间。
追加 20261009122500_judge_task_progress_lease 同时增加 Hack 的独立 fencingToken（唯一索引）和 leaseExpiresAt；
数据槽 baseFencingToken 不承担执行尝试身份。已有运行 Hack 仅回填原 15 分钟恢复边界，不改结果或消费事实。
每次新领取清空旧 deadline 后，由派发服务在当前 fence/Home/session 下设置不可续长的截止时间。
追加迁移 20261213233500_hack_attempt_request_id 为 ProblemHackAttempt 增加可空 requestId 与 `(userId, problemId, requestId)` 唯一索引，支持客户端提交幂等重放与未知结果按请求编号查询恢复。
续租只更新执行租约，不改墙钟上限；该迁移仍只用于隔离演练。

## 身份与授权

```mermaid
erDiagram
  User ||--o{ OrganizationMembership : joins
  Organization ||--o{ OrganizationMembership : contains
  Organization ||--o| School : profiles
  OrganizationMembership ||--o{ OrganizationMembershipRole : has
  OrganizationMembership ||--o{ OrganizationMembershipCapability : grants
  OrganizationMembership ||--o| OrganizationStudentProfile : student_profile
  OrganizationMembership ||--o| OrganizationTeacherProfile : teacher_profile
```

账号的全局角色与组织成员身份分离。学生、教师和负责人是组织关系，不修改普通账号的全局 `User.role`。`User.sessionVersion` 仅负责撤销旧 JWT，不表示组织或设备身份。`OrganizationMembership.memberRole` 只决定学生/教师资料类型；授权唯一读取规范化 RoleAssignment 与显式 CapabilityGrant。所有成员写入口在同一事务同步基础 RoleAssignment，生产对账缺失与未知角色均为 0。

## 题目双槽与活动

```mermaid
flowchart LR
  Problem --> Stable[STABLE current slot]
  Problem --> Evolving[EVOLVING current slot, optional]
  Stable --> Reader[Reader barrier]
  Evolving --> Reader
  Writer[Queued writer] --> Stable
  Writer --> Evolving
  Stable --> Contest[Contest long-lived reader]
  Evolving --> Training[Training per-submission reader]
  Stable --> Assignment[Assignment per-submission reader]
```

- 每题最多只有 Stable 与 Evolving 两套当前数据；普通题只建 Stable，支持 Hack/贡献的题才建 Evolving。不存在 TestSet 历史版本和 revisionId。
- 槽关系复用内容寻址 `TestdataObject`。`TestdataFile` 在带 SHA-256 时必须指向同题目的对象，并与对象保持相同字节大小；约束以延迟触发器保护新写入，历史 DB_ONLY 缺失对象行继续由对账流程处理。`legacy_local` Writer 先关闭 gate、等待已有 Reader；`replicated` 先完成目标 manifest 的 READY 条件再关闭 gate。原子替换与 fencing token 仍防止陈旧覆盖。
- Contest/Exam 在发布与运行期间长期持有 Stable Reader；其 Judge/Rejudge 完成后释放。Training 每次提交读取当时最新 Evolving（缺失时 Stable），Assignment 每次提交读取当时 Stable。
- Promotion 捕获当前 Evolving 到事务临时文件，验证通过后更新 Stable。临时副本不入业务模型、不形成第三版本，且不复制对象字节。
- Contest/ContestProblem 是比赛发现、跨领域查询和命令定位的唯一入口；Contest.publicId 承担数字路由。ContestProblem 保存实际 Stable 槽的 hash/fence/reader 身份。
- Submission 只保存提交意图和 Contest/ContestProblem 身份；JudgeRun/JudgeAttempt 保存执行结果与实际槽快照。

### Dataset placement

- `ProblemTestSetSlot.datasetManifestHash/datasetObjectCount/datasetTotalBytes` 描述当前槽的 canonical 数据集；旧模式允许为空，不从目录名推断身份。`ProblemTestSetWriter` 保存目标 `datasetManifestHash/datasetManifest`，增加 `REPLICATING` 阶段，旧槽在复制期间仍可读。
- `JudgeNode` 持久化 judgeId、启停、Stable/Evolving 授权、contestEligible、draining、连接身份、运行/协议版本、能力与 lastSeenAt；连接与授权均需在调度时复核。
- 现有 `ProblemTestSetReplica` 是 placement 记录，唯一键 `(judgeId, problemId, slot, manifestHash)`，记录 writerId、graphHash、预期/已校验对象数、字节进度、错误与心跳。状态为 PLANNED/SYNCING/VERIFYING/READY/STALE/FAILED/CORRUPTED/CANCELLED；READY 必须连同节点和报告新鲜度检查，不是永恒可读标志。
- 默认只规划一个选定目标；副本表不是全节点复制要求，也不是业务历史版本表。比赛默认每题一可用 READY。Manifest 与 CAS 可暂存待写入或 promotion 捕获内容，不增加第三个业务槽。
- Quality 的 immutable `inputSnapshot.testSet` 可保存 `datasetManifestHash` 与便携程序配置；promotion 按原捕获图、fence、配置和 manifest 验证，不猜当前槽。旧快照不改写、不补猜 hash，也不因新增字段改变 legacy 幂等指纹。

固定 Judge 测试数据还使用三个治理模型：`TestdataInventorySnapshot` 保存绑定当前
Home epoch、连接、进程启动和数据卷的完整物理库存，`TestdataInventoryEntry` 保存逐文件
大小、SHA-256 与角色，`TestdataOperation` 保存上传、替换、删除、导入和对账的幂等状态。
`ProblemJudgeHome.dataState=READY` 必须指向已核验的当前库存快照；旧 `dataStatus` 仅作为
展开迁移期间的兼容字段。库存不完整或身份过期时保持 PENDING/ERROR/STALE，不得伪造对象
或删除数据库记录。

Canonical 契约、任务领取与 Reader/Writer 屏障的唯一说明见 [Judge 与提交](JUDGE_AND_SUBMISSIONS.md#dataset-manifest-与节点放置)。正式迁移 `20261008183000_judge_dataset_replicas` 已执行，96 个槽完成元数据登记；原有提交与评测记录校验值不变。空库与存量库的不同安装路径见 [部署手册](../operations/DEPLOYMENT.md#数据库安装与历史迁移边界)。

数据库安装阻塞不能通过修改历史结构来掩盖：旧 baseline 的 empty bootstrap 曾在 `20260925` 迁移的 drop_constraint 阶段失败。Goodall 已使用仓库官方生成器创建新的不可变 `20261008_judge_dataset_v2` baseline，保留历史 migration、校验和与旧 baseline，`current.json` 仅切换 epoch 指针。2026-10-08 已核验严格空库 bootstrap 与真实备份恢复升级均 PASS，完整规范结构签名相同；实际计数、签名与日志依据见 [部署手册](../operations/DEPLOYMENT.md#数据库安装与历史迁移边界)。隔离安装路径与实际生产迁移分别记录；新 baseline 成功不解释为历史全链成功。

首个未发布候选的 empty bootstrap 曾失败：生成时使用的 bootstrap supplement 的 `BlogReference_target_shape_check` 引用了已删除的 `problemRevisionId/trainingId`。Goodall 已按 rehearsal 与现有正式 migration 的实际约束同步安装补充模板，不改历史 migration、旧 baseline 或业务接口。失败的未发布候选仅暂存 `.run`，不发布；正确候选重生成后已通过两条安装路径与完整规范结构签名核验。历史失败证据保留，安装通过不消除下述存量业务风险。

### 安装对齐与存量函数风险

Godel 核对失败候选的安装补充模板，确认还多出已退役 CHECK、4 个 trigger 与 2 个 function，缺少 5 个 CHECK、3 个 partial index 及一个现有孤立函数；其中 SolutionVersion 的 immutable function 沿用旧 Revision 字段，与已应用的 slot 迁移定义不一致。Goodall 已仅将 bootstrap 同步到已经应用的结构，不改历史 migration 或业务接口。孤立函数也纳入完整规范结构签名，本次核验未删减签名项绕过差异。

校准前最后三项严格签名差异为：`ContestInvitation.updatedAt` 的模板缺少存量已有的 `CURRENT_TIMESTAMP` 默认；`TrainingRoundLifecycle` 的 PAUSED/ENDED 顺序与存量不一致；`Contest_publicId_seq` 初装元数据为 int32、存量为 bigint。Goodall 已仅按存量校准 Schema 默认、枚举顺序和 bootstrap 序列元数据，不改变业务字段类型、题号规则、历史 migration 或签名脚本。序列元数据校准不等于修改 Contest.publicId 字段类型；校准后完整签名对比 PASS，随后已执行获准的正式迁移与同机部署；未改变现有业务字段或历史结果。

2026-10-08 的安装核验曾记录两个存量函数引用退役字段：数据商品证书守卫与质量任务输入守卫。质量任务已由追加迁移 `20261009122000_quality_slot_input_guard` 修正；数据商品在质量审计中真实复现严重事故暂停返回 500，新增迁移 `20261026045000_data_product_slot_binding_guard` 改用 `slot`、`graphHash`，不修改冻结的安装补充模板。保留全部既有不可变字段及错误码，不重写历史迁移、已发布 baseline 或原安装证据。

新商品守卫先在已核实的 `oi_manager_quality_20261025/test` 隔离库回归，2026-10-26 经用户授权完成官方空库安装与最新生产备份恢复升级双路径核验：两库均为 218 张表，完整结构签名同为 `28e0dcb555610b6674b30a49a0175bd7bf550634725970bcb451c860638c1682`。随后仅在 BOE 由自动部署脚本正式应用追加迁移，未修改历史迁移、冻结基线或业务数据；备份及运行身份见[发布状态](../STATUS.md#2026-10-26-boe-质量审计修复自动发布)。此结果不代表全仓测试、跨机复制或严格准入完成。

## Submission 与 Judge

### V3 单题归属与容量约束（开发中）

新增迁移 `20261009120000_judge_single_home_capacity` 是追加结构，不修改历史迁移或 baseline。
`ProblemJudgeHome(problemId, judgeId, homeEpoch)` 为唯一整题归属；Replica 的可空 epoch 只留给未导入的
V2 行。新归属一经登记，复合外键和延迟约束强制该题全部 placement 匹配 Home，不能用空 epoch 绕过；
归属身份不能自动变更，含未结算预留的 placement 不能被删除或换 token 掩盖空间占用。

`JudgeNode` 将管理员预算、槽位、预期卷与运行报告分离，接纳新题默认关闭。预期与实际卷 ID 均有唯一约束，
不能把同一数据盘接成两份容量。Replica 保存 HELD/SETTLING/RELEASED、峰值字节、会话、Quote 与结算身份；
资金账本不参与容量预留。完成回执与新 U/F 在同一短事务更新，序号和会话不允许回退。

追加 `20261009120500_judge_capacity_report_identity` 约束报告会话、启动身份、有效序号、READY 栅栏及结算 disposition。
追加 `20261009121000_writer_apply_identity` 保存 Writer 阶段时钟、下次检查时间、应用 operationId 和租约；
不猜测旧 APPLYING 记录身份。开发演练仅使用独立 `oi_manager_single_home_v3_test_20261008/e2e`；正式迁移已按用户授权执行，备份恢复和安装路径对账通过；九张历史表迁移前后摘要一致。
现有题、Submission、JudgeRun、数据目录均不自动改写。空库安装与备份升级双路径已通过，全任务路径仍须完成
后才可把 V3 标为已验收，不以新增表存在代替运行验证。

```mermaid
erDiagram
  Submission ||--o{ JudgeRun : owns
  Submission ||--o| JudgeRun : current
  JudgeRun ||--o{ JudgeAttempt : retries
  JudgeRun ||--o| JudgeAttempt : current
```

- 本地提交：`Submission` 保存代码、来源、作用域、实际槽/graphHash/fencingToken、IO 意图和 `currentJudgeRunId`。比赛只保存规范 `canonicalContestId/canonicalContestProblemId`；Training Engine 保存 training/stage problem 身份；Assignment 保存独立作业身份，三者不得互相借用外键。状态、分数、测试点与资源指标只读取 `JudgeRun`。
- 正常远程提交继续保存 `ojRemoteId` 并轮询外部结果；远端历史归档、源码回抓及 `submitMethod=archive` 已退役。
- `JudgeAttempt` 使用租约和 fencing token；终态 Attempt 不重新打开，基础设施重试创建新 Attempt，人工重测创建新 Run。
- 投影审计只比较 Run 与 Attempt，并强制本地提交均有 Run；不再要求本地 Run 回写 Submission 结果列。

#### 数据与并发约束

- 题目槽 Writer、训练/比赛结构、聊天会话、经济账本等高竞争写入使用数据库事务锁或 advisory lock，并通过 revision/CAS 防止丢失更新。
- `TrainingSession` 是长期训练容器，以 `currentRoundId` 指向当前唯一运行或暂停阶段。`TrainingSessionProblem` 是容器内稳定题目身份；`TrainingSessionGroup`、`TrainingRoundMember` 和 `TrainingRoundProblemAssignment` 均属于具体阶段，共同决定阶段内各组的成员与有效题集。Progress、Draft、ScoreEvent、Overlay 和 Submission 绑定稳定 SessionProblem，因此换组或题目暂时移出不会删除历史。
- 正式版本、账本分录、消息、审计、举报证据和发布版本均按追加或不可变方式保存。
- 用户控制的源码、压缩包、消息、AI 请求、Candidate 和 Judge 输出均有服务端硬上限；前端禁用状态不是安全边界。
- PostgreSQL `FOR UPDATE SKIP LOCKED` 用于队列领取；测试环境不得以 SQLite 代替并发语义。

## 训练容器与阶段关系

核心关系为 `TrainingSession → TrainingSessionProblem`，以及 `TrainingSession → TrainingSessionRound → TrainingSessionGroup / TrainingRoundMember / TrainingRoundProblemAssignment`。分组和成员安排属于具体阶段，不属于整场训练；`TrainingSessionParticipant` 只表示稳定参与资格。阶段生命周期、计时和结束原因只保存在 `TrainingSessionRound`，待执行阶段及其安排不会暴露给普通学员。

换组事实由 `TrainingSessionGroupChange` 记录；阶段启动后生成 `TrainingRoundProblemAccess`，用于保留学员已经合法获得的历史题目访问权。当前完整业务语义见[训练容器与阶段执行模型](modules/TRAININGS.md)。\n\n## 组织公共资料与类型专属资料


## 题目难度与不可变评价

增量迁移 `20261025223000_difficulty_basis_freshness` 只增加 Problem 与官方 ProblemStatement 内容变更守卫，不增加模型或复制测试数据。已确认题目的有效依据改变时，同事务转为 REVIEW_REQUIRED 并递增 difficultyRevision，保留 difficulty 和不可变评价；无关元数据与相同内容不触发。迁移不追溯改写旧评价，不伪造人工操作者，不修改提交或成绩。当前仅在独立质量测试库应用，生产状态以发布回执为准。

`Problem` 保留原 difficulty，并增加 difficultyStatus、difficultyRevision、difficultyLegacy、difficultyExternalRatings。正式迁移只保留旧值与来源，不自动确认任何 D 等级。`ProblemDifficultyStandard` 保存版本完整定义及发布证据；`ProblemDifficultyEvaluation` 保存操作者、理由、代表解法、内容基准、前后快照和幂等键。评价禁止修改或删除，已发布标准不可修改，题目与账号历史引用使用 RESTRICT。该迁移不写 Submission、JudgeRun、Rating 或教学成绩。发布前必须通过隔离库演练，生产迁移状态不能由源码存在推定。
Organization 保存跨类型公共资料（包括公告）；School、OrganizationInstitutionProfile、OrganizationCoachStudioProfile 保存各自专属字段。资料接口返回 organizationType 与判别联合 profile，避免用学校字段承载培训机构或工作室资料。学校历史公告迁移到 Organization.announcement，不再从 School.announcement 读取。\n
## 数据市场当前访问方式（第二批分支，待迁移演练）

`DataProductUpdatePolicy` 追加 `CURRENT_SLOT`，新商品默认该策略；旧 `SNAPSHOT`、`UPDATE_90D`、`LIFETIME_UPDATES` 作为历史承诺保持原值，不批量转换订单或权益。
迁移 `20261026120000_data_product_current_slot_policy` 只添加枚举值，下一条 `20261026120100_data_product_current_slot_default` 才更改默认值，避免 PostgreSQL 未提交枚举值使用错误。两条均不重写业务行、不删除旧标签、不修改不可变证书绑定。
须完成官方空库安装与生产备份恢复升级完整结构签名、历史商品及购买计数/摘要核对；目前仅有源码，不代表已迁移或上线。新售与历史保留的长期规则见[贡献与经济边界](CARITS_AND_CONTRIBUTION.md#新商品当前数据访问权第二批分支实现待验证)。

## 数据授权受益范围（第二批分支，待迁移演练）

`20261026121000_data_entitlement_beneficiary_slot` 从购买商品回填 `DataEntitlement.slot`，不新建历史测试数据或副本。迁移先锁定并核对完整购买归属、有效授权重复和范围；有异常立即回滚，不能自动删除重复权益或改写历史承诺。
有效 PERSONAL、ORGANIZATION、CONTEST 分别使用 `(problemId, slot, beneficiary)` 部分唯一索引，谓词包含类型与 `revokedAt IS NULL`；该约束无法用普通 Prisma `@@unique` 等价表达，SQL 迁移是唯一来源。购买/商品/受益范围绑定触发器阻止新增或修改时错配，撤销字段仍可合法更新。预检 SQL 为只读汇总，空历史结果不是非空回填证明。
当前只完成静态语法检查，未执行新迁移；正式发布仍须双路径完整结构签名、历史摘要与非空迁移拒绝/回滚验证。

## 数据交付窗口

DataDeliveryWindow保存经办人、授权、十五分钟有效期、带两分钟宽限的引用保留期及冻结清单；DataDeliveryObject以窗口和对象为联合主键，保存对象身份、摘要、长度及存储键的短期证据，并通过Restrict外键保护对象。窗口关联授权和用户，期满元数据清理通过窗口级联释放引用。两张表不复制文件、不作为历史TestSet版本，也不承载购买或奖励历史；生命周期及访问约束见[贡献经济](CARITS_AND_CONTRIBUTION.md#数据市场有期限一致性交付)和[文件存储](FILE_STORAGE.md#短期交付引用与有界读取)。


## 数据贡献 V2 结构（2026-10-31）

新增 `DataContributionWork`、`DataContributionFillState`、`DataContributionEvaluation`、`DataUploadBatch` 和 `DataDifficultySettlementAnchor`。这些表只追加贡献工作、容量、核验、来源和首次难度补偿事实，不复制测试集 Blob，不删除历史 Candidate、提交、成绩或购买权益。V2 事件通过 `ContributionEvent` 的 `sourceType=data_contribution_work` 关联，事件证据不可回写，难度补差另写幂等事件。

`DataProductPrice` 现在保留 `pricingVersion`、`validFrom`、`supersededAt`；新售只读取未过期的 `CURRENT_SLOT` 价格，历史固定快照/更新承诺的商品、购买和权益保留原值。追加迁移 `20261031090000_data_contribution_v2` 与 `20261031093000_data_market_pricing_v2` 必须通过统一生产脚本执行，禁止 `db push` 代替生产迁移。

## 节点会话与领取证据

版本迁移 20261231120000_judge_claim_trace 增加 JudgeNode 最近会话登记、JudgeConnectionEvent 连接事件、JudgeAttempt 可空的领取快照和首个有效进度、结果时间。地址与当前节点解耦，历史行保留空值。连接事件按节点和时间查看，拒绝事件不依赖已存在的节点。上线先执行增量迁移；应用回退保留新增字段、事件和历史数据。
