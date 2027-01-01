---
status: reference
audience: development, testing
last_verified: 2026-11-17
source_of_truth: apps/server/prisma/schema.prisma
---

# 数据库模型

`FileDeletionJob` 保存本地附件删除意图、固定文件身份、墓碑后重试状态及完成凭据，不随 File 硬删除而消失，详见[数据模型](../architecture/DATA_MODEL.md#本地文件删除意图2026-11-17)。

| 模型 | 职责与约束 |
| --- | --- |
| `FileDeletionJob` | fileId 唯一删除意图、固定文件摘要、回收站身份与可恢复状态 |

`ProblemTagAssignmentSource.TEACHER_SET` 与 `ProblemTagEvaluationDecision.SET/REMOVED` 表达教学设置及移除，不伪装独立审核；旧数据不批量批准。迁移、归属与审计语义见[数据模型](../architecture/DATA_MODEL.md#标签教学设置与依据审计)。

组织身份与档案唯一来源为组织成员关系、学生组织档案与教师组织档案。全局账号不再保存组织归属，旧学生、教师和管理员模型已删除。学校资料通过学校资料表关联学校组织；培训机构和教练工作室使用各自扩展资料。`User.sessionVersion` 是轻量会话撤销代数；密码变化或主动退出其他设备时递增，不建立可变 Session 表。

独立作业由 `Assignment`、`AssignmentProblem`、`AssignmentRecipient`、`AssignmentRecipientOverride`、`AssignmentProblemProgress`、`AssignmentCorrection`、`AssignmentFeedback`、`AssignmentScoreAdjustment`、`AssignmentGradeSnapshot` 和 `AssignmentEvent` 组成。作业题目只保存 canonical Problem；每次 `Submission/JudgeRun` 固定作业上下文和当时取得的 Stable 槽身份，旧 `Training(type=homework)` 只作为迁移来源保留。

联系人和私信域由 `ChatPrivacySetting`、`FriendRequest`、`Friendship`、`UserBlock`、`DirectConversation`、`DirectConversationMember`、`DirectMessage`、`ChatUserEvent`、`ChatReport`、`ChatMaintenanceCursor`、`ChatStickerPack`、`ChatSticker` 和 `ChatStickerImport` 组成。有序用户对和数据库约束保证唯一关系与会话；消息不可编辑，举报先保存独立证据快照，终态满一年后最小化证据并释放可清理消息引用。表情包版本和资源不可变，退役版本继续服务历史消息。

Dataset V2 新增 `JudgeNode` 与 `ProblemTestSetReplica`，后者沿用物理名称承载 placement，不要求全节点复制。正式迁移已执行，96 个槽登记元数据；正式保持 legacy_local，未创建复制放置记录。唯一模型语义见 [数据模型](../architecture/DATA_MODEL.md#dataset-placement)，调度与 canonical 契约见 [Judge 与提交](../architecture/JUDGE_AND_SUBMISSIONS.md#dataset-manifest-与节点放置)。

| 模型 | 说明 |
|---|---|
| `ContestMaterial` | 整场比赛的独立私有资料、说明、上传幂等键、撤下状态及旧资源映射 |
| `TrainingSessionMaterial` | 整场训练的独立私有资料；与阶段、分组和题目附件分离 |
| `DataDeliveryWindow` | 有期限的授权交付清单；十五分钟下载窗口及两分钟在途读取宽限，不是历史测试数据副本 |
| `DataDeliveryObject` | 窗口与不可变对象的联合引用及摘要、长度证据，期满释放，阻止在用对象被GC |
| `ProblemContributorGrant` | 题目范围贡献授权、预设和到期撤销状态 |
| `ProblemContributorGrantAuditLog` | 贡献授权创建、变更和撤销的不可变审计 |
| `ProblemJudgeProgramReview` | 程序版本独立审核、决定和意见 |
| `ProblemTagTaxonomy` | 六维标签体系版本、定义快照与管理历史 |
| `ProblemContributorGrant` | 指定题目的贡献预设、有效期、状态、归因及并发版本 |
| `ProblemContributorGrantAuditLog` | 贡献授权、修改、撤销的操作者和前后快照 |
| `ProblemJudgeProgramReview` | 程序版本的单次待审核决定及独立审核意见 |
| `ProblemTag` | 标签字典、目录关系及废弃/合并状态 |
| `ProblemTagAssignment` | 题目、题解和教学上下文中的候选或已通过关联 |
| `ProblemTagSource` | 原始外部标签、映射规则与导入证据 |
| `ProblemTagPrerequisite` | 与目录关系分离的 K 知识前置依赖 |
| `ProblemTagEvaluationRecord` | 不可变评价、前后快照与幂等请求记录 |
| `ChatPrivacySetting` | 账号级聊天发现隐私设置 |
| `ChatReport` | 举报、有限上下文证据与审核状态 |
| `ChatMaintenanceCursor` | 未读修复、消息 GC 和举报证据释放的持久扫描位置 |
| `ChatStoragePolicy` | 全站与发送者正文容量上限的唯一配置及并发版本；清理审计复用 PlatformAuditLog |
| `ChatMessageTombstone` | 容量删除后的最小消息幂等键，不保留正文；同键重试返回 410 |
| `ChatUserEvent` | 支持 SSE 补偿的七天持久事件 |
| `DirectConversation` | 有序用户对唯一的一对一会话 |
| `DirectConversationMember` | 用户侧已读、未读、归档和清空位置 |
| `DirectMessage` | 会话内有序、幂等且不可编辑的文字或平台表情消息 |
| `ChatStickerPack` | 版本化且可退役的平台表情包 |
| `ChatSticker` | 内容寻址的不可变动画/静态表情资源 |
| `ChatStickerImport` | 有时限、带检查报告哈希的表情包发布暂存记录 |
| `FriendRequest` | 可过期的联系申请状态机 |
| `Friendship` | 可移除和恢复的账号级联系人关系（内部兼容名称） |
| `UserBlock` | 方向性账号拉黑关系 |
| `AiUsageLog` | 以 Prisma schema 为准 |
| `AiTokenPool` | 平台唯一 DeepSeek Token 总池，保存可用、预占、已消费和 CAS 版本 |
| `AiTokenLedgerEntry` | 充值、预占、结算、释放和人工调整的幂等不可变流水 |
| `AiGenerationRequest` | Validator/翻译/格式化 AI 请求、父修复链、真实用量与编译结果 |
| `Assignment` | 独立作业聚合根，保存学校/团队范围、生命周期、版本化必做/选做/挑战计分策略和乐观锁 revision |
| `AssignmentMaterial` | 作业范围内的私有资料文件、说明、上传幂等键与撤下状态；下载按作业可见性和组织权限校验 |
| `AssignmentCorrection` | 教师布置的逐学生逐题订正事实及达标分数 |
| `AssignmentEvent` | 作业内单调、追加式审计事件 |
| `AssignmentFeedback` | 学生可见或教师内部的不可变作业反馈 |
| `AssignmentGradeSnapshot` | 截止、关闭、订正后或发布时的版本化成绩快照 |
| `AssignmentProblem` | 有序作业题目、评分目标；提交时动态取得 Stable/Judge 满分、作业满分、类别、权重和评分目标 |
| `AssignmentProblemProgress` | 收件人逐题的学习、时效、订正和分数投影，可由提交事实重建 |
| `AssignmentRecipient` | 发布时固定的学生名单和个人有效截止时间 |
| `AssignmentRecipientOverride` | 收件人的追加式延期、免交或状态覆盖事实 |
| `AssignmentScoreAdjustment` | 只能追加和冲正的人工调分流水 |
| `BlogPost` | 知识发布聚合根，保存作者、归属、状态和当前不可变版本指针 |
| `BlogPostDraft` | 可覆盖编辑的草稿，使用 revision 乐观锁并保存未发布引用与分类 |
| `BlogPostVersion` | 发布时生成的不可变 Markdown、可见范围、组织与分类快照 |
| `BlogReference` | 指向题目/测试版本、题解版本、榜单快照或 RatingChange 的不可变结构化引用 |
| `BlogSeries` | 个人或组织范围的可见系列，名称规范化唯一并使用 revision CAS |
| `BlogSeriesEntry` | 系列与文章的有序多对多关系 |
| `BlogTag` | 平台系统标签或作者命名空间内受控、规范化唯一的标签 |
| `BlogPostTag` | 当前文章与标签的反向查询索引；历史分类另固化于 BlogPostVersion |
| `BlogSubmissionSnapshot` | 提交作者显式创建的脱敏不可变快照；只保存安全摘要、可选源码和内容哈希，供 BlogReference 固定引用 |
| `BlogComment` | 已发布博客的一层评论/回复及可治理状态 |
| `BlogReaction` | 用户对博客的 LIKE/HELPFUL 幂等反应 |
| `BlogBookmark` | 用户账号级博客收藏 |
| `BlogReport` | 文章/评论举报、固化证据与治理结论 |
| `BlogFeature` | 可退役且带审计的社区精选事实 |
| `CaritsAccount` | 用户、组织或系统的 Carits 账户；余额与不可变分录同事务更新 |
| `ContestStandingEntry` | 最终榜单中带组织快照、并列组和 Rating 资格的参赛者事实 |
| `ContestStandingSnapshot` | 只以规范 `contestId` 归属比赛的版本化不可变最终排名输入 |
| `ContestRatingConfig` | 一场规范 Contest 唯一的冻结 Rating 策略；物理表沿用历史名称，但领域模型不再关联 Training |
| `RatingBatch` | 以规范 `contestId` 归属比赛和 RatingPool 的不可变结算/重放批次 |
| `CaritsLedgerEntry` | 交易内按账户聚合的双向分录；posted 后不得追加、修改或删除 |
| `CaritsTransaction` | 平衡的 Carits 交易、幂等业务引用、请求指纹及冲正关系；同键差异载荷必须拒绝 |
| `Contest` | 唯一比赛聚合；数字主键直接沿用原 `publicId`，不再保存第二份比赛编号；此 Schema 调整仅在开发分支及隔离库验证，尚未整体切换或部署 |
| `ContestParticipant` | 私有比赛的明确访问事实与 Rating 锁定事实；保存用户、访问来源/状态、组织快照、处置状态和首交时间，成员离开范围后历史访问不被反推删除 |
| `ContestInvitation` | 私有比赛邀请；保存受邀用户、邀请人、有效期和接受/拒绝/取消状态，接受后转为明确参赛访问事实 |
| `ContestProblem` | 比赛题目；固定 Canonical Problem、Stable Reader/hash/fence、序号、别名与内容快照，不关联 TrainingProblem |
| `ContestProblemScore` | 以 Prisma schema 为准 |
| `ContestRecord` | 活动记录；普通训练使用 `trainingId`，比赛使用 `canonicalContestId`，数据库约束每行只能归属一类活动 |
| `ContestResource` | 以 Prisma schema 为准 |
| `ContestResult` | 以 Prisma schema 为准 |
| `ContestUserProblemStatus` | 比赛用户题目状态；只保存必填的 Contest/ContestProblem 身份，不含旧 Training 整数键 |
| `ContributionEvent` | Candidate/Hack 正式晋升产生的版本化声誉事实及证据快照 |
| `ContributionRewardDelivery` | 贡献事件的 Carits 奖励投递，含租约、fencing、按毛发放统计的日预算、有界重试、入账与冲正引用 |
| `ContributionProject` | 以 Prisma schema 为准 |
| `File` | 以 Prisma schema 为准 |
| `JudgeAttempt` | 一次 JudgeRun 的物理执行尝试，保存状态、执行者、fencing token、租约、阶段结果与六段延迟；终态不可重新打开 |
| `JudgeNode` | judgeId 唯一的节点注册与授权事实；启停、Stable/Evolving 许可、比赛资格、drain、连接身份、运行/协议版本、能力及 lastSeenAt |
| `JudgeConnectionEvent` | 登记身份、关联会话的连接变更、拒绝原因及领取超时，按节点及发生时间索引 |
| `JudgeRun` | 一次逻辑评测运行，固定测试版本、配置哈希与提交级输入/输出文件 IO，并聚合可重试的 JudgeAttempt |
| `LoginLog` | 以 Prisma schema 为准 |
| `Milestone` | 以 Prisma schema 为准 |
| `OjAccount` | 以 Prisma schema 为准 |
| `OjFetchJob` | 以 Prisma schema 为准 |
| `OjPlatformConfig` | 以 Prisma schema 为准 |
| `OrganizationCoachStudioProfile` | 教练工作室组织的公开资料与治理状态 |
| `OrganizationInstitutionProfile` | 培训机构组织的教育与目录资料 |
| `OrganizationLearnerCoachAssignment` | 学员与主教练/协作教练的当前及历史归属、版本与审计依据 |
| `GuardianLink` | 经过确认的监护人与孩子关系、组织范围、状态和撤销审计 |
| `Organization` | 以 Prisma schema 为准 |
| `OrganizationContributionAttribution` | 以 Prisma schema 为准 |
| `OrganizationMembership` | 以 Prisma schema 为准 |
| `OrganizationMembershipRole` | 成员关系的规范化多角色分配；迁移期与旧 `memberRole` 双读 |
| `OrganizationMembershipCapability` | 成员关系的显式能力授予，授权策略按稳定 capability key 读取 |
| `OrganizationJoinApplication` | 用户主动加入学校的申请、审核结果及内外分离备注 |
| `OrganizationInvitation` | 学校向现有账号发送的独立邀请与响应状态 |
| `OrganizationAuditLog` | 加入策略、申请审批、邀请和成员恢复的持久化审计 |
| `OrganizationCreationApplication` | 普通账号申请创建组织，保存标准化名称、负责人资料、头像及横向 LOGO/横幅待审核文件与内外分离的审核说明 |
| `OrganizationBranding` | 学校一对一品牌资料，保存当前专属入口、头像、横向 LOGO 与并发版本 |
| `OrganizationRegistrationInvitation` | 学校个人一次性邀请码摘要、签发身份、授权角色和核销状态 |
| `AuthCaptchaChallenge` | 两分钟有效、浏览器上下文绑定、单次核销的验证码摘要 |
| `AuthRateBucket` | 跨实例共享的登录、注册、恢复与邀请码限流计数 |
| `AccountRecoveryCode` | 只展示一次、服务端只存摘要的账号恢复码 |
| `OrganizationStudentProfile` | 以 Prisma schema 为准 |
| `OrganizationTeacherProfile` | 以 Prisma schema 为准 |
| `PasswordResetLog` | 以 Prisma schema 为准 |
| `PlatformAuditLog` | 组织创建申请、审核和超管直接创建的平台级审计 |
| `PlatformProblemAccessGrant` | 平台题对组织的访问授权，同一题目和组织组合唯一，保存授权人、说明及时间 |
| `PlatformProblemQualification` | 最新平台资格状态及不可变历史引用；依赖变化置为 stale，发布时重验完整身份 |
| `PlatformProblemQualificationRecord` | 追加式资格历史，固定内容、图、清单、程序、Hack 执行证据；数据库拒绝修改和删除 |
| `ProblemSemanticVerification` | 平台 Writer 或独立 Hack 资格的持久化语义执行、快照摘要、会话栅栏、租约和报告 |
| `PlatformAdmissionCandidate` | 收录冻结资产、唯一独立目标、复制检查点与受租约保护的准备阶段 |
| `ProblemDraftReceipt` | 个人或平台建题请求回执，按操作者与请求 UUID 防止重试重复占用名额 |
| `ActivityEvaluationSnapshot` | 教学活动引用的版本、评测配置、文件摘要、可见题面和关联文件 |
| `PersonalLibraryUsage` | 个人题库逻辑字节占用及事务并发控制 |
| `ProblemAssetExportGrant` | 绑定权利依据、目标空间、版本与资产摘要的转移许可 |
| `ProblemTransfer` | 题目转移意向、审批版本、接收账号、目标、租约、进度和按申请人预占的暂存字节 |
| `ProblemTransferAsset` | 不可变源清单、内容摘要和交付回执 |
| `ProblemTransferBatch` | 批量申请的范围、所有者与确认状态 |
| `ProblemTransferBatchItem` | 每道题的预检、执行状态及对应单题任务 |
| `ProblemTransferEvent` | 每次转移状态变更的操作者与版本 |
| `PlatformProblemAdmission` | 校内题申请收录的平台候选流程；保存冻结快照、审核状态、资格结果和独立平台副本关联，不修改来源题库归属 |
| `OpsReportingTarget` | 按环境与节点保存运维 Agent 期望地址、加密 Token、修订号及应用回执；Token 明文不入库响应或审计 |
| `PersonalProfile` | 以 Prisma schema 为准 |
| `PrincipalTransferLog` | 以 Prisma schema 为准 |
| `Problem` | 以 Prisma schema 为准 |
| `ProblemAttachment` | 以 Prisma schema 为准 |
| `ProblemChecker` | Lemon SPJ 源码与头文件记录 |
| `ProblemHackAttempt` | 题目级 ACM/OI Hack 独立队列、Generator 协议、证明程序提交级文件 IO、前后 Verdict/分数、命中 Subtask 与落库状态 |
| `ProblemHackConfig` | 题目级 Hack 开关、STD、Validator、OI Classifier 和配置 revision |
| `ResourceIdMigrationMap` | 仅供受控离线 ID 迁移对账的旧新编号映射，不参与线上路由解析；目前只是开发分支和隔离演练能力 |
| `ProblemJudgeProgram` | 题目的逻辑 STD、Validator、Classifier 或命名 Generator 及当前版本指针 |
| `ProblemJudgeProgramVersion` | 不可变程序源码版本、哈希、语言、协议/模板、compiled/verified/active/retired 生命周期、预检报告、作者和 AI 来源 |
| `ProblemStandardCrossCheck` | 题目最多两个显式交叉校验 Standard 版本；按题目和顺序唯一，不能隐式替代主 Standard |
| `ProblemJudgeProgramDraft` | 题目管理员按程序类型保存、带乐观锁 revision 的服务端编辑草稿 |
| `ProblemJudgeProgramFixtureSet` | 不可变的结构化协议 Fixture 集合及内容哈希，可被程序版本和验证任务复用 |
| `ProblemJudgeProgramVerificationJob` | Judge 异步编译/预检任务，保存租约、fencing token、尝试次数、报告和终态错误 |
| `ProblemJudgeProgramAuditLog` | 程序创建、编译、预检、激活、退役等操作的题目级不可变审计 |
| `ProblemDataGenerationJob` | 独立数据生成队列、程序版本、基础 Evolving graph/fence、租约和写入结果 |
| `ProblemDataGenerationCase` | 一次参数/直接输入对应的候选测试点、逐阶段状态、内容对象与预览 |
| `TestcaseCandidate` | 已通过技术验证、等待或已经晋升的候选测试点；固定内容对象、基线槽/graph/fence、命中 Subtask、语义指纹、保护期与逐 Subtask 选择结果 |
| `WrongSolutionSample` | 私有历史/人工错误程序样本索引；执行指纹同时包含语言、源码和提交级 IO，源码访问仍遵守原提交权限 |
| `WrongBehaviorCluster` | 错误行为代表簇、权重、类别及 Evaluation/Holdout 分区 |
| `WrongCorpusRevision` | 一次不可变 Corpus 构建摘要与固定分层 |
| `BugCategory` | 管理员维护的错误类型与权重 |
| `CandidateEvaluationRun` | Candidate 的 L1/L2/Holdout 持久阶段；同一评估轮共享预算 ID，保存租约、fencing token、重试和真实资源用量 |
| `TestcaseMembershipRetirement` | 当前槽以高价值 Candidate 替换成员时的追加式审计；不复制 Blob |
| `CanonicalSelectionRun` | Selector 输入、输出、质量差值、状态和 Evolving graph |
| `ProblemCandidatePolicy` | 题目候选池、Top-K、正式点数、发布阈值与 observe/auto 策略 |
| `QualityEvaluationJob` | 固定 slot/graph、Corpus、规则、Feature、程序和 Checker 输入的异步 DQS 任务；租约/fencing/重试状态可变，固定输入由数据库触发器保护 |
| `TestSetQualitySnapshot` | slot/graph 级不可变 DQS 证书；保存六维评分、Evaluation/Holdout 分离覆盖、Confidence、Maturity、Critical Gate 和私有 evidence |
| `ProblemSolutionProfile` | 题目级版本化代表解配置；引用本题固定 graph 的本地终态提交，保存算法类别、复杂度、预期总分和 Subtask 分数区间，作为 OI Subtask Quality 的固定输入 |
| `ProblemQualityAssessment` | 内容版本级 PQS；自动评分/evidence 不可覆盖，平台质量审核员只能追加一次专家评分与审查证据 |
| `SolutionContribution` | 题解投稿聚合根，保存作者、组织归因、状态与当前不可变投稿 Revision |
| `SolutionContributionRevision` | 每次提交/重投冻结的题解内容、题面快照、来源授权和目标测试集 slot/graph |
| `SolutionVerification` | 题解代码针对固定测试集 slot/graph 的 Judge 技术验证结果 |
| `SolutionReview` | 审核人的不可变审核事实；冲突审核由投稿级锁和状态 CAS 串行化 |
| `SolutionSimilarityJob` | 当前投稿 Revision 的持久异步相似度任务，保存租约、fencing、有界重试和终态错误 |
| `SolutionContentFingerprint` | 正式题解或投稿 Revision 的版本化正文/代码 bottom-k 指纹，可按内容哈希复用计算 |
| `ProblemSolution` | 已发布题解稳定身份与当前版本指针 |
| `ProblemSolutionVersion` | 不可变发布版本，固化内容、验证、来源和发布时 visibilityPolicy |
| `DataProduct` | 固定 slot/graph 与质量快照的数据商品；服务端自动等级、更新策略、includes、卖方范围和停售状态 |
| `DataProductPrice` | 商品按 PERSONAL/ORGANIZATION/CONTEST 许可证生成的不可变服务端价格 |
| `DataContributionWork` | 按输入摘要去重的数据贡献工作、Stable 身份、价值分类和贡献事件关联 |
| `DataContributionFillState` | 按题目/范围记录首次 Judge 就绪、容量填满和最后结算身份 |
| `DataContributionEvaluation` | 增强/Hack 价值核验的不可变证据与结果 |
| `DataUploadBatch` | 上传来源、清单摘要、转售权声明和写入状态 |
| `DataDifficultySettlementAnchor` | 每题首次确认难度与补偿倍率锚点 |
| `DataPurchase` | UUID 幂等购买、固定价格/graph/质量证书与 Carits posted 交易关联 |
| `DataEntitlement` | 个人、组织或 `Training(type=contest)` 范围的授权根；身份字段不可变，可审计撤销 |
| `TestSetQualityIncident` | slot/graph 质量事故、确认/解决审计与修复 graph；Critical 驱动商品停售 |
| `EvaluationCreditAccount` | 用户或平台按日 Evaluation Credits 的可用、预占和消费账户 |
| `EvaluationCreditLedgerEntry` | Evaluation Credits 可用额度的不可变幂等流水；预占为负数，结算/释放记录未用额度退回 |
| `EvaluationCreditWallet` | 用户长期有效的已购 Evaluation Credits 可用、预占和消费投影 |
| `EvaluationCreditWalletEntry` | 已购额度的购买、预占、结算与释放流水 |
| `EvaluationCreditReservation` | 任务对免费账户、已购钱包和平台日预算的固定分配与跨日结算记录；主路径事务结算并由 Scheduler 对账恢复孤儿/终态遗留 |
| `ResourcePurchase` | 服务端固定套餐、Carits 交易和 Credits 钱包分录的幂等业务关联 |
| `ValidatorSpec` | Validator DSL AST、模板生成源码、编译/验证和激活状态 |
| `ProblemFeatureDefinition` | 题目 Feature 注册表和提取配置 |
| `ProblemSubtaskRule` | Feature 到 OI Subtask 的声明式规则 |
| `BlobObject` | 全局 SHA-256 内容对象、存储层级与延迟删除时间 |
| `BlobReference` | Blob 到 Candidate/TestSet 槽/程序等业务 owner 的权限引用 |
| `ProblemTestcase` | 规范化测试点；一份输入/答案可关联多个 Test Group |
| `ProblemSubtask` | OI 稳定数字 Subtask、满分和顺序 |
| `ProblemSubtaskDependency` | Subtask 有向无环依赖关系 |
| `ProblemTestGroup` | Subtask 的官方计分组或系统 Hack Gate |
| `ProblemTestcaseGroup` | Testcase 与 Test Group 多对多关系及点级限制/分值 |
| `TestdataObject` | 题目内以 SHA-256 寻址的不可变测试内容对象，可被 Stable/Evolving 及其他业务引用复用 |
| `ProblemJudgeHome` | 单题唯一 Judge、独立 homeEpoch；已通过追加 migration 上线，strict 未启用。约束与预留语义见[数据模型](../architecture/DATA_MODEL.md#v3-单题归属与容量约束开发中) |
| `TestdataInventorySnapshot` | 固定 Home 的不可变逐文件物理库存快照；绑定 Home epoch、连接、进程启动、数据卷与库存序号 |
| `TestdataInventoryEntry` | 库存快照中的文件名、角色、大小和 SHA-256 条目 |
| `TestdataOperation` | 测试数据上传、替换、删除、导入和对账的幂等操作状态与审计元数据；`slot` 为结构化的 Stable/Evolving 归属，按题目、操作类型、槽位和更新时间建立查询索引，旧 metadata 槽位已回填 |
| `ProblemDataStatusProjection` | 按题目和数据槽重建的评测状态投影；只用于列表/诊断查询，槽位、对象、库存和操作记录仍是事实来源 |
| `ProblemTestSetReplica` | 按 judgeId/problemId/slot/manifestHash 唯一的 placement；记录 Writer、状态、对象数/字节进度、错误与心跳；READY 需复核节点可用性与新鲜度 |
| `ProblemTestSetSlot` | 每题 Stable/Evolving 当前槽；Judge 投影、graph hash、fencing token、gate、物化路径及可空 datasetManifestHash、datasetObjectCount、datasetTotalBytes |
| `ProblemTestSetSlotCase` | ACM 槽当前有序输入/答案关系，引用 TestdataObject |
| `ProblemTestSetSlotSubtask` | OI 槽当前 Subtask |
| `ProblemTestSetSlotDependency` | 当前槽 Subtask 依赖 |
| `ProblemTestSetSlotGroup` | 当前槽 Official Group/Hack Gate |
| `ProblemTestSetSlotGroupCase` | 当前槽 Group 与内容对象/Testcase 的关系 |
| `ProblemTestSetReader` | `(problem, slot)` 当前 Reader 租约；Judge、Contest、Training 等持有 |
| `ProblemTestSetWriter` | writer-priority 排队写入、fencing、staging 与终态审计；replicated 增加目标 manifest 和 REPLICATING 阶段，READY 后才 drain |
| `ProblemTestSetPromotionJob` | 捕获 Evolving graph/fence 的 Promotion 验证任务；临时副本不入模型 |
| `ProblemList` | 可复用题目集合根 |
| `ProblemListEntry` | 题单中的 canonical Problem 条目 |
| `ProblemListSection` | 题单章节与顺序 |
| `ProblemListShare` | 题单分享关系 |
| `ProblemNote` | 用户私有题目笔记 |
| `ProblemStatement` | 题目官方题面 |
| `RatingAccount` | 用户在 Rating Pool 中的当前投影 |
| `RatingChange` | 比赛结算产生的不可变 Rating 变化 |
| `RatingPool` | Rating 赛制与作用域池 |
| `RatingRebuildJob` | Rating 重放/重建任务 |
| `RejudgeBatch` | 批量重测任务与状态 |
| `School` | 学校组织资料 |
| `SchoolProblemList` | 学校与题单关联 |
| `SolutionSimilarityCheck` | 题解投稿 Revision 的正文/代码相似度风险提示、来源声明和审核匹配证据 |
| `Submission` | 不可变用户提交意图；以 `workspaceScope + organizationId` 固化个人/具体校园归属，以提交级 IO 固化 stdin/stdout 或文件名，并通过 `currentJudgeRunId` 指向当前逻辑评测；比赛提交只使用 Contest/ContestProblem 身份，执行结果只存于 JudgeRun/JudgeAttempt |
| `Team` | 以 Prisma schema 为准 |
| `TeamJoinRequest` | 以 Prisma schema 为准 |
| `TeamMember` | 以 Prisma schema 为准 |
| `TeamMemberExternalAccount` | 以 Prisma schema 为准 |
| `TeamMemberImportBatch` | 以 Prisma schema 为准 |
| `TeamMemberImportItem` | 以 Prisma schema 为准 |
| `TeamOperationLog` | 以 Prisma schema 为准 |
| `TeamProblemList` | 以 Prisma schema 为准 |
| `TestdataFile` | 以 Prisma schema 为准 |
| `TrainingSession` | 持久训练容器；只保存范围、标题、创建人、当前阶段指针与并发 revision，不保存全局赛制、总时长或结束/归档生命周期 |
| `TrainingSessionProblem` | Session 内稳定题目身份；同一 sessionId + problemId 唯一，阶段删题与重加不改变历史身份 |
| `TrainingSessionRound` | 有序训练阶段；生命周期为 PENDING/RUNNING/PAUSED/ENDED，独立保存时限、累计有效运行时间和结束原因 |
| `TrainingSessionGroup` | 阶段内分组；绑定 roundId，并独立保存该组 OI/IOI/ACM 赛制 |
| `TrainingRoundMember` | 阶段内的学员分组安排；连接稳定 Participant 或尚未接受邀请的用户，并保存确认状态 |
| `TrainingRoundProblemAssignment` | Stage × Group × SessionProblem 的当前有效题集、组内别名与顺序 |
| `TrainingRoundProblemAccess` | 阶段开始后向学员授予的不可变题目访问事实；用于历史题面、草稿、提交和进度恢复 |
| `TrainingInvitation` | 训练邀请；保存受邀用户、邀请人、有效期和响应状态，接受后生成稳定 Participant 访问事实 |
| `TrainingSessionGroupChange` | 学员在指定阶段跨组调整的审计记录，保存来源组、目标组、原因和操作人 |
| `TrainingSessionParticipant` | 训练容器内稳定参训资格；保存访问来源/状态、当前题目、心跳和有效活跃时间，不承担当前阶段分组 |
| `TrainingSessionProblemProgress` | Participant × SessionProblem 的稳定进度，换阶段、换组或题目暂时移出均不删除 |
| `TrainingSessionCommand` | 带训练单调序号的阶段与课堂控制命令审计 |
| `TrainingSessionOverlay` | 面向全员、分组或用户的运行期聚焦覆盖 |
| `TrainingSessionProblemDraft` | Participant × SessionProblem 稳定代码草稿 |
| `TrainingSessionScoreEvent` | 训练提交产生的幂等分数事件 |
| `TrainingSessionEvent` | SSE 补偿使用的训练单调持久事件 |
| `ContestRatingConfig` | 比赛开始前可配置、开始或首交时冻结的 Contest Rating 规则快照 |
| `User` | 全局账号、密码摘要、状态与会话撤销代数；不保存学校身份 |
| `UserProblemContent` | 用户独立题面版本与兼容题解；题面按名称软删除并使用 private/public 可见性 |
| `UserNotification` | 以 Prisma schema 为准 |
| `UserPlatformBinding` | 以 Prisma schema 为准 |
| `UserStatusLog` | 以 Prisma schema 为准 |
| `carits_sequence` | 以 Prisma schema 为准 |

## 训练阶段容器表约束

`TrainingSession` 是可长期追加阶段的容器，不拥有赛制、总时间或可结束状态。`TrainingSessionRound` 是唯一运行生命周期边界；服务层保证一个 Session 同时至多一个 `RUNNING` 或 `PAUSED` 阶段，`currentRoundId` 只能指向本 Session 的活动阶段。

`TrainingSessionProblem` 通过 `sessionId + problemId` 唯一约束保证稳定题目身份。`TrainingRoundProblemAssignment` 通过阶段、分组、稳定题目建立唯一分配，并以 `active` 与 `orderIndex` 表示该组当前题集；组级 `format` 决定 OI、IOI 或 ACM 排名语义。

`TrainingSessionParticipant` 只表达训练资格，`TrainingRoundMember` 表达具体阶段的分组安排。阶段开始时生成 `TrainingRoundProblemAccess` 不可变授权，后续移题、换组或结束阶段不得删除该历史事实。Progress、Draft、ScoreEvent、Overlay 与 Submission 均引用稳定 SessionProblem，而不引用可变的题目分配行。\n\n## 组织公告字段


## 统一题目难度

| 模型 | 职责与约束 |
| --- | --- |
| `ProblemDifficultyStandard` | 难度版本、完整定义快照及校准发布证据；已发布后不可修改 |
| `ProblemDifficultyEvaluation` | 难度建议、确认、复核和独立校准的追加记录；关联题目、账号、标准，禁止更新删除 |

Problem 新增状态、编辑版本、历史原值与外部来源快照。difficultyStatus + difficulty 联合索引服务于分页前筛选；CONFIRMED 仅允许 D0–D14。迁移不自动为历史难度确认等级。
Organization.announcement 是学校、培训机构和教练工作室共用的公告字段。学校专属的 School.announcement 已退役，迁移时按组织编号回填到公共字段；类型专属资料仍保留在三类资料模型中。\n
