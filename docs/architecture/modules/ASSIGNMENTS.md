---
status: current
audience: development, testing, operations
last_verified: 2026-09-20
source_of_truth: apps/server/src/modules/assignment, apps/server/prisma/schema.prisma, apps/web/src/components/assignment
---

# 独立作业领域

## 边界

作业只由 `Assignment` 聚合承载，不创建或读取 `Training(type=homework)`。历史 Training 作业行仅作为不再参与运行时查询的归档数据保留，不改历史评测结果。

所有产品写入通道均进入该聚合：作业工作台直接创建、题单“创建作业草稿”和已结束活动的“创建补题作业”都创建 `DRAFT Assignment` ，但不固定 TestSet 版本。旧 `publish-homework` 路由与团队训练 `type=homework` 特判均已删除，不再维护旧协议或专用错误码。

题单入口可以按章节创建草稿，并显式把选中条目映射为既有必做、选做、挑战类别；类别、required 和 orderIndex 同步生成，来源章节、别名与备注进入现有 settings。此操作不发布作业、不创建名单、不创建测试数据；选做加分与挑战加分仍由教师在工作台确认原评分策略。越界和重复题目在事务前拒绝，事务内缺少正式数据时整体回滚。

```text
Assignment
├─ AssignmentProblem → canonical Problem；提交时动态读取 Stable
├─ AssignmentRecipient → OrganizationMembership/User
│  ├─ AssignmentRecipientOverride
│  └─ AssignmentProblemProgress
├─ AssignmentCorrection / AssignmentFeedback
├─ AssignmentScoreAdjustment / AssignmentGradeSnapshot
└─ append-only AssignmentEvent
```

作业题目、名单、评分策略、迟交策略、订正策略和题解开放策略属于作业领域；比赛榜单、教练阶段和课堂 Overlay 不复用到作业。题面与题解仍走现有内容快照体系，测试数据由每次提交开始时取得的 Stable Reader 决定。

## 生命周期与冻结

状态机为：

```text
DRAFT → SCHEDULED → OPEN → OVERDUE → CLOSED → REVIEWING
                                                ↓
                                  RELEASED → ARCHIVED
```

`DRAFT/SCHEDULED/OPEN/OVERDUE` 允许按规则取消。后台单例调度器只负责按时间推进，手工关闭、进入批改、发布成绩和归档均使用显式状态接口。

- DRAFT 使用 `statusRevision` 乐观锁和作业级 PostgreSQL advisory transaction lock。
- 题目加入时只保存 canonical Problem 和作业评分配置；提交时动态取得该题当前 Stable。
- 发布在一个 Serializable 事务内生成动态名单快照、校验结构、创建进度行并改变状态。
- 学生端只有在 `publishAt` 到达后才可发现和读取已发布作业；管理者在发布前可预览，服务端列表、详情和 Workspace 使用同一可见性判断。
- 发布后题目清单与名单冻结；Stable 更新受正在运行的 Judge Reader 阻挡，更新完成后的后续作业提交自然使用新 Stable。
- 所有评分、订正、反馈与状态动作写入追加式事件；调分只能追加和冲正，不能覆盖历史事实。

## 名单和权限

作业必须属于一个有效学校，可选地限制到该校团队。学校负责人可管理全校作业；普通教师只管理本人创建的学校作业或自己是 owner/admin 的团队作业。学生只能看到自己已被快照到且非 DRAFT 的作业。超级管理员可审计，平台管理员不获得校园作业管理权。

`SNAPSHOT` 名单在草稿中显式保存；`DYNAMIC` 在发布事务中从当时的学校或团队有效学生生成一次快照。发布后不会因成员后来停用、转班或离校而重写历史收件人。

## 提交与成绩事实

作业提交使用 `submitScope=assignment`，并把 `assignmentId`、`assignmentProblemId`、`assignmentRecipientId`、阶段（原始/迟交/订正）、实际 TestSet 槽/fencingToken/graphHash、Judge 投影哈希和提交级文件 IO 同时写入 `Submission` 与首个 `JudgeRun`。评测完成后 `syncAssignmentSubmission()` 在收件人/题目锁下从全部终态提交重建进度，因此重复结果通知不会增加尝试次数或漂移最佳成绩。

迟交是否允许及扣分由作业快照决定。订正任务、可见/内部反馈、人工调分和冲正均为独立不可变事实。关闭和发布成绩时生成带版本号的 `AssignmentGradeSnapshot`；历史提交和快照不自动重测。

成绩使用版本化的 V2 语义。每道题先按提交实际使用的 Stable Judge 满分把评测分数等比例映射到作业题目满分，再按题目权重计算必做题基础分；`OPTIONAL` 只在 `BONUS/BEST_N` 策略下计入选做加分，`CHALLENGE` 只在 `EXTRA_CREDIT` 下计入挑战加分，两者均不进入必做题分母。成绩快照同时保存基础、选做、挑战和人工调分证据。发布检查要求至少一道必做题，并检查计分策略与题目类别相符。

订正任务固定 `requiredScore`；只有本次订正创建后的终态提交达到该目标才可转为 `CORRECTED`。收件人完成状态要求所有必做题均存在进度且满足完成策略，不能因为部分必做题尚未产生进度行而提前完成；使用 `LATEST` 等可回退策略时，后续结果不再满足条件会恢复为进行中。

关闭、逾期与进入批改时，服务端按作业配置的 `correctionPolicy` 自动扫描 `BELOW_TARGET / NON_AC / ALL_INCOMPLETE`，幂等创建订正任务和事件；重复调度不会重复生成。管理者可通过带版本 CAS 和必填原因的人工完成接口覆盖单个进度，覆盖事实保存在进度和事件中；后续 Judge 同步不得清除人工完成标记，只有新的显式管理动作可以改变它。

## API 与 Web

主要接口为 `/api/assignments`，以及 `/:id` 下的 `workspace`、`problems`、`roster`、`validate`、`publish`、`submit`、`progress`、`corrections`、`feedback`、`score-adjustments`、`progress/:progressId/manual-completion` 和状态转换接口。题单通过 `POST /api/problem-lists/:id/create-assignment` 创建草稿；活动补题兼容路由仍使用 `POST /api/contests/:id/create-makeup-homework`，但返回的也是 Assignment 身份。

组织端 `/org/:organizationId/homeworks` 使用独立作业列表。列表按进行中、草稿、已结束和全部由服务端分组筛选、计数并分页；学生默认进入进行中，当前无任务时可显式进入历史作业。教师在草稿工作台分别保存发布时间、开放/截止/关闭时间、评分策略、题目清单和学生名单，运行发布检查后冻结；每道题可显式配置类别、作业满分、目标分、权重和完成策略。学生在同一路径查看题目并提交；发布后教师看到服务端成绩矩阵。所有写接口都重新执行资源级权限、状态和 TestSet 槽校验，前端隐藏按钮不是授权边界。

草稿使用单页独立保存：基本信息、题目、学生名单分别提交，保留可展开的高级设置，不恢复步骤向导。发布检查和最终发布拒绝仍有本地修改的状态，避免界面与发布事务读取的数据不一致。

表单使用浏览器当地时间并标明时区；创建、编辑网络边界统一传输 ISO UTC 时间点，服务端拒绝没有明确时区的时间字符串。已有数据库时间不平移；关闭时间可等于截止时间，截止必须晚于开放。

`COMPLETED` 与 `EXEMPT` 共用必做要求满足判定；学生下一步不再推荐免做题。“实际完成”和“免做”分别统计，不把免做伪装为完成题数或未完成任务。

管理进度接口带查询参数时返回服务端分页的学生×题目矩阵、状态计数和显式 `NOT_STARTED` 单元格；无参数调用继续返回旧摘要。题目筛选同时限定服务端收件人集合和矩阵题目列，而不是只筛学生后仍展示全题矩阵。布置订正始终提交当前输入框的实际 `requiredScore`；从题目单元格进入时以该题配置目标分初始化。MANUAL 完成必须存在首次提交，确认与撤销均携带 `manualCompletionVersion` 和原因。
进度矩阵中的收件人、用户与作业题目 ID 使用数字资源 ID；进度记录 ID 仍是独立字符串身份。前端比较、筛选和表格键必须区分两者，不能把数字 ID 当作旧字符串身份。

## 历史迁移

运维人员在服务器运行 Assignment 离线迁移任务：

1. 只读审计固定旧 homework、成员关系、题目、参与者、进度和提交的规范化报告哈希；
2. 缺学校、创建人身份、有效学生、题目或可用 Stable 数据 的记录进入阻断报告，不猜测迁移；
3. 应用阶段使用 advisory lock 和 Serializable 事务，按 `legacyTrainingId` 幂等创建作业；
4. 旧 `Training`、活动题目、提交、成绩和排行榜保持不变，提交只补充 Assignment 上下文；
5. 迁移验证完成后 Web 切到新域，旧写入口再单独退役。

隔离升级测试必须用当前生产 Baseline Epoch 加后续 migration 执行，不得在生产库试跑。全新安装从 `current.json` 指向的不可变 `20260913_v2_lf` Snapshot 启动，Assignment 约束已进入该 Snapshot；后续变更仍必须使用真实增量 migration，不能通过重建 Baseline 跳过。

## 题目就绪与 Stable 数据身份

作业保存题目和发布前均执行完整就绪检查。保存时记录 Stable 数据的 fencing token、图摘要和清单摘要；发布事务内再次读取并比较，若正式数据发生变化则返回“需要重新检查”，不得自动替换数据或回退旧数据。题单转作业不创建缺失测试槽位。

教师端可通过 `GET /api/assignments/:id/progress/export?format=csv` 导出 UTF-8 BOM 中文进度表，导出受组织权限校验且不包含内部 ID、哈希和原始异常。

## 题目难度元数据

作业题目只投影已确认的平台难度，不用旧三档或外部 Rating 自动换算。仅调整元数据读取，不改题目顺序、发布预检、学生范围、提交与成绩。

## 学习待办与深链

个人主页只聚合本人已发布分配和未过期订正；完成常规作业不等于订正已经解决。旧首页作业查询复用 `listAssignments` 的管理/分配/发布时间校验，未入团队但被实际分配的学员仍可看到作业，普通团队成员不会因此获得未分配作业。

作业链接的 `problem` 参数表示当前作业中的 AssignmentProblem 编号。学生工作台只在已获授权的作业快照中查找并打开该题；未知参数不打开其他题目，不转到个人练习。评测继续走原作业提交接口，个人提交不能改变作业进度。状态推进、发布检查、发布和取消失败保留页面并显示提示；成功不再同时弹出失败提示。学生选择器使用文本选项身份，数字用户编号在草稿入口显式转换，避免已保存名单显示为未选择。

已完成常规作业的收件人仅能提交当前题目的有效订正，不因此重新开放常规提交。已过期、已完成或已免除的订正不允许重开提交；名单被移除或免做仍拒绝。工作台按当前本人名单、有效时间和状态展示入口；客户端只控制展示，服务端重新检查订正、作业状态和原始三项归属。

个人练习提交没有作业、作业题目或收件人上下文，即使评测结果正确也不计作业进度。业务回归可注入 JudgeRun 终态验证幂等进度，但必须与真实沙箱执行证据分开记录。

## 教师矩阵补救

教师可以按低于目标等原有条件筛选，明确勾选当前页学生，再选择“布置原题订正”或“创建巩固草稿”。选择范围最多 100 人；切换筛选、页码或作业版本清空选择，首次加载和失败不会回退为旧筛选数据，刷新期间禁止写入。失败展示局部重试，不冒充空名单。

- `POST /api/assignments/:id/corrections/batch`：传入明确收件人、原题、目标分、说明、可选截止时间、版本和请求键；复用单人订正写入。按输入顺序逐项返回创建或已有未完成任务，已有目标和意见不被覆盖；任一越界、失效成员或分数非法时整批回滚。
- `POST /api/assignments/:id/consolidation-draft`：沿用来源组织及团队的创建权限，重新校验所选学生当前有效身份及团队关系，创建带明确快照名单的 `DRAFT Assignment`。不复制旧题、进度、成绩和提交，不自动发布；进入原草稿工作台后由教师选择新题、完成就绪检查并发布。空题草稿不能通过发布检查。
- 两入口使用短事务和现有作业锁；等锁后再次校验管理权限及来源版本。操作摘要、结果和请求键追加到原 AssignmentEvent，重放同一请求返回原回执；同键不同参数或并发序列化冲突返回 409，不重复写入。已有回执仍须通过当前管理权限才能读取。
- 不新增补救任务模型或数据库表，不重写来源作业的评分和冻结名单。来源已取消时拒绝两类新操作；归档只可用于新草稿来源，不再布置原题订正。
