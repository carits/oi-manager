---
status: current
audience: development, operations
last_verified: 2026-12-06
source_of_truth: package.json, scripts/deploy-production.sh, deploy/systemd, docker-compose.yml, Prisma schema, production health checks, release records and deployment evidence
---

## 2026-12-06 数据生成任务恢复与 Judge 中继适配（已部署 BOE）

- 提交 `38397c87d935047f575ba94c56146dad160990c2` 已推送 `main`，通过 `pnpm deploy:production --cleanup` 发布到 BOE。
- 发布目录为 `/opt/oi-manager/releases/main-38397c87d935-20261206115147`，回执为 `/var/lib/oi-manager-runtime/deployments/20261206115147.json`；备份为 `/data/backups/oi-manager/automatic/oi_manager_20261206_115148.dump`。API 活动槽为 3302，API readiness/database ready，Web health ok，API Router、Web、Worker、Executor 和 Judge 数据中继均 active。
- Judge 数据中继 unit 已按 BOE 显式运行用户、Node 路径和环境文件渲染，13003/13004 仅监听回环地址；未带令牌请求均返回 401。测试数据只读检查仍报告 28 个历史对象缺失，但无阻断项，未在发布中修改业务数据。

## 2026-11-17 全面审查确定缺陷整改（已部署 BOE，历史资产及跨机恢复未验收）

- 应用提交 `6d6fc7d7132e948f0519b034e46d543c4253b0d6` 已推送 main，并由统一自动发布入口于 20:32:27（UTC+8）上线；九项确定缺陷已修复，覆盖贡献事实与等待事务、市场交付预检、组织隔离、课堂请求竞态和附件持久删除任务。学生组织首页统一学习任务投影，保留结束作业订正入口；市场明确平台资源费用去向。
- Server 定向回归覆盖 54 个不同用例，Web 17/17；Contracts/Server/Web 构建通过。官方 baseline 空库与正式备份隔离升级均通过，243 张表结构签名一致。未等待 CI；隔离夹具不作为真实物理 Judge 或浏览器验收。
- 发布目录 `/opt/oi-manager/releases/main-6d6fc7d7132e-20261117202616`，回执 `/var/lib/oi-manager-runtime/deployments/20261117202616.json`。API 3303、Web 运行身份一致，readiness/database ready，API、Router、Web、Worker、Executor、Judge 均 active。
- 仍有明确外部缺口：95 个有效附件中 12 个物理文件缺失，三个旧存储目录没有摘要匹配的可恢复副本；既有测试数据核验另报 28 个缺失对象索引。本机尚无资源备份 timer/快照证据，不能声称历史资产或持续资源备份已完整。当前仅确认一个物理宿主，双物理机故障矩阵仍未验收；其余大文件整体拆分为后续架构工作。详见[执行记录](archive/history/development/FULL_REVIEW_20261117.md)。

## 2026-10-31 数据贡献与数据市场 V2（已合并并部署 BOE）

- 主线工作区新增 V2 数据贡献事实模型、按摘要去重/容量状态/Stable 身份校验、首次确认难度补偿锚点、当前数据访问权价格版本字段及三条数据贡献接口；事件证据不可回写，管理导入不产生伪造个人奖励，数据贡献不自动发放 Carits。
- `pnpm --filter contracts build`、`pnpm --filter server build`、Prisma validate/generate 和隔离 PostgreSQL 策略回归 6/6 通过；BOE 使用 `pnpm deploy:production --cleanup` 发布提交 `90dabc1d58d2342f669d74925879d478e009fbb4`，release `/opt/oi-manager/releases/main-90dabc1d58d2-20261031100131`。两条 V2 迁移已应用，readiness HTTP 200/ready，API、Web、Worker、Executor active；3303 为活动 API 槽位，3302 保留为非活动蓝绿槽位。

## 2026-10-30 训练 UI 与文档最终发布

- 主线提交 `8790eb3e` 包含训练运行条重复信息收口，以及作业资料、题解接口和 `AssignmentMaterial` 文档对齐。
- `ui:state-check`、`ui:layout-audit --strict`（851 文件、184 条发现）、架构检查、文档检查和 API 鉴权审计通过；文档门禁当前覆盖 64 份活动文档、225 个 Prisma 模型与 705 个 HTTP 端点。
- BOE 使用 `OI_MANAGER_DB_CONTAINER=oi-postgres bash scripts/deploy-production.sh --cleanup` 发布：`/opt/oi-manager/releases/main-8790eb3e4bc1-20261030234448`；`/api/readiness` HTTP 200/ready，数据库 ready，Web、Worker、Executor active，Web 登录页 HTTP 200。
- 发布使用自动备份与 Prisma 迁移流程，146 个迁移无待应用；旧代码产物按清理策略处理，数据库备份独立保留。运行身份提交号与 `8790eb3e` 一致。

## 2026-10-30 训练运行条重复信息收口

- 提交 `7626a4fa` 移除训练课堂运行条中重复的“全部分组 · 赛制”摘要；当前阶段和分组信息统一由当前查看范围与分组标签承载，避免同一上下文在页面顶部重复出现。
- 训练课堂定向回归 6/6、Web 生产构建和 TypeScript 检查通过；BOE 已由 `pnpm deploy:production --cleanup` 自动发布：`/opt/oi-manager/releases/main-7626a4fa15f3-20261030225932`。
- 发布后 `/api/readiness` HTTP 200/ready，数据库 ready，Web、Worker、Executor active；运行身份提交号与 `7626a4fa` 一致，Prisma 146 个迁移无待应用。

## 2026-10-30 训练进度状态色修复

- 提交 `95c02474` 修复训练进度矩阵中部分/失败状态的无效 CSS 颜色表达式，统一使用 `warning-light` 与 `error-light` 语义 Token，避免状态背景退回默认样式。
- 训练课堂定向回归 6/6、`git diff --check`、Web 生产构建通过；BOE 已由 `pnpm deploy:production --cleanup` 发布：`/opt/oi-manager/releases/main-95c0247454a6-20261030224118`，API readiness HTTP 200/ready，Web、Worker、Executor active。

## 2026-10-30 训练提交弹窗上下文精简与订正入口修复

- 提交 `392a9f10` 将从训练排名单元格打开的提交列表改为上下文锁定视图：不再重复显示已确定的题目、学生、历史范围和分数列，只保留结果、语言、提交时间等必要信息；普通提交记录页仍保留完整筛选。
- 训练课堂定向回归 6/6、Web TypeScript 检查和生产构建通过；BOE 已由 `pnpm deploy:production --cleanup` 发布，API readiness HTTP 200/ready，Web、Worker、Executor active。

## 2026-10-30 已结束作业订正入口修复

- 提交 `330c75ba` 修复个人学习任务投影：已结束（`RELEASED`）作业只要订正仍在有效期内，学生仍可从个人入口进入；草稿和已取消作业继续排除，订正完成或过期后移除。
- 隔离 PostgreSQL 回归 7/7 通过，新增已结束作业订正场景；数据库测试使用专用质量库临时 schema，执行后自动清理。
- BOE 已由统一自动部署发布：`/opt/oi-manager/releases/main-330c75ba117b-20261030181706`，运行提交号与 readiness 一致，Prisma 146 个迁移已是最新，数据库备份独立保留。

## 2026-10-30 训练学生称谓发布

- 应用提交 `864cbed1` 将训练进度排名的参与者列和搜索无障碍名称改为“学生”；比赛页面继续使用“参赛者”，训练与比赛语义不再混用。
- 训练课堂定向回归 6/6、Web TypeScript 检查和生产构建通过。
- BOE 使用 `pnpm deploy:production --cleanup` 自动发布：`/opt/oi-manager/releases/main-864cbed1c922-20261030134731`；API readiness HTTP 200/ready，数据库 ready，Web、Worker、Executor active。

## 2026-10-30 训练排名称谓与精简 UI 发布

- 应用提交 `e3ab35f2` 让共享排名表支持参与者称谓；训练进度明确显示“学生”，比赛页面继续显示“参赛者”，避免训练页面沿用比赛术语。
- 训练课堂定向回归 6/6 通过；Web 生产构建、Prisma 迁移状态和运行身份检查通过。
- BOE 使用 `pnpm deploy:production --cleanup` 自动发布：`/opt/oi-manager/releases/main-e3ab35f21f90-20261030133451`；API readiness HTTP 200/ready，数据库 ready，Web、Worker、Executor active；旧代码产物按策略清理。

## 2026-10-30 训练课堂冗余信息收口与作业浏览器夹具修复

- 应用提交 `e822f62d` 收口训练课堂的上下文展示：阶段和分组标签只显示名称；赛制保留在当前范围摘要，阶段状态和分组赛制保留为悬浮提示，避免在每个切换标签中重复显示。训练进度矩阵和训练评测列表继续隐藏“本阶段 N 次”“最新：评测中”“计入当前成绩”等重复信息，评测详情仍可进入。
- Web 定向训练回归 3 个文件、13/13 通过（训练课堂、训练报告、活动评测表）；`git diff --check` 通过；Web 生产构建通过。
- BOE 使用 `pnpm deploy:production --cleanup` 自动发布：发布目录 `/opt/oi-manager/releases/main-e822f62dd490-20261030130905`，回执以 `/var/lib/oi-manager-runtime/deployments/` 最新 `e822f62d` 记录为准；API readiness HTTP 200/ready，数据库 ready，API/Web 运行身份均为 `e822f62d`，登录页 HTTP 200；旧发布目录已清理，仅保留当前发布和空暂存目录。
- 作业双浏览器隔离回归已完成创建、题目保存、名单、发布步骤；学生登录夹具仍返回 401“用户名或密码错误”，因此不把该项记为通过。测试只使用专用临时数据库，已自动清理，未连接生产业务数据。

## 2026-10-30 隔离回归入口修复与发布

- 提交 `c5e42269` 修复 `run-assignment-isolated-test.sh`：导出 `TEST_DATABASE_IDENTITY`，默认使用符合安全门禁的 `test_assignment_*` schema；当前 Prisma schema 测试不会连接生产 schema。
- 独立测试库通过当前 schema 建库、Prisma Client 生成和清理流程；历史迁移链仍保留为单独的迁移演练路径，不把不可重放的旧迁移伪装成通过。
- BOE 已由统一自动部署入口发布：`/opt/oi-manager/releases/main-c5e422693829-20261030071959`，回执 `/var/lib/oi-manager-runtime/deployments/20261030071959.json`，API readiness HTTP 200，Web HTTP 200。

## 2026-10-30 训练进度展示精简与 UI 收口

- 应用提交 `6a74a53b` 已移除训练进度矩阵中重复的“本阶段 N 次”、训练场景无意义的“计入当前成绩”和成绩型摘要；训练页现在只保留训练进度、提交状态与必要的最新评测信息，评测详情仍可从提交记录打开。
- Web 定向训练回归 6/6，Web TypeScript 检查和生产构建通过；UI 中文边界（578 个源文件）与 UI 契约检查通过。
- BOE 已由 `pnpm deploy:production --cleanup` 发布：发布目录 `/opt/oi-manager/releases/main-6a74a53bc9fc-20261030061112`，回执 `/var/lib/oi-manager-runtime/deployments/20261030061112.json`，API 活动槽 3302，Web/API 运行身份与提交号一致，readiness HTTP 200，数据库备份独立保留。
- Chromium 已完成学生、教师、家长相关页面的五种视口检查；家长已建立并清理临时监护关系，五种视口均无横向溢出。Firefox 可执行文件在本环境不可用，因此不声称 Firefox 已验收。
- Judge 严格生产准入仍按既有记录保持未达标；该基础设施结论与训练 UI 发布分开记录。

## 2026-10-30 UI/文档门禁与自动发布收口

- 最新主线提交 `6a74a53b` 在 `8cba7469` 基础上修复训练进度矩阵的重复信息；此前提交修复作业题目目录的共享 Button 契约回归、提交结果原始值回退，并补齐作业提交列表接口文档。
- UI 契约、中文边界、文档覆盖、架构检查、Web 生产构建和作业/训练定向回归均通过；BOE 已由 `pnpm deploy:production --cleanup` 发布并通过 readiness。
- Chromium 五视口已执行；Firefox 三角色矩阵因本环境没有可用 Firefox 可执行文件尚未执行。Judge 严格生产准入继续按既有记录保持未达标。

## 2026-10-30 学生、教师、家长流程方案对账

- 当前 `main`（应用提交 `bc98de0f`）已对应实现方案 F01–F14 的代码交付：个人待办按本人要求过滤；作业列表显示进度、正常/补交截止和布置人；截止时间与迟交设置联动；保存草稿与发布检查按区域定位问题；提交后就地打开评测详情；教师完成情况默认可切换全体/未提交；题库/题单共享选题器支持批量编辑和无拖拽上下移；通知中心区分失败、空态和刷新并保护过期响应；训练未提交名单分页；本机草稿状态可见；个人主页提供学习进展；继续练习保留原作业/训练上下文；个人与组织首页复用学习任务投影。
- 家长中心已提供孩子近况、学习周报、老师消息，监护关系和当前组织成员关系由服务端实时校验；不返回代码、私信、同学名单、排名或教师内部备注。
- 当前回归证据：Web 定向 12 个文件 81/81；训练与合同隔离 PostgreSQL 回归 4 个文件 62/62；本批 Contracts/Server/Web 构建和类型检查通过。训练待开始阶段允许先保存成员、后补题目，但首次创建和开课/推进仍保持完整性校验。
- 生产已通过 `pnpm deploy:production --cleanup` 发布到 BOE，readiness、Web/API 运行身份、Prisma 迁移状态和旧产物清理均通过；用户原有 7 个未提交测试文件已恢复且未纳入提交。
- 真实 Chromium/Firefox 三角色五视口矩阵仍未在本环境执行，因此不把上述代码与隔离回归证据冒充成完整浏览器验收；Judge 严格生产准入仍按既有记录保持未达标，不由应用发布伪造关闭。

## 2026-10-29 三角色学习任务投影与家长中心收口

- 学生个人待办与组织学生首页现在复用同一学习任务聚合服务；个人上下文返回全部授权组织，组织上下文通过 `/api/me/organization-learning-tasks` 只返回当前组织。必做题全部完成后普通作业从待办移除，有效订正仍独立保留。
- 家长中心已提供孩子近况、学习周报、老师消息三个受限页签；监护关系、组织成员有效性、组织停用和撤销后的访问均由服务端重新校验，不返回代码、私信、同学名单或排名。
- 隔离 PostgreSQL 学习任务回归 6/6、监护关系回归 5/5；Contracts、Server、Web 类型检查和生产构建通过。此前未提交的用户测试改动未纳入提交。
- `28159dd6` 及其后主线修复 `8fd4993a` 已通过 `pnpm deploy:production --cleanup` 发布到 BOE。回执 `/var/lib/oi-manager-runtime/deployments/20261029225801.json`，发布目录 `/opt/oi-manager/releases/main-8fd4993a6cb6-20261029225801`，API 活动槽 3303，Web/API 运行提交一致，`/api/readiness` HTTP 200 且数据库 ready；备份 `/data/backups/oi-manager/automatic/oi_manager_20261029_225801.dump` 独立保留。
- 本机/BOE 当前没有可用 Chromium/Firefox 可执行文件，因此本轮没有把真实浏览器三角色矩阵冒充为已通过；代码、隔离数据库和线上 readiness 已核验。Judge 严格生产准入仍按既有记录保持 blocked，不由本轮应用变更伪造关闭。

## 2026-10-28 BOE 训练未提交名单分页发布

- 训练进度矩阵的未提交学生名单现在使用已有分页契约，显示总人数、当前页码并提供上一页/下一页；加载失败支持原地重试，不再固定只展示前 50 人。
- 提交 `d4cdd618695768657c76bd1bc6d71f9d10842069` 已通过 `pnpm deploy:production` 发布到 BOE。回执 `/var/lib/oi-manager-runtime/deployments/20261028085025.json`，发布目录 `/opt/oi-manager/releases/main-d4cdd6186957-20261028085025`，API 活动槽 3303，Web BUILD_ID `UIa3JJYOVfLRgnLbNl0jG`；Prisma 142 个迁移已是最新，客户端和全量构建成功。
- 发布验收：API readiness HTTP 200 且 `status=ready`、运行身份提交号为 `d4cdd618`，登录页 HTTP 200；API Router、3302/3303、Web、Worker、Executor、Judge、Agent 均 active。旧代码产物已清理，仅保留当前发布和空暂存目录，数据库备份 `/data/backups/oi-manager/automatic/oi_manager_20261028_085026.dump` 独立保留。
- Judge 严格准入仍未完成，审计继续为 blocked（legacy_local/observe，缺少 replicated 同步、SHA-256 校验和数据卷来源配置）。本次发布不改变该基础设施结论。

## 2026-10-28 BOE 任务进度与通知可靠性修复

- 应用提交 `14e10c241f6bc5f4a545016672cb6cfd385c17f0` 已在 BOE `120.48.150.34` 通过统一自动发布入口构建并切换。Prisma 迁移状态为 142 个迁移全部已应用，客户端重新生成，Contracts、Shared、Judge Protocol、Server、Web 构建和类型检查通过。
- 通知中心改为按请求序号忽略过期响应，追加列表去重；加载失败显示局部错误和重试，不再误显示为空列表；操作按钮有进行中状态，避免重复处理。
- Assignment 列表补充个人必做题进度和完成状态，学生视图过滤已完成任务；创建表单校验开放/截止/结束时间关系，并在禁止迟交时锁定结束时间。
- 发布后 API readiness 返回 `ready`，运行身份提交号与本批一致；API Router、3302/3303、Web、Worker、Executor、Judge、Agent 均处于 active，`/login` 返回 200。旧代码发布目录已按白名单清理，仅保留当前活动发布和空暂存目录；数据库备份独立保留。
- 本批没有声称全站业务和 F01–F14 全部完成。Judge 严格准入审计仍为 blocked：当前 `JUDGE_DATA_MODE=legacy_local`、`JUDGE_HOME_MODE=observe`，且未配置 replicated 数据同步、SHA-256 校验和数据卷来源；这些需要先完成基础设施与数据准入配置，不能由应用发布脚本伪造通过。
- 统一自动发布脚本在同一提交重复执行 `--cleanup` 时按制品清单守卫拒绝覆盖；随后使用白名单清理函数完成旧产物清理，未删除当前活动版本或数据库备份。后续应使用新提交发布，或先复用已有发布清单，避免同一提交产生不同制品。

## 2026-10-27 BOE 训练双角色修复、自动发布与文件引用纠正

- 应用已合并推送 main，实际运行提交 `99ec67b7487b90b022be2e2e2798596e12c72bca`，仅发布 BOE `120.48.150.34`。通过 `pnpm deploy:production --cleanup` 完整备份、Prisma 状态检查/迁移/生成、构建、候选检查及切流；本批无新增结构迁移。回执 `/var/lib/oi-manager-runtime/deployments/20261027023505.json`，目录 `/opt/oi-manager/releases/main-99ec67b7487b-20261027023505`，API3302，Web BUILD_ID `wDooZ1DtJqNLIvrzVTS4_`。后续仅文档提交不改变应用身份。
- 交付教师跨阶段/分组报告和分页、可见的阶段操作、学员待接受邀请、空白选题尾行保存、等待状态及窄屏成绩按钮。报告不合并不同赛制名次；邀请不替代课堂权限；文件接口只接受规范数字资源编号，不增加 UUID 在线兼容。
- Server22项纯单测、Web44项定向测试、离线工具4项纯测试及6项独立PostgreSQL演练断言通过；候选双浏览器五视口32项、邀请/阶段/保存4项实际交互通过。生产双浏览器覆盖1440/1280/1100/800/390宽度，34项页面检查及34项HTTP探针通过，含4次教师/学生真实附件下载和跨组/未参与/非法编号拒绝。新增完整E2E回归用例但未执行整套共享清库E2E，不把单项验收等同全模块所有动作完成。
- 受控修复经过人类授权，2026-10-27 02:41:54–02:42:19停写25秒；确认无在途评测后停止API及后台写入，另建并校验备份 `oi_manager_training_refs_20261027_024155.dump`，SHA256 `d8235af2c1d9291f5a97097cd0b4a20a57aca12ded1cf8e0aa9496dd74d9659d`。重新预览摘要 `0b74ceec8079b856ae928c3b82720f6f3b8e036adc39bfde16d2f433767dfaac` 绑定应用，SERIALIZABLE事务纠正28条附件和1条训练快照引用；复扫0改动/0异常。
- 行级原值及应用回执位于 `/data/oi-manager-training-audit-20261027/production-repair-receipts/training-files-1793040132043-eebfdbaf-b7f2-4402-8ace-94389993df67.json` 及 `.applied`。18张相关表的行数及受保护内容摘要一致：Submission1233、JudgeRun1238、JudgeAttempt2918、TrainingSession6、TrainingSessionProblem8、File104、Problem178、ProblemAttachment88；未删除文件、提交、成绩、课堂或题面历史。
- 映射有效不等于原文件存在：28个目标中20个物理文件大小/摘要一致，8个原件在BOE当前及旧目录缺失。已按用户接受遗失的决定记录，不伪造恢复、不删除历史元数据；库存证据为 `physical-file-inventory.json`。这8个附件不属于已恢复下载的结论。
- API/Web/Worker/Executor身份和实际槽位均指向本次发布，独立Judge正常。发布探针974次均正常（旧版919、新版55），不包含单独授权的25秒维护窗口；恢复后日志抽样未见Prisma类型转换、响应契约或未处理异常。旧release已清理，只剩当前版本与空暂存目录，备份保留，磁盘可用约31GB。
- 首轮自动发布在切流前因默认运行用户不存在停止，旧线上保持健康；完整重跑显式使用BOE实际 `RUNTIME_USER=ecs-user RUNTIME_GROUP=ecs-user`、Node `/usr/bin`、`OI_MANAGER_DB_CONTAINER=oi-postgres` 及实际 `API_ACTIVE_UPSTREAM_FILE=/data/oi-manager-response-refactor/.run/api-active-upstream`。完整生产构建和类型检查、架构/文档/差异检查通过。合入的既有main作业页面使UI契约检查出现nativeButton/nativeInput/nativeTable三类失败，已保留失败日志，未放宽基线或改动作业；构建既有警告及全站旧UI发现不宣称清零。

## 2026-10-26 BOE 全局审查余项收口与自动发布

- 本轮F01–F10、P01–P06及T01–T04已按[审查执行记录](archive/history/development/PRODUCT_TECH_REVIEW_20261026.md)逐项收口；不是全仓缺陷清零。剩余市场一致性交付、跨刷新购买恢复、权限内分页、作业异步结果和动态语言、训练草稿、学员行动与有界矩阵已合并推送main，保留已有聊天及历史数据。
- 仅BOE通过 `pnpm deploy:production` 发布；实际运行提交 `e7321e0e52a5b9a86867c9fe7efa1475d4435597`，回执 `/var/lib/oi-manager-runtime/deployments/20261026144313.json`，发布目录 `/opt/oi-manager/releases/main-e7321e0e52a5-20261026144313`，API3302，Web BUILD_ID `wYigHCTxX0BnEAk8TRQSV`。后续回执文档提交不改变应用身份。
- 正式追加交付窗口迁移成功，140个迁移目录up-to-date。生产与空库/备份恢复升级完整结构签名均为 `6c8c129e812fcb8268bf8f66f97dc34177329c6093bb7dda936ccd3f57978ac0`。迁移前备份 `oi_manager_20261026_143410.dump` 及重试发布备份 `oi_manager_20261026_144315.dump` 均已校验保留，未删除业务数据或进行生产购买、批改、重评。
- 受影响数据库/策略73项、Web模型19项与训练共享10项、三个双浏览器三视口集成链通过；类型、全新生产构建、UI、架构、文档及差异检查通过。181项存量布局发现及既有构建警告仍保留，不宣称全仓测试通过；受控Judge终态夹具不是实际沙箱评测。
- API/Web/Worker/Executor身份与实际PID、提交一致，Router与独立Judge正常。Web `/ops-version` 公网200且loaded，修复前的missing不再作为现状。20次最终认证核心/登录/静态资源探针均200；迁移前后用户/题目/提交/文件/数据槽20279/178/1221/104/156一致，发布后日志抽样未见Prisma转换、响应契约或未处理异常。
- 首轮实际发布因未传BOE指针路径在切流前停止；按部署文档补齐环境参数后完整脚本重跑成功。两轮就绪抽样360+180次，其中切换时1次连接失败、539次200，后续130次新版本全部200，不宣称零中断。旧代码产物和备份保留；Judge严格准入、外部灾备及旧UI存量不属于本轮已关闭项。

## 2026-10-26 BOE 聊天容量与表情选择器发布

- 应用已合并推送 main，实际运行提交 `4f9a74ed30d8a0b6846051e6bb0ac5d3a7d98068`，由 `pnpm deploy:production` 发布至 BOE `http://120.48.150.34`。回执 `/var/lib/oi-manager-runtime/deployments/20261026130049.json`，目录 `/opt/oi-manager/releases/main-4f9a74ed30d8-20261026130049`，API 活动槽 3303，Web BUILD_ID `jVQCeR-wWsY6ztc99GxgL`；文档后续提交不改变应用身份。
- 默认全站 100 MiB、每位发送者 10 MiB，只计消息正文 UTF-8 字节。超限先清个人再清全站，最旧消息清至对应上限 90%；保留会话、联系人、序号和举报证据。平台私信举报页提供容量配置、用量与清理摘要；归档 UI 已移除。表情包已通过受鉴权发布流程更新为 `Carits 小狐` v2，共 80 张，原图不改。
- 隔离空库安装与最新备份恢复升级均通过，结构签名 `38da8ee8379f24abcbe923d6848e2647e10fc47a8cff5e8ac68288a7a89f5767` 一致。正式追加迁移 `20261026150000_chat_storage_policy` 已成功应用，只创建配置、幂等墓碑及索引，没有在迁移 SQL 删除聊天内容。部署前备份 `/data/backups/oi-manager/automatic/oi_manager_20261026_130050.dump` 与旧产物保留。
- 32 项真实 PostgreSQL/HTTP 聊天用例分两轮覆盖通过，44 项 Web 单测、12 项隔离浏览器检查、Server/Web 类型检查、正式构建、文档和差异检查通过。桌面 1440×900、手机 390×844 的真实组件截图验证表情四列/三列、可读名称、内部滚动、无横向溢出；清理与重同步不合并过期响应、不覆盖输入草稿。
- 发布后可信 API 运行身份与上述提交一致，Web、Worker、Executor 均 active。超级管理员真实登录后容量 API 返回默认 100/10，正文用量 0；正式管理页面桌面及手机截图清晰可见，未发现页面异常。该账号无现成聊天会话，未伪造生产发送或容量超限；表情显示与清理竞态以隔离专项结果为依据。未混入并行 F05 市场和教学改动。

## 2026-10-26 BOE 数据市场第二批自动部署

- 已合并推送 main；实际运行提交 `044e44f9252335c51edd6d7337553f5227ac68f9`，由 `pnpm deploy:production` 发布至 BOE `http://120.48.150.34`。回执 `/var/lib/oi-manager-runtime/deployments/20261026113247.json`，目录 `/opt/oi-manager/releases/main-044e44f92523-20261026113247`，API 活动槽3302，Web BUILD_ID `680vtflI6wR1YVmtLIDal`。后续文档提交不改变运行应用身份。
- 新售统一当前数据访问权；共享授权按受益主体与实际槽位去重，未知购买响应在当前页面复用原请求。三条正式追加迁移全部应用，138个迁移目录无待执行项；没有转换历史承诺、生产购买、重评或删除业务数据。
- 自动发布的新备份 `oi_manager_20261026_113248.dump` 已校验，SHA-256 `284d5e5eb55ee3c0799ba2cdb205ed6fdd11c518cce6fcc3f907c95e231f7629`，大小70658767字节、218张表。生产结构签名 `6c2642a51d1f5c91c9ab4cd267b0ac1387e362e523a78d783bc30d51b866a032` 与此前同一 Schema/迁移字节的空库和恢复升级演练一致；旧产物及备份保留。
- 合并后服务端HTTP/PostgreSQL及旧结构迁移14项、Web模型4项通过，文档影响、完整文档/架构、UI状态/契约/语言/布局及差异检查通过；自动脚本重新生成客户端并完成Server/Web生产构建。当前扫描809文件、181项存量布局发现，构建106行既有警告，均未清零。
- API、Web、Worker、Executor的可信启动清单、实际systemd PID及目录提交一致；Router和独立Judge运行。325次Router就绪抽样均200；公网登录页/就绪、管理员真实登录和市场等10次认证请求、6个静态资源均通过。迁移前后用户/题目/提交/文件/数据槽计数为20279/178/1221/104/156；市场授权、重复、错配和非法范围审计均为0。抽查发布后日志未发现Prisma转换、响应契约或未处理异常，不代替全角色生产写入测试。
- 全部审查尚未完成：F05一致性交付、T01服务端分页、未知购买跨刷新恢复、BOE1的F07/P01/P02/P06及后续批次仍待实现。新Ops协议的Web `/ops-version` 在发布前后均为503/missing，不与现有可信启动身份混为一谈，也未在本批修复。详见[第二批发布回执](archive/history/development/PRODUCT_TECH_REVIEW_20261026.md#第二批合并与-boe-自动部署回执)。下方未合并/未部署段落为此前阶段记录。

## 2026-10-26 BOE 教学与数据市场首批修复发布

- 本次仅发布已验证的第一批：作业时区与免做判定、完整响应读取超时、学员资料失败恢复、个人组织入口名称，以及组织消费权限和数据市场事务内响应校验。完整审查尚未完成，F07/P01/P02/P06、F03/F04/F05/T01继续独立跟踪。
- `main` 已合并推送；实际应用提交为 `0851803ba6ffce87c3bbf3ddbf3152f6c246c8bf`，经 `pnpm deploy:production` 发布到 BOE `http://120.48.150.34`。回执 `/var/lib/oi-manager-runtime/deployments/20261026102611.json`，目录 `/opt/oi-manager/releases/main-0851803ba6ff-20261026102611`，API 活动槽3303，Web BUILD_ID `Sg2mwi3tN0uz1-U6smcYV`。后续文档提交不改变应用运行身份。
- Server/Web生产构建、受影响Web34项和Server25项、学员真实组件桌面/窄屏浏览器2项及文档门禁通过。API、Web、Worker、Executor的运行提交与systemd PID一致，Router正常；公网登录页、健康/就绪、真实登录及账号/工作区/数据市场只读接口均为200。组件浏览器测试使用模拟API，不代替真实组织账号写入或完整E2E。
- 135个迁移目录无待执行项，本批不含Schema变化。备份 `oi_manager_20261026_102612.dump` 已验证，SHA-256为 `db4f63fa423afbc2a84a54c07d3fdaf2655a1fbbcc6bcc3965e0cd70d0592cb9`；旧产物、备份和业务数据保留，没有重评或执行正式购买。证据与未完成项见[教学正确性记录](archive/history/development/TEACHING_CORRECTNESS_20261026.md)。

## 2026-10-26 数据市场第二批隔离验收（未合并、未部署）

- 本批新售只接受当前数据访问权；历史三种承诺停售但保留原商品、订单、期限和审计，不自动改写。共享授权按个人、组织或比赛受益主体及 Stable/Evolving 实际范围去重，新增正式回填迁移和数据库唯一性/绑定守卫；历史重复或错配会整体停止，不自动删除。
- Server/Contracts/Shared/Judge Protocol 构建、Prisma 生成、Web 类型与生产构建通过；服务端 HTTP/PostgreSQL/迁移夹具 17 项、Web 模型 4 项及中文字体下双浏览器三视口链 1 项通过。扣款后响应丢失再原键重试没有第二笔扣款。官方空库与最新备份恢复升级完整结构一致，均为 218 张表；文档、架构、UI 和差异门禁通过。仍有 106 行既有构建警告和 181 项存量布局发现，不声称清零。
- 本批仅在独立树和隔离库验证，不包含在 BOE1 第一批应用 `0851803b` 的部署回执中；生产迁移和服务未改动。F05 一致性交付、T01 分页及未知购买请求跨刷新恢复仍未完成。完整日志、结构签名、失败复测及发布边界见[审查执行记录](archive/history/development/PRODUCT_TECH_REVIEW_20261026.md#2026-10-26-验证补记与发布边界)。

## 2026-10-26 BOE 质量审计修复自动发布

- 用户授权后，质量审计分支的 20 个提交快进合入并推送 `main`；实际运行源码为 `2f71209ada3422aabe8eb392abf964656e797370`。仅 BOE（120.48.150.34）通过 `pnpm deploy:production` 发布，回执为 `/var/lib/oi-manager-runtime/deployments/20261026091620.json`，发布目录为 `/opt/oi-manager/releases/main-2f71209ada34-20261026091620`，活动 API 槽为 3302，Web BUILD_ID 为 `ThM7-IFLXgHuplalJrATW`。后续发布文档提交不改变运行源码身份。
- 新生产备份经实际恢复验证；官方空库安装与备份恢复升级双路径通过，均为 218 张表，完整结构签名为 `28e0dcb555610b6674b30a49a0175bd7bf550634725970bcb451c860638c1682`。正式追加 `20261026045000_data_product_slot_binding_guard` 成功，未修改历史迁移或冻结基线。脚本发布备份 `oi_manager_20261026_091621.dump` 已校验，SHA-256 为 `8de4a32db7df97ce3531123589a33bc0a46744fc02d481ad29f3905a1ae05385`。
- Contracts、Shared、Judge Protocol、Prisma Client 及 Server/Web 生产构建通过；主线工作树依赖、文档影响、完整文档/架构及 UI 状态门禁通过，构建保留 106 行既有警告，布局仍有 181 项静态发现。API、Web、Worker、Executor 的可信运行身份提交及 PID 与实际 systemd 进程一致。Router 与独立 Judge 为 active，本轮没有重新发布 Judge 或切换严格准入模式。
- 公网登录页、健康/就绪接口及抽查的 6 个静态资源均为 200；真实账号登录、工作区切换及题库、训练、作业、组织比赛列表、比赛榜单、既有评测详情、个人概览/比赛列表共 11 次认证流程请求均为 200。120 次 Router 就绪抽样全部正常，不声称绝对零中断。用户/题目/提交/文件/数据槽计数前后均为 20279/178/1221/104/156，未重评历史提交。
- 旧代码产物和备份保留用于回退；没有清理业务数据。全仓复跑、其他旧基础设施入口、缺少 testlib.h/shellcheck、布局存量和 Judge 严格准入仍未完成；难度标准及全部校准资料继续保持草案。详细证据见[全面质量审计](archive/history/development/FULL_QUALITY_AUDIT_20261025.md#合并与自动发布验收2026-10-26)。

## 2026-10-25 BOE 统一题目难度发布
## 2026-10-26 BOE 质量审计与字段名称修复发布

- 当前应用运行源码为 `26805b191659af2fc4312d17262c0c3eaea2784b`，包含质量审计已提交批次 `6a962a92` 与字段标签修复 `75e87a40`，已推送 main 并由 `pnpm deploy:production` 发布到 `http://120.48.150.34`；回执 `/var/lib/oi-manager-runtime/deployments/20261026002806.json`，API 活动槽3303，Web BUILD_ID `a3Kg2L6wo_2XvLnF1qLk1`。后续文档提交不改变运行源码身份。
- 新备份恢复升级与空库安装结构一致，均有218张表；恢复库保留20279个用户，结构签名 `53d6bfc5c53a4fbe38fc239eb5e1e513b33fb308cbdb9564f8383051e9ce18b2`。正式应用难度依据失效守卫迁移；发布备份 `oi_manager_20261026_002807.dump` 与旧制品保留，未清理业务数据。
- Server/Web 生产构建、工作树依赖检查及文档门禁通过；合并候选相关8项Web与5项控件规则测试通过。API、Web、Worker、Executor均从新发布目录运行，API及Web代理readiness正常。
- 正式登录后只读打开已有题目的个人题解区，确认上传PDF字段名称；1440×900、800×900、390×900均无页面横向溢出及未处理异常。未上传、保存或修改正式业务内容。详细范围与未完成风险见[字段修复记录](archive/history/development/UI_AUDIT_LABELS_20261026.md)。
- 本次不宣称全面审计已清零；生成报告仍有181项静态发现。难度标准保持草案，人工校准未完成，学习闭环后续工作不因本次发布自动视为通过。


- 当前应用运行源码为 `3756163b8dd9c36c96b2d9ab449bb58e2b16f84d`，已合并推送main并由 `pnpm deploy:production` 发布至 `120.48.150.34`；回执 `/var/lib/oi-manager-runtime/deployments/20261025203811.json`，API活动槽3302，Web BUILD_ID `wcpVoJKmlVjKR8uCfT_m2`。后续仅更新交付文档的提交不改变运行源码身份。
- 空库与备份恢复迁移演练通过；正式难度迁移已应用，发布备份 `oi_manager_20261025_203813.dump` 保留。API、Web、Worker、Executor运行身份一致且健康，不重新评测历史提交。
- 相关Server/Web测试、类型检查、构建、完整文档门禁和差异检查通过；正式登录与只读难度API、1440×900/1920×1080/390×844页面验收通过。题目页发布校准说明已删除，未写入任何难度评价。
- 代表题门槛为50道，现有平台58道；功能已上线，但双人人工校准与15档正反例尚未完成，标准保持DRAFT。完整范围见[统一题目难度](architecture/modules/PROBLEM_DIFFICULTY.md)。

## 2026-10-25 BOE 题库协作修复闭环

- 六项修复已合并并推送主线；实际部署提交 `57f5ba4a1df402fc81b840f50a1ab3f7ba1228db`，仅在 BOE `120.48.150.34` 经 `pnpm deploy:production` 发布，回执 `/var/lib/oi-manager-runtime/deployments/20261025190124.json`。API 活动槽 3303，Web BUILD_ID `IC0Qa2OZpoC5Kcu6k0cpa`，API、Web、Worker、Executor 运行身份提交一致，Router 和独立 Judge 为运行状态。
- 正式教学用途枚举迁移已应用；132 个迁移目录的 Prisma 状态为 up to date。最终发布前备份 `oi_manager_20261025_190125.dump` 已验证，数据库备份与旧代码产物均保留，本轮未执行旧产物清理。
- 存量标签纠正单独预览和受控应用完成：39 道题，撤下 50 条旧自动依据，按新规则生效 13 条，原有 50 条关联全部保留；应用后预览仅有 13 条保留项，无新增或撤下项。正式库当前没有人工关联可做前后对照，人工决定保护由隔离数据库测试验证，不声称生产人工样本实测。
- 本轮相关 Server 单元测试 140 项、真实 PostgreSQL 专项 9 项、Web 单元测试 17 项、Chromium/Firefox 闭环 2 项、部署权限回归 9 项及主线上传回归 12 项通过；相关类型检查和生产构建通过。正式登录及 7 个认证 GET、公网登录页、静态资源和 readiness 均为 200；发布期间 154 次 Router 就绪抽样均为 200，不作为绝对零中断证明。
- 已有 UI 组件契约 2 处失败、基础设施旧数字 ID 夹具 9 项失败继续明确记录，未放宽门禁；140 个存量布局发现未清零，主机缺少 shellcheck，不能宣称全部测试通过。完整证据见[本轮执行记录](archive/history/development/PROBLEM_COLLABORATION_REPAIR_20261025.md)。

以下为历史发布记录，具体提交、环境和验收范围按各节记录区分。

## 2026-10-24 稳定发布入口正式验收
## 2026-10-25 BOE 主项目自动部署

- 仅在 BOE `120.48.150.34` 执行 `pnpm deploy:production`，首次成功发布提交 `d57dfdff845877ba30c5b9451a946442473959c0`；发布记录为 `/var/lib/oi-manager-runtime/deployments/20261025111909.json`，Web BUILD_ID 为 `HKI7-6JZtUdBGV5CBlhem`，API 活动槽为 3303，运行身份为 loaded。
- 自动生成并验证独立数据库备份后，应用 13 条待执行迁移；Prisma 检查为 up to date（131 个迁移目录）。空库安装与最新备份恢复升级签名一致。30 道 USACO 已发布题、672 个测试文件、30 个附件迁移前后计数一致。
- Server/Web 构建、工作区检查、部署与身份回归、上传回归、沙箱 smoke、认证核心接口探针通过；Edge 直连确认评测记录状态胶囊和页面布局正常。
- 切换出现一次 API 连接瞬断和短暂 Web 502，随后恢复，不宣称零中断。Judge 保留 BOE 原有代码；未清理业务数据、备份或旧制品。主干文档门禁仍有个人资料/题目标签元信息、模型和 API 索引缺漏，不将发布成功写成全部门禁通过；最终制品以主机发布记录为准。


- main 当前稳定提交为 1552b3247aa3f088ee660d47d6fdb8aa46cb9668，通过 pnpm deploy:production --cleanup 完成发布；发布目录为 /opt/oi-manager/releases/main-1552b3247aa3-20261024182808，发布记录为 /var/lib/oi-manager-runtime/deployments/20261024182808.json。
- 生产数据库迁移状态为 up to date，共 127 条迁移；迁移前备份为 /data/backups/oi-manager/automatic/oi_manager_20261024_182808.dump，SHA-256 为 d41d7e4a4d22f1dd86daa43830a486bd42c026f79c78c2e92e7a2c48b02c4a0c。备份已通过 pg_restore --list 校验，数据库备份未纳入代码产物清理。
- API readiness 返回 200/ready，运行身份为 loaded，提交号与本次发布一致；活动 API 槽为 3302，Router、Web、Worker、Executor 和 PostgreSQL 均为 active。Web 稳定 BUILD_ID 为 2DT25cc8Y7MX6D0dyH28h。
- /api/readiness 返回 200；题库、比赛、训练、作业和个人概览的未认证探针返回 401，未出现 5xx。公网 HTTP 到 HTTPS 的跳转和本地 HTTPS 登录页探针通过。
- 旧发布目录已按引用检查清理，仅保留当前稳定版本；.staging 为空。当前稳定发布入口、备份边界和回退规则以 docs/operations/DEPLOYMENT.md 为准。
- 全站 UI 一致性首批仍处于独立分支，未合并到本稳定发布；该批次的“未合并/未部署”记录保留，不能与本次自动发布验收混为一谈。

## 2026-10-24 全站 UI 一致性第一批

- 远端分支 codex/ui-consistency-responsive 已完成共享筛选网格、学生管理和组织申请首批收口，作业业务代码未修改。
- ui:state-check（含组件契约、语言边界和布局审计）、Web TypeScript 检查和 git diff --check 通过。布局审计扫描 743 个源码文件并生成 reports/ui-layout-audit.json，报告中 134 项为后续批次待治理发现，不作为本批已清零。
- 尚未合并 main、未部署；浏览器多视口和完整构建需在远端具备可用包管理器/服务后继续验收。

## 2026-10-24 部署治理收口复核

- `f99a33081` 已与 `origin/main` 一致并部署到正式 API/Web；API readiness 返回 `ready`，Worker、Executor 和 Web/Router 均为 active，Judge 节点已重新连接。
- 重新生成架构清单并通过路由、领域边界、Contract、Contest/Training 边界、内部兼容退役和数据库基线检查；HTTP 旧传输为 0，Contest 兼容点为 0，远端代码归档和 Judge 兼容列均为 0。
- 根据实际正式 systemd 配置更新 HTTPS 证据：生产 API 使用 `APP_ENV=production`，Web 使用 `CSP_MODE=enforce`；HSTS、Secure Cookie、强制 CSP 和外部 HTTPS 探针证据均已登记。
- PITR 异机 WAL、真实告警收件、云监控策略和异机日志仍不能由仓库或当前主机凭空完成；缺少 OSS/异机目标、真实 Webhook/收件人及云控制台权限时保持未完成，不伪造通过。
- 2026-10-24 只读 Judge Home 审计已完成并记录到 `docs/architecture/JUDGE_AND_SUBMISSIONS.md`：1359 道题中未分配题目 1359 道，放置记录为 0，生产继续保持 `observe + legacy_local`；这不是评测故障，也不满足开启 `enforce` 的条件。

## 2026-10-23 V3 合并前演练

- 在不改变主工作树的临时 worktree 中执行 `git merge --no-commit --no-ff origin/main`，结果为 `Already up to date`；`origin/main` 是当前 V3 分支祖先，未发现合并冲突。
- 该操作仅为合并演练，没有修改 `main`、没有合并远端分支、没有部署；当前工作树并行 OJ/Judge/题目脏改动仍保持原样。
## 2026-10-23 V3 组织 Server 最终回归套件

- 在远端临时 PostgreSQL schema `org_v3_final_20261023` 使用当前分支运行 9 个组织 V3 测试文件，共 97/97 通过；覆盖 API Contract、组织创建、注册/邀请/审批、一键审批、成员与教练归属、灰度开关、平台组织访问、团队导入和负责人交接。
- 测试包括仅横幅品牌、待审核横幅回收保护、跨组织隔离、版本冲突和负责人交接冲突；测试结束后临时 schema 已删除，未修改生产数据库。
## 2026-10-23 V3 干净提交架构门禁补证

- 为隔离并行未提交改动，从当前 V3 提交创建临时 worktree，执行完整 `pnpm architecture:check`；架构清单、路由/领域边界、Contract 层、内部兼容退役、Contest/Training 边界、进度门禁及数据库基线均通过。
- 结果确认当前工作树的唯一架构门禁阻断是并行 OJ/Judge/题目改动导致 inventory 过期；临时 worktree 已删除，未改写并行文件或生产数据。
## 2026-10-23 V3 全局文档门禁复核

- `pnpm docs:check` 的文档归属覆盖、文档格式、API 鉴权审计均通过：873 个核心文件、59 个活动文档、98 条路由、206 个模型、620 个 HTTP 端点。
- 最终 `architecture:check` 在架构清单新鲜度检查处失败，要求重新生成 inventory；当前工作区仍有并行 OJ/Judge/题目改动和两组未提交迁移，未擅自生成或覆盖架构清单，避免把并行任务变化混入 V3。
- 本次门禁结果不宣称全方案完成；生产灰度、历史迁移重基线及并行工作区收口仍待独立处理。
## 2026-10-23 V3 负责人交接隔离回归补证

- 在远端临时 PostgreSQL schema `org_v3_principal_20261023` 执行 `principal-transfer-v3.test.ts`，4/4 通过：负责人提议并接受、接任人拒绝、过期冲突、组织负责人指针变化后的过期冲突。
- 验证角色、RoleAssignment、学校负责人指针、交接日志和全局账号角色均保持组织边界；测试结束后已清理临时 schema，未修改生产数据库。
## 2026-10-23 V3 品牌草稿横幅回收保护

- 修复组织品牌草稿清理仅检查头像与横向 LOGO、遗漏横幅的问题；待审核组织创建申请引用的横幅现在会保留，申请取消后才允许回收。
- 新增 organization-creation.test.ts 回归：待审核申请引用横幅时清理不删除，取消申请后清理删除；隔离 PostgreSQL schema 中 1 个文件、10/10 测试通过。
- Server 生产构建与 git diff --check 通过；仅修改组织品牌服务和组织创建测试，未修改生产数据库、未合并 main、未部署。

## 2026-10-23 V3 正式备份恢复库升级对账

- 使用自动备份 pair-20261022T193414Z/database.dump 恢复到独立临时数据库，按当前版本执行 verify-migration-target.ts；迁移部署完成，最终 207 张表、127 条迁移记录、29 个用户。
- 恢复升级库与全新安装库的 public schema 签名相同：f7a953b6ec41079e09fef21ff0beb6e03bef1d4485f9255fa0e286347f5021f3。
- 恢复升级前后 206 张业务表的行数与逐表数据指纹一致：cd2e82038cffe114b673ee79b5047a515b1cc53e50fd12c2740270f4c161083e；未改写 User、Organization、Membership、Submission、Contest、Training、Assignment 或 Rating 数据。
- 临时恢复库与临时全新安装库均已删除；本次未连接或写入生产数据库。

## 2026-10-23 V3 干净数据库安装路径验收

- 使用临时数据库 oi_manager_v3_bootstrap_20261023 执行 bootstrap-clean-database.ts --apply，冻结基线 20261008_judge_dataset_v2（96 条基线迁移）与 29 条后续迁移全部完成，最终 125 条迁移记录、207 张表校验通过。
- 迁移后读取 OrganizationCreationApplication_type_check，确认约束允许 school、training_institution、coach_studio 三种组织类型；验收完成后已删除临时数据库。
- 这证明当前追加迁移与冻结基线安装路径能够共同生效；历史迁移链重基线仍需单独治理，生产灰度、监控告警和回滚演练仍未执行。

## 2026-10-23 V3 通用组织类型约束迁移补全

- 新增追加迁移 `20261023150000_allow_generic_organization_types`，删除历史基线中只允许 `school` 的创建申请约束，并原子重建为 `school | training_institution | coach_studio`。
- 在隔离 PostgreSQL `e2e` schema 中执行迁移后读取约束定义，确认三类组织类型均可进入约束；测试结束后已删除 schema，未修改生产数据库。
- 不改写已部署历史迁移文件，不绕过 Prisma 基线校验；全新历史迁移链仍需单独完成正式重基线，不能由本追加迁移掩盖。
- 本迁移只触及组织创建申请约束，未触碰并行 OJ/题目/Judge 改动。

## 2026-10-23 V3 组织流程回归修复与定向验收

- 修复普通教练学生列表只过滤协作教练、漏掉 `headTeacherMembershipId` 主教练关系的问题；现在普通教练可看到自己主教练名下学员，同时继续保持组织隔离。
- 补充 `organization-member-v3.test.ts` 主教练列表回归，隔离 PostgreSQL schema 中 Server 定向测试 6/6 通过；随后重跑 8 个组织回归文件共 71/71 通过。
- 修正 Contest/Training 分离后端到端断言：补课作业来源字段使用 `sourceContestId`，并校准数字 ID 类型；相关定向 Chromium 流程 7/7 通过，上一轮同组流程为 24/26（两处失败均已修复）。
- 测试完成后已删除临时 `e2e` schema；未修改生产数据库、未合并 main、未部署。并行 OJ/题目/Judge 工作区文件保持未触碰。
- 历史 Prisma 迁移重基线和 PR-07 生产灰度/真实告警/回滚仍是独立未完成项，本条不宣称全量 V3 交付完成。



## 2026-10-23 组织工作台权限范围修复

- 工作台待处理申请和邀请数量现在按组织能力过滤：可管理教练的负责人/管理员看到全量，普通教师只看到学员申请及自己发出的学员邀请。
- 修复页面出现“有待办但点击后无权处理”的误导；Server TypeScript 检查和 git diff --check 通过。提交 6ef8479ff，未修改数据库、未合并 main、未部署。

## 2026-10-23 教练归属生命周期测试补充

- 新增 organization-member-v3.test.ts 回归用例，覆盖教练归属创建、查询、过期版本冲突和结束；对应接口及 Runtime Contract 已存在，本次只补齐缺失的完整行为断言。
- Server TypeScript 检查通过；测试需要隔离 PostgreSQL schema 才能执行，当前远端仅保留生产 public schema，因此本条不计为集成测试通过。
- 提交 2507ca923，仅包含该测试文件；并行题目/OJ/评测改动未触碰，未合并 main、未执行生产迁移或部署。

## 2026-10-23 组织档案与账号凭据隔离回归

- 增加组织学员档案安全回归：向档案更新接口伪造 password、账号状态和 sessionVersion 时，Runtime Contract 直接返回 422；用户 passwordHash、sessionVersion、全局 status 以及组织档案均保持不变。
- 在远端隔离 PostgreSQL schema org_member_test 上运行 organization-member-v3.test.ts，4/4 通过；验证组织隔离、档案 expectedVersion 冲突、凭据字段拒绝、归档与恢复。测试 schema 已删除，未修改生产数据库。
- 该证据只覆盖 S16 和学员档案切片，不代表全量 S01-S40、数据库迁移重基线或生产灰度验收完成。

## 2026-10-23 组织 V3 导航人机验收断言收口

- 组织工作区顶栏现在使用当前组织品牌；个人工作区继续使用平台品牌。为避免把组织品牌误判为平台 Logo，AppShell 增加 data-brand-scope 稳定标识，验收按品牌作用域检查，不改变实际展示。
- 人机导航测试不再把“学校”分组写死；保留当前组织教师确实可见的“教学、学生与团队、社区”分组检查，并继续验证组织路由、能力过滤和学生/教师差异。
- 在隔离 e2e 数据库和临时 Web/API 服务上，Chromium 桌面项目执行 14 项（含 6 项认证初始化）全部通过；覆盖 1100/1099/1024/800/390 宽度、桌面收起、抽屉遮罩、焦点循环、背景滚动锁、跨路由 Shell 保持、学生评测入口、训练角色差异和比赛创建入口。
- 测试完成后已停止临时 Web、删除隔离 e2e schema，并恢复 Playwright 配置；没有触碰生产数据库或并行工作区改动。
- 这只是组织 V3 浏览器定向验收，不代表迁移重基线、Firefox 浏览器、全量业务流程、生产灰度和外部告警门禁已经完成。

## 2026-10-23 V3 历史迁移阻断审计（未修改数据库）

- 只读核对生产库 _prisma_migrations：20260429_pk_rename_to_id、20260429_rename_to_id_v2、20260429_rename_to_id_v3 的校验和与当前仓库文件完全一致，未修改迁移记录。
- 生产当前已不存在旧 Teacher、Student、Admin 表；而全新 schema 仍按历史顺序执行 v2，v2 无条件读取已在前一步移除的 userId，因此在全新库触发 PostgreSQL 42703。
- 直接改写已部署历史迁移会造成 Prisma 校验和漂移，不能作为无审计的修复；需另行制定历史迁移重基线/官方修复流程，并在隔离恢复库验证后才能推进生产迁移。当前生产数据和迁移记录未被修改。
## 2026-10-23 V3 组织动态路由浏览器验收（隔离 schema，未合并、未部署）

- 使用远端临时 e2e schema（数据库 oi_manager_main_20261019，测试结束后已删除），以 Chromium 1024×768 运行 organization-route-coverage.spec.ts；负责人、教师、学员组织路由和认证准备共 55/55 通过。
- 验收覆盖组织首页、校园、管理、团队、作业、比赛、训练、题目、题单、排名、评测记录、知识及团队/作业/比赛/训练/题目/题单/提交详情等动态路径；未修改生产数据库或线上服务。
- 同轮启动的全量 344 项烟测未作为通过证据：发现折叠导航品牌断言、团队/作业接口 403/404、非法组织路由跳转断言及远端 Firefox 浏览器未安装；该轮已停止并清理临时服务，需另行修复/补齐环境后再验收。
- 全新 schema 历史迁移仍受 20260429_rename_to_id_v2 的旧 userId 列假设阻断；生产迁移、回滚、双角色全量浏览器验收和 PR-07 灰度告警仍未完成，本分支不执行 main 合并或部署。

## 2026-10-23 组织类型创建界面覆盖补充

- 新增 organization-type-form.spec.ts，覆盖个人组织创建弹窗的学校、培训机构、教练工作室三类类型切换；验证学校字段只在学校类型显示，培训方向与工作室方向互不串用，且类型文案不改变服务端权限语义。
- UI_E2E.md 补充三类组织的界面回归矩阵；文档检查、架构进度校验和 git diff --check 通过。
- 该测试已提交到当前分支，但本轮浏览器执行被远端 pnpm 依赖锁定校验及 E2E 准备脚本阻断，未计为通过；组织 Server 回归 91/91、导航定向浏览器 14/14 的既有证据仍有效。
- 未执行生产数据库迁移、未修改生产数据、未合并 main、未部署；并行 OJ/题目/评测脏文件保持未触碰。

## 2026-10-23 V3 组织类型与教练归属隔离回归补证（未合并、未部署）

- 远端隔离 e2e schema 已按当前配置重置成功：Prisma Client 重新生成、prisma db push --skip-generate 均通过；未触碰生产库。
- Chromium 桌面组织类型创建界面测试 organization-type-form.spec.ts 通过 7/7（含 6 个认证准备用例），验证学校、培训机构、教练工作室字段与文案按类型隔离。
- Server organization-member-v3.test.ts 通过 5/5，覆盖学员详情组织隔离、档案版本冲突、敏感字段拒绝、归档恢复、教练归属创建/查询/结束及过期版本冲突；教练归属创建接口实际响应为 200，测试已按现有契约校准。
- pnpm 设置已从根 package.json 的无效配置迁移到 pnpm-workspace.yaml，保留安全覆盖和构建依赖设置；提交 ace6d257。
- Server/Web TypeScript 检查、Server 生产构建、Web 生产构建、文档检查、架构进度校验、路由边界审计和差异检查均通过；本轮未执行数据库迁移、生产数据修改、main 合并、灰度或部署。全新 schema 历史迁移阻断、三类组织双角色完整浏览器矩阵、PR-07 生产灰度/告警/回滚仍未完成。

## 2026-10-23 V3 组织回归最终补证（未合并、未部署）

- 远端隔离 e2e schema 已按当前配置重置，Prisma Client 重新生成与 prisma db push --skip-generate 通过；测试完成后未触碰生产数据库。
- 组织 V3 目标套件 9 个测试文件全部通过，共 95/95：包含组织创建、三类组织入口、开放/审批/邀请注册、申请撤销、一键审批、成员与档案隔离、负责人交接、灰度开关、平台组织访问、团队导入和 60 条加入申请分页。
- 审批注册回归确认：joinPolicy=approval 时注册只创建待处理申请，不创建组织成员；申请人可撤销，撤销后仍不产生成员权限。
- 新增测试修正了用户名长度与审批模式契约，提交 2056db611；新增分页回归提交 82d4d5b8f；并行题目/OJ/评测脏文件未暂存。
- 新增组织学员教练归属跨组织隔离断言：跨组织教练成员编号返回 400，不创建归属；同时验证学校学员“未设置”年级筛选只返回未设置入学年份的学员；organization-member-v3.test.ts 在隔离 schema 上 5/5 通过（提交 dd0dea96b）。
- Server/Web TypeScript、生产构建、文档检查、架构进度校验、路由边界审计和 git diff --check 的既有证据仍有效。
- 全量 Server 基线测试中发现 OJ 账号、经济模块等与本轮无关的既有失败，已停止该基线进程，不将其误报为 V3 通过。历史迁移重基线、三类组织三角色完整浏览器矩阵及 PR-07 生产灰度/告警/回滚仍未完成；当前不合并 main、不部署。

## 2026-10-23 V3 三类组织三角色响应式浏览器矩阵（隔离环境，未合并、未部署）

- 扩展 E2E 隔离夹具，新增培训机构与教练工作室组织、负责人/教练/学员成员和对应资料；学校夹具保持不变。
- 新增 `organization-type-role-matrix.spec.ts`，按学校、培训机构、教练工作室 × 负责人、教练、学员 × 1440×900、800×900、390×844 运行首页可用性、组织上下文、无错误页和无横向溢出检查。
- Chromium 桌面项目 33/33 通过（含 6 项认证准备）；临时 e2e schema 测试结束后已清理，未修改生产数据库。
- 本轮仅增加隔离验收夹具与测试，不代表历史迁移重基线、Firefox 矩阵、全量业务流程或 PR-07 生产灰度/告警/回滚已经完成；未合并 main、未部署。

## 2026-10-23 V3 Firefox 组织矩阵执行记录

- 同一三类组织 × 三角色 × 三视口矩阵在 Chromium 桌面项目已 33/33 通过。
- Firefox 项目未能启动：远端缺少 Playwright Firefox 可执行文件（`/root/.cache/ms-playwright/firefox-1532/firefox/firefox`），因此 6 项认证准备通过、27 项矩阵用例因环境缺失失败；这不是应用断言失败。
- 未自动下载浏览器或修改远端运行环境；Firefox 证据仍待具备浏览器依赖后补跑。未合并 main、未部署。

## 2026-10-23 V3 Firefox 组织矩阵补验通过

- 在远端测试机补齐 Playwright Firefox 151 及系统依赖后，使用同一隔离 e2e schema 重跑三类组织 × 三角色 × 1440×900、800×900、390×844 矩阵。
- Firefox smoke 项目 33/33 通过；Chromium 桌面项目此前 33/33 通过。
- 浏览器依赖只安装在测试机，未修改仓库、生产数据库或线上服务；未合并 main、未部署。

## 2026-10-23 V3 组织与团队服务回归补验通过

- 使用同一隔离 e2e PostgreSQL schema 重置数据库并重新生成 Prisma Client；组织创建、加入/邀请、开放/审批注册、成员档案并发、教练归属、组织隔离、平台权限、团队导入和团队范围测试共 8 个文件、70/70 通过。
- 回归覆盖了一键通过学生申请、邀请码/注册链接一次性核销、开放注册恢复码、学员档案 expectedVersion 冲突、跨组织教练拒绝及团队个人/校园范围隔离。
- 测试完成后已删除 e2e schema；未修改生产数据库、未合并 main、未部署。远端分支上的 OJ/题目/Judge 并行脏改动未触碰。

## 2026-10-23 V3 空库基线快照演练通过

- 在隔离 PostgreSQL schema bootstrap_v3_check 中从空 schema 生成当前 Prisma bootstrap SQL（7343 行），执行完成后使用 Prisma db pull 读取成功；随后删除隔离 schema。
- 该证据验证发布制品使用的“空库基线快照”路径可建立与当前 Prisma schema 一致的结构，不等同于 prisma migrate deploy 历史链已修复；20260429 旧迁移链仍需单独重基线/审批，未修改历史迁移校验和或生产数据库。

## 当前状态

## 2026-10-23 V3 完整组织回归隔离 schema 验证（未合并、未部署）

- 完整组织集合 9 个测试文件全部通过，共 91/91，覆盖组织创建、注册、品牌分享地址、申请/一键审批/邀请、成员隔离、档案并发、归档恢复、负责人交接、灰度开关、平台权限和团队导入。
- 测试在远端专用 oi_manager_test 的临时 schema v3_org_full_20261023 上执行，测试结束后已删除；未触碰生产数据库。
- 全新 schema 历史迁移仍被 20260429_rename_to_id_v2 的旧 userId 列假设阻断；浏览器双角色 E2E、生产迁移/回滚和 PR-07 灰度告警尚未完成。

## 2026-10-23 V3 组织回归隔离 schema 验证（未合并、未部署）

- 在远端专用测试数据库 oi_manager_test 中克隆出临时 schema v3_org_verify_20261023，未触碰生产数据库；测试结束后已删除临时 schema。
- 组织相关回归 4 个测试文件全部通过，共 58/58：api-contract-layer.test.ts 41/41、organization-join.test.ts 10/10、organization-member-v3.test.ts 3/3、principal-transfer-v3.test.ts 4/4。覆盖申请/一键审批、邀请接受、组织隔离、学员档案并发、归档恢复、负责人交接与过期/冲突处理。
- 之前默认测试凭据导致的初始化失败已确认不是代码失败；改用配置文件中的独立测试库并显式设置 DATABASE_URL/TEST_DATABASE_URL 后完成回归。
- 全新 schema 执行历史 Prisma 迁移仍在 20260429_rename_to_id_v2 因旧列假设（userId 不存在）阻断；该历史迁移问题未在本轮修改，未执行生产迁移。
- 当前仍未完成浏览器双角色 E2E、生产迁移/回滚和 PR-07 灰度告警；本分支不执行 main 合并或部署。
## 2026-10-23 V3 组织申请全部历史筛选回归（未合并、未部署）

- 修正“全部”筛选的请求边界：前端不再把全部状态转换为默认待处理，服务端收到省略状态参数后返回全部申请历史；待处理、已通过、已拒绝、已撤回仍分别查询。
- Web 人类体验契约测试 25/25 通过，Contracts/Server/Web 类型检查和生产构建通过；提交 195bcfc8d 已推送当前 V3 分支。
- 数据库集成套件仍因远端测试库账号无效在初始化阶段无法执行，不计为通过；本次未执行数据库迁移、生产数据修改、main 合并或部署。
## 2026-10-23 V3 组织申请筛选契约收口（未合并、未部署）

- 申请中心的状态历史筛选已纳入共享 Runtime Contract：状态仅允许待处理、已通过、已拒绝、已撤回，申请身份仅允许学员或教练；未知查询值在服务端边界直接拒绝，不再静默退化为全部记录。
- Contracts、Server、Web 类型检查和 git diff --check 通过；数据库集成测试因远端测试库账号无效在初始化阶段失败，未计为通过。提交 8e52c43a8 已推送至当前 V3 分支。
- 本次未执行数据库迁移、生产数据修改、main 合并或部署；并行题目/OJ/评测脏文件仍未触碰。
## 2026-10-23 V3 组织申请历史筛选回归（未合并、未部署）

- 组织管理申请中心新增“待处理、已通过、已拒绝、已撤回、全部”状态筛选；筛选继续复用服务端分页查询，历史申请不再与待处理空态混淆，申请深链仍按当前筛选结果打开。
- Web 人类体验契约测试 24/24 通过，Web TypeScript 检查通过；提交 `299a268d1` 已推送至 `codex/organization-v3-pr00-20261021`。
- 本次未执行数据库迁移、生产数据修改、`main` 合并或部署；并行题目/OJ/评测脏文件仍未触碰。V3 其余完整验收门禁（浏览器双角色、迁移回滚、PR-07 灰度告警）仍未完成。

## 2026-10-23 V3 学员导入契约回归（未合并、未部署）

- 修复共享组织契约与实际学员导入预览响应不一致：预览项允许空消息，并补齐契约测试样例的必需姓名字段。
- 隔离 schema 组合回归通过：组织创建、组织加入/一键审批、学员详情归档恢复、负责人交接共 26/26；学员导入契约单项 1/1。
- 提交 49524e975；未修改生产数据库、未执行生产迁移、未合并 main 或部署，并行题目/OJ/评测脏文件未触碰。

## 2026-10-23 V3 学员状态闭环回归（未合并、未部署）

- 新增学员归档→恢复回归：验证 Membership 与 StudentProfile 同步进入 `archived`，恢复后均回到 `active`，且详情仍区分 `membershipStatus` 与 `profileStatus`。
- 远端独立测试数据库执行 `organization-member-v3.test.ts`：3/3 通过（组织隔离、档案 expectedVersion 冲突、归档恢复）。测试使用 `DATABASE_URL` 指向隔离 schema，并设置测试 JWT 密钥；未修改生产数据库。
- 最新测试提交 `934a23cca`，仅包含 `apps/server/tests/organization-member-v3.test.ts`；并行 OJ/题目相关脏文件和迁移目录未触碰。
- 当前仍未执行完整浏览器 E2E、生产迁移、`main` 合并或部署。
- 负责人交接回归新增 4/4：提议/待确认/接受、拒绝、过期和负责人指针变更冲突均验证成员角色、角色授权、学校负责人指针与账号全局角色；同时修复过期/失效结果在事务抛错后回滚、始终停留 `pending` 的问题，改为先提交状态再返回 409。Server 类型检查通过。
- 组织加入回归补充“一键通过”完整契约：学生申请审批返回 `success=true` 与数字 `membershipId`，成员激活；`organization-join.test.ts` 现为 10/10 通过（包含目录测试对全库历史数据的稳健断言）。


## 2026-10-22 V3 组织工作台与一次性注册链接分页收口（未合并、未部署）

- 提交 f4582f4c9 修复一次性注册链接列表静默截断；测试提交 cfbcdffe2 补充分页回归；提交 04c2805f6 补充团队列表截断边界提示：新增统一分页查询参数与响应元数据（page、pageSize、total、totalPages、hasMore），服务端按权限过滤后使用 count/skip/take，组织管理端增加“加载更多”。
- 组织工作台保留最近事项摘要，但同时返回作业、训练和比赛总数及 taskHasMore；教师端显示“总数量 + 当前展示最近事项”，不再把前 8 条误报为完整列表。
- 修复培训机构/教练工作室仅有横向横幅时审批传入 logoFileId=0 的问题，改为保留空值并沿用横幅草稿。
- 修复后重新验证：组织注册/创建 Server 测试 2 个文件 25/25 通过（使用远端独立 TEST_DATABASE_URL）；Web human-ux-productization 契约测试 23/23 通过；Server TypeScript 检查通过；Web Next.js 生产构建通过（仅既有 lint 警告）。git diff --check 通过。
- 最新功能提交为 4f0982dd0；测试提交 b96cba688 刷新已演进的前端契约断言，文档提交 c7b2a3eaa 记录 23/23 通过结果；学员详情按成员隔离、档案 expectedVersion 并发冲突独立测试 2/2 通过。
- 本轮没有数据库迁移、生产数据修改、main 合并或部署。
- 标准 Playwright 仍未执行（依赖隔离运行时准备与 pnpm 锁文件环境）；本轮未执行 Prisma 迁移、生产数据修改、main 合并或部署；并行 OJ/题目/一本通改动仍保持未暂存。



## 2026-10-22 V3 远端分支持续验收（未合并、未部署）

- 当前分支为 codex/organization-v3-pr00-20261021，最新提交 7633b0f37；并行 OJ、题目评测程序、协议和一本通迁移文件保持未暂存，未被本轮提交触碰。
- 静态门禁通过：架构清单、文档影响与文档检查、API 鉴权审计、导航巡检、UI 状态/组件/中文边界、Runtime Contract 层、Contest/Training 边界和架构进度校验均通过；Server/Web TypeScript 检查通过。
- 定向测试通过：组织发布开关 4/4；Web Feature Contract、组织品牌 API、品牌画布和分享地址共 45/45。
- 为隔离数据库测试，已使用远端服务环境中的独立 TEST_DATABASE_URL 检查 Prisma 差异，并仅在测试 schema 补齐当前 schema 缺失的 OrganizationCreationApplication.bannerFileId 字段、索引和外键；未修改生产数据库、未执行生产迁移。补丁应用后测试数据库结构可继续用于验收。
- 组织核心真实数据库测试使用 APP_ENV=test、COOKIE_SECURE=false、CSRF_REQUIRE_ORIGIN=false 的测试隔离设置，并以串行方式通过 32/32：组织创建 8/8、组织加入 9/9、组织注册 15/15。生产环境的安全 Cookie 与 CSRF 要求未放宽。
- 补充组织权限与隔离回归通过 40/40：组织创建、加入、注册、发布开关、平台组织访问和团队导入 6 个测试文件全部通过；团队、学校目录和比赛组织隔离再通过 42/42。
- Server tsc --noEmit 与 Web Next.js 生产构建通过；构建使用仓库现有二进制直接执行，远端 pnpm 包装命令因本地锁文件设置兼容性检查被阻断，未把该阻断误报为代码构建失败。构建仅保留已有 Hook 依赖和图片组件警告。
- 因此本记录仍不代表 V3 全面验收完成。尚需完整数据库迁移/回滚演练、三类组织双角色浏览器 E2E、PR-07 生产灰度/告警/回滚证据后，才能进入合并和部署评审；当前不执行 main 合并、生产迁移或部署。

## 2026-10-22 学员独立档案页与通用组织文案检修（未执行数据库迁移或生产部署）

- 管理端“查看档案”已改为独立路由 `/org/:organizationId/learners/:membershipId`，服务端新增按成员编号读取详情的契约接口；保留组织能力校验和教练归属权限，不把档案编号当作页面身份。
- 独立档案页支持编辑姓名、性别、入学年份、目标方向、标签和备注；更新可携带档案版本并发校验，明确不提供密码或成员状态修改入口。
- 详情同时展示组织内团队、作业、训练、提交计数及最近操作记录；统计按当前组织和当前 User 过滤，不跨组织合并。
- 学员端排行榜、比赛、首页任务提示改用组织类型文案，培训机构和教练工作室不再显示“学校/校内”措辞。
- 远端分支验证：Server/Web 类型检查、组织发布开关测试、Web Feature Contract 测试、文档检查、API 鉴权审计、导航静态巡检、UI 契约和中文边界检查通过；Web 生产构建已通过（仅有既有 lint 警告）。
- 本轮未执行数据库迁移、真实数据库测试、浏览器双角色验收、生产灰度或合并 `main`；并行 Judge/题库改动保持未暂存。

## 2026-10-22 组织管理员权限一致性检修（未执行数据库迁移或生产部署）

- 修复培训机构与教练工作室的 `organization_admin` 在学生/教师管理页无法使用负责人操作的问题：主教练筛选、教练转移、教师管理和归属校验现在与组织 Capability 规则一致。
- 修复组织管理员在团队邀请、团队成员、题单分享、团队导入、资源级教师资料和比赛提交展示中的岗位过滤，避免同一组织岗位在不同入口被旧学校角色判断拒绝或显示错误。
- 组织工作区恢复页的“学校”固定文案改为按组织类型显示学校、培训机构或教练工作室。
- 本次提交仅修改应用代码与文档；并行 OJ/题目/一本通改动保持未暂存，不执行 Prisma 迁移、main 合并或生产部署。


## 2026-10-22 通用组织负责人交接与创建品牌补全（未执行数据库迁移或生产部署）

- 负责人交接接口现在按组织类型读取唯一事实：学校使用 School.currentPrincipalMembershipId，培训机构与教练工作室使用唯一有效的 organization_admin 成员；提议、接受、拒绝、过期、并发失效和审计仍走同一 Serializable 事务，不允许在负责人事实不明确时猜测切换。
- 创建组织品牌改为头像必需、横向 LOGO 或横向横幅至少一种；旧的头像+LOGO 请求继续有效。创建申请新增可为空的 bannerFileId 关系与索引，审批通过、拒绝和撤销回收均覆盖三类草稿文件；品牌编辑的版本校验和图片安全校验保持不变。
- 已通过 Prisma schema 校验、Prisma Client 生成、Server/Web 类型检查、文档检查、文档影响检查和架构进度校验；本次仅提交代码与版本化迁移文件，未执行数据库迁移、未合并 main、未部署生产。并行 OJ/题目/一本通改动保持未暂存。


## 2026-10-22 通用组织工作区资料边界补全（未执行数据库迁移或生产部署）

- 培训机构与教练工作室进入组织工作区时不再查询学校扩展表：组织信息页改为读取对应的 OrganizationInstitutionProfile 或 OrganizationCoachStudioProfile，并沿用统一头像、品牌、成员、活动与能力边界。
- 通用组织可编辑名称、简称、地区、简介和联系人；学校专属的学校类型、办学性质、学制和公告只在学校组织显示，避免把通用组织伪装成学校。
- 新增通用组织工作区回归测试，验证创建、审核、读取和编辑全程不依赖 School 记录；组织 V3 核心组合 6 个测试文件、41/41 用例通过（组织创建 8/8、组织归属矩阵 3/3、组织注册入口套件 15/15、组织加入 9/9、工作区 4/4、平台组织权限 2/2），Web 组织品牌/表单定向测试 29/29（2 项跳过）通过。
- 三类组织入口均验证了公开入口隔离：培训机构需核验后进入公开目录，教练工作室必须显式发布；公开注册不会把通用组织伪装成学校，也不会把组织岗位写入账号全局角色。
- V3 PR-07 的生产灰度开关、外部告警和回滚演练仍未执行；本次未执行 Prisma 迁移、未修改生产数据、未合并 main、未部署；并行 OJ 抓取、题目评测程序和一本通迁移改动保持未暂存。服务端已加入 `ORGANIZATION_V3_ROLLOUT` 失败关闭开关，并以隔离数据库完成 4/4 开关边界测试；生产仍保持通用组织关闭。

## 2026-10-22 组织 V3 学员导入与归档边界补全（未执行数据库迁移）

- 学员管理新增已有平台账号的批量导入预览与确认：逐行区分可加入、已是成员、需要邀请和冲突，不按姓名合并、不创建账号、不重置密码；确认过程使用组织事务锁，重复提交只跳过已经存在的成员。
- 非管理员教师的学生列表、编辑、归档和教练归属读取统一按主教练或有效协作教练范围过滤；归档和恢复均保留原 Membership，并写入组织审计记录。
- 已通过 Contracts、Server、Web 类型检查与生产构建；契约测试仍受测试初始化数据库凭据无效影响，40 项测试在连接阶段跳过，未将其计为通过。未执行数据库迁移或生产部署。

## 2026-10-22 组织 V3 学员—教练归属切片完成（未执行数据库迁移）

- 新增 `OrganizationLearnerCoachAssignment` 与 `OrganizationStudentProfile.coachAssignmentVersion`，支持一个学员一个主教练及多个协作教练；写入使用组织—学员事务锁、版本校验、结束原因和审计记录。
- 新增组织成员契约和接口：查询、添加、结束学员教练归属；学生管理页新增“管理教练归属”入口，沿用现有 Capability 和组织上下文。
- Prisma schema、迁移文件、Contracts、Server、Web 构建通过；Web 构建仅有既有 Hook/图片优化警告。契约测试已加入边界用例，但测试初始化依赖本机 PostgreSQL，当前凭据无效导致套件在 beforeAll 之前退出，未把该结果计为通过。
- 本轮只提交组织 V3 文件；并行的一本通平台改动、提交引用修复和 OJ 抓取改动未暂存、未提交。迁移文件尚未在任何数据库执行，未部署生产。

## 2026-10-20 学校管理响应式表单已发布

- 创建、编辑学校复用标准内容区和分区，取消固定窄列；按实际内容宽度切换双栏/单栏，短表单规则保持不变。管理员编辑学校的品牌请求使用显式平台身份，校园入口继续使用组织身份及原有服务端权限校验。
- 实现 `e28c786`、`b6ce076` 已合并 `main`；Web 构建 `gEev59OCXAeH8XyZZD4hD` 发布至 3000，启动身份提交为 `b6ce076`、受支持且与实际 PID 一致。API、Worker、Executor 和数据库未变更，旧 Web 制品与配置保留用于回退。
- 34 项定向测试、类型检查、生产构建、界面/路由及文档门禁通过；候选和公网使用管理员在 2560、1920、1440、1280、1100、800、390 宽度检查两页，均无页面/控件横向溢出，草稿保留、品牌真实读取和图片调整取消正常，页面脚本异常及接口 5xx 均为零。验收未创建、保存学校或上传品牌文件；两次专用账号消息发送、接收、已读和回复闭环通过。
- 验收范围不等于全量 Web 套件通过；原有 `AppShell.layout.test.tsx` 有一项组织品牌图片替代文本的旧断言失败，该组件和测试本轮未修改。

## 2026-10-20 信奥一本通平台已发布

- 公网题库“其他题库”的来源平台及统一题号输入已支持“信奥一本通”；公开题面拉取、题号链接复用原有权限，不自动抓取全部题目。
- `main` 实现为 `bdfb3cd`，测试修正为 `183d2ce`。API 已提升到 3302，Worker/Executor 同步更新；Web 构建 `_-0duS9rK95zCwVjlmAsm` 已提升至 3000，四类运行身份均与实际 PID 一致。
- 100 项定向测试、生产构建与文档/界面门禁通过；服务器实际拉取 1000、1473，候选及公网桌面/手机完成平台选择、筛选和认证抓题，并通过注册与消息回归。没有导入整库、没有接通远程评测，也没有取得完整评测数据；本地评测仍须合法配置测试集。
- 本次无数据库迁移或存量数据改写；发布前备份已恢复校验。

## 2026-10-19 学校图片上传与自由画布已发布

- 创建申请、超管创建与品牌编辑共用文件选择和图片调整；保留原文件名，分别提示提交申请、创建学校和保存品牌。LOGO 默认完整保留原图，允许在 1.8:1～8:1 范围内连续调整画布；头像和 LOGO 的尺寸及服务端安全限制保持不变，无数据库迁移。
- 实现 `de7ddc0` 与测试修正 `406c3e1` 已合并 `main`；Web 构建 `VCluFGyheAI7IP9XDC2bq` 已发布，启动身份受支持且与提交一致。API 未变更。
- 单测 3 项、生产构建及类型检查、完整文档检查、文档影响检查、导航扫描和全局界面状态/组件/中文表达门禁均通过；此前图片编辑器门禁问题已在本轮解决。候选及公网浏览器均通过桌面 1440 与手机 390 宽度的实际头像/LOGO 草稿上传、自定义 2.75:1、边界 1.8:1/8:1、重置和网络失败后重试；双账号消息闭环亦通过。探针未提交学校申请或修改现有学校。

## 2026-10-19 顶栏滚动定位修复已发布

- 修复提交 `4b2ff21` 已合并 `main`；Web 构建 `_71MBB9C99_DhFb1Qycy9` 已部署。长页面滚动时顶栏保持可见，正文预留等高空间。
- 候选及公网专项浏览器验收均通过：1440、800、390 像素宽度下滚动 1200 像素，顶栏纵坐标均为 0；桌面侧栏收起、窄屏抽屉与焦点恢复正常，两次双账号消息探针均通过。
- 生产构建、类型检查和文档架构门禁通过。全局界面门禁仍报告原有图片编辑器的原生控件、硬编码样式及错误文案透传问题；这些文件与本轮基线一致，未将该门禁标为通过。


## 2026-10-19 学校根路径入口已发布

- 学校当前地址直接使用 `http://120.48.150.34/{学校地址名}`，注册页位于其 `/register`；旧 `/s/` 路径与修改前的地址均不保留、不重定向。正式库已删除旧别名表，当前品牌标识与成员、注册及邀请码数据保持不变。
- `main` 实现提交 `438b3c3`；版本化迁移 `20261019223000_organization_root_share_url` 已执行，Prisma 显示 116 条迁移全部应用。迁移前备份 `/data/backups/oi-manager/pre-root-slug-20261019/oi_manager_20261019_230015.dump` 已恢复校验；恢复库升级与空库安装结构签名一致，用户、题目、提交和学校品牌数量未变化。
- API 已提升到 3303；Web 构建 `N2M0zrfhKcq3YstF5M0dS` 已在 3000 运行。公网 `/csyz`、`/csyz/register` 返回 200，旧 `/s/csyz` 返回 404；候选及正式双账号消息探针均通过。本次未执行线上真实学校注册写入探针。

## 2026-10-19 组织注册、学校品牌与专属入口已发布

- 个人与学校共用平台账号注册；学校入口根据一次性邀请码或审核策略建立成员关系，账号角色不变。新增验证码、恢复码和数据库共享限流；品牌支持组织头像、横向 LOGO 和可选横向横幅，显示模式由组织品牌设置控制。
- 两条迁移 `20261019090000_organization_branding`、`20261019110000_organization_registration_auth` 已在正式库执行；Prisma 确认 114 条迁移全部应用。执行前的数据库备份已验证可恢复，隔离库升级与全新安装结构签名一致。
- 隔离环境通过注册、审批、品牌上传及权限测试；真实浏览器完成个人注册、恢复码重置、双学校切换和窄屏入口验证。正式发布使用 `main` 提交 `c0f0e01`：API 蓝绿切换至 3302，Web 构建 `8UjgjmVrOlgmeiQZREJK3` 提升至 3000，Worker/Executor 同步切换。公网学校入口、注册页和公开学校接口返回 200；正式 Web 的双账号消息发送、接收、已读与回复探针通过。线上尚未执行新的学校注册写入探针，不将只读检查等同于全链路生产验收。


## 2026-10-17 数字资源 ID 响应契约全局排查与发布

- 以线上 `API_CONTRACT_RESPONSE_INVALID` 日志和当前 Prisma 模型为起点，逐项核对共享响应契约与服务端实际序列化。已修正比赛、组织、团队、题单、题解审核、贡献、Carits、额度、AI 治理及评测程序等接口中的数字 ID 错配；外部平台题号、草稿、模板、候选任务等真实字符串身份保持不变。
- 前端相应视图同步使用正确类型，URL 参数在请求边界转成文本；评测程序工作台保留程序列表的明确视图映射。贡献审核的题目证据关联改用数字 ID 比较，避免合法记录被显示为无题目。
- 定向 Server 契约测试 44 项、Web 数字 ID 测试 7 项、Server/Contracts/Web 类型检查及生产构建通过；文档与架构门禁通过。完整 Server 集成套件尚有旧 UUID 测试夹具失败，不能宣称全量测试通过。
- 修复提交 `292a504` 已快进合入 `main`，API 蓝绿切换至 3303，Web 构建编号 `Og06qtGO_NwONNc9sJmw8` 已提升至 3000。候选和正式双账号消息闭环探针通过；正式入口认证后 11 个核心只读接口均为 200，API 最近观察窗口内响应契约错误为 0。此扫描不等于所有教师、管理员和写接口的全量业务验收。

## 2026-10-11 全库资源 ID 数字化迁移完成

- 已在维护窗口完成全库资源主键及关联字段数字化迁移；本次审计实际覆盖 110 个候选模型、410 个数字化字段和 386 个受影响外键。ResourceIdMigrationMap 保留 388,943 条旧 UUID 到新数字 ID 的永久审计映射。
- 隔离库迁移演练、结构校验、关系完整性校验、Prisma Client 生成和 Server/Web 构建均通过；生产数据库迁移已标记完成，prisma migrate status 为 up to date。迁移前备份保留为 oi_manager_numeric_backup_20261011。
- 题库、个人概览、组织、提交、训练、作业、博客、Rating、Carits、聊天和通知核心接口认证扫描均返回 200；本轮核心 GET/POST 探针没有 5xx，未发现 Prisma 类型转换或外键错误。
- Judge 运行时已统一将历史数据集清单中的旧 Problem UUID 通过 ResourceIdMigrationMap 在内存中解析为数字 ID，未改写清单文件或复制测试数据；执行队列、候选评估和副本派发在重启后的观察周期内无类型错误。
- 当前线上 Server、API Router、Worker、Executor、Judge 和 Web 均为 active。旧 UUID 不再作为新的业务资源 ID 使用，外部平台题号、远程提交编号和业务自然键保持字符串。


## 2026-10-08 V3 正式结构迁移完成（应用尚未切换）

- 经隔离演练、四项迁移校验和与新备份核验，正式 Prisma 已应用 `20261009121500`、`20261009122000`、`20261009122500`、`20261009123000`；未重新评测或迁移测试文件。
- 九张题目、比赛、提交、JudgeRun、训练历史表迁移前后记录数及摘要一致；对账报告为 `.run/single-home-v3/final-migration-before.json` 与 `final-migration-after.json`。
- 备份 `/data/backups/oi-manager/single-home-v3/oi_manager_20261008_090109_before_task_home_deploy.dump` 已核验，SHA256 为 `c0ae1b83e69ed72f02b507bbd9055791013b013b6e134ab017e611b6d28330cc`。
- 线上应用仍为 Main `4d762579`、Judge `b889db27`，保持 observe + legacy_local。节点预算、物理库存、逐题同步及 strict 实机评测尚未完成；正式结构迁移通过不代表 V3 完整验收或新版应用已部署。
- 本机十个旧源链接已经规范化；只读同步通道、数据卷标记和20GiB/70%策略候选配置已准备。现有Judge并发已核定为1，实际测试进程所在cgroup限为1.5GiB；正式Home与节点预算尚未导入，strict仍关闭。

## 2026-10-08 单题归属容量基础发布

- 主服务应用提交 `4d762579`、Judge 应用提交 `b889db2` 已快进合入两仓 main 并部署至既有目录；Judge 运行版本 `1.2.0`，精确 registry 协议包 `3.0.0`。Web 新构建 `AWk58FvqPi_bWDS7izaUr`。
- 经用户授权，正式执行三项追加迁移；空库与备份升级结构摘要一致，恢复库保留 20,270 个账号。独立恢复演练与线上迁移前后，九张题目、提交、JudgeRun、成绩、训练历史表摘要一致，不重评、不搬测试文件。
- 协议 55 项、容量/认证纯规则 13 项、真实 PG 集成 18 项、Writer 专项 19 项、Judge 存储 53 项及客户端/配置 15 项通过；Writer 专项使用 mock DB 和真实隔离文件/内核锁，不能代替真实 PG 崩溃验收。Server/Web/Judge 构建、文档/架构/鉴权和差异检查通过。
- 候选 3200 与正式 3000 页面 HTTP、构建 ID、公网 HTTPS 登录/健康、API readiness 通过；五组件身份均 supported。按用户授权未执行无关聊天或 UI E2E，不报告浏览器验收通过。
- **仍为 observe + legacy_local，strict 未启用**。只读数据库库存审计发现 118 道题尚无 Home/placement、物理库存未核验，不能默认导入。全 lane Home claim/result 栅栏、持久节点预留同步/回执、完整控制面 GC 根、比赛聚合容量及 72 项验收仍未全部完成；本次基础发布不代表整个 V3 完成。
- 正式备份：`/data/backups/oi-manager/single-home-v3/oi_manager_20261008_100805.dump`；迁移对账在开发树 `.run/single-home-v3/production-migration.json`，制品清单与上版产物保留在运行树 `.run/single-home-v3-release/`。

## 2026-10-08 本机运行身份发布

- 仅部署既有主机 `47.99.222.76`；���平台运行源码 `f00891ac`、Judge `846759c`，两仓 `codex/runtime-release-identity` 已快进合并并推送 main，部署以 main 提交为准。Web 新构建 `FO7zGLDzPEYtKhQ3tLjKv`，服务目录仍为 `/data/oi-manager-response-refactor` 与 `/data/oi-manager-judge`。
- API、Web、Scheduler、Executor、Judge 启动身份全部 supported，0600 私有文件的 PID 与 systemd MainPID 相同，摘要与 root 所有的 0444 清单一致，启动 UUID 独立。31 秒观察期间固定字段不变、observedAt 持续刷新；Judge metrics 实测采样 30 秒。
- Server/Web/Judge 构建、两仓各 5 项身份脚本测试、Judge 身份与采样用例、10 项运维测试、主仓文档/鉴权/架构门禁通过。Judge 全套首次 127/128 通过，旧 GC 用例 5 秒超时；构建结束后原阈值定向复跑该文件 17/17 通过，未改无关实现或放宽断言。
- 公网 HTTPS 登录和健康、稳定 API readiness 均 200；管理接口确认节点已注册、队列为 0、无告警。沙箱隔离测试 Accepted、文件库存 0→0，未创建正式提交、迁移或重评。
- 用户明确授权本轮跳过无关聊天 E2E，未报告浏览器/E2E 通过；浏览器下载不可达后已停止。机器证据保存在 `.run/runtime-identity-acceptance.json`，回滚包位于 `/data/backups/oi-manager/runtime-identity-20261008`。
- 仍保持 legacy_local。本能力不提供 drain、durable ACK、签名 CI 制品或跨机安全升级证明；其他节点未操作。

## 线上环境

| 项目 | 当前状态 |
|---|---|
| 正式入口 | `http://120.48.150.34`；学校入口为网站根路径 `/{学校地址名}` |
| Web | systemd 管理的 Next.js 构建，回环端口 `3000` |
| API | 稳定 Router `3002`，蓝绿实例 `3302/3303` |
| 后台与评测 | Scheduler、Executor、Judge 与 go-judge 按运行手册管理 |
| 数据 | PostgreSQL；生产变更只使用版本化 Prisma migration |
| HTTPS | TLS、HTTP 强制跳转和 HSTS 已生效；Secure Cookie 与 CSP 仍待完成，机器证据为 3/5 |

具体启停�����日志、备份和故障处理见 [运行手册](operations/RUNBOOK.md)；本文件不复制易过期的进程
PID、当前蓝绿槽或统计数量。

## 当前主要架构

- 身份：统一账号登录；校园身份由 OrganizationMembership 和组织档案唯一决定。
- 路由：个人使用 `/personal/*`，组织使用 `/org/:organizationId/*`，平台管理使用独立入口。
- Training：长期训练容器 + 完整阶段；阶段独立保存分组、成员、组级赛制、时长和题目。
- Contest：独立比赛聚合；私有比赛使用明确参与关系，不能由当前团队关系推断历史访问权。
- 活动查看：训练与比赛共用完整题目阅读器及 Markdown/PDF 正文、资源、提交和排名展示；训练额外保留阶段与分组查看范围。
- Problem/Judge：题目使用 Stable / Evolving 测试数据双槽；Submission、JudgeRun、JudgeAttempt 分层。
- 文档：长期事实必须写入领域唯一归属文档，并通过 `pnpm docs:impact-check`。

## 工程门禁

- `pnpm docs:impact-check` 负责代码到唯一归属文档的影响检查；`pnpm docs:check` 继续检查归属覆盖、���权、路由、模型、API 与架构库存。
- 架构迁移进度和债务数量以 [architecture-progress.json](architecture-progress.json) 的生成结果为准。


### 2026-10-28 作业草稿请求归回 Feature API

- 将作业草稿的基本信息、题目替换、学生名单保存和发布检查请求统一收口到 `features/assignment/api`，页面不再直接拼接业务接口；保存草稿行为和版本校验不变。
- 作业定向契约测试 5/5、Web TypeScript、架构边界检查和 `docs:check` 通过。
- main 提交 `e0b877f9ef97ff51a5d248a1459ad2cfda6b1501` 已通过 `pnpm deploy:production` 发布到 BOE；readiness HTTP 200/ready，API、Web、Worker、Executor、Judge、Agent 均 active，旧产物已清理。
- Judge 严格生产准入仍为 blocked（`legacy_local` / `observe`），本次不改变该状态。

### 2026-10-28 作业教师完成情况默认视图发布

- 教师打开作业“完成情况”时默认展示全部学生，不再只显示已提交学生；“已提交 / 未提交 / 全部”筛选、分页、批量操作和权限行为保持不变。
- 作业定向契约测试 5/5、Web TypeScript 检查和差异检查通过。
- main 提交 `a8ca6cedf3789a8135e38b3a087e1d327c28a803` 已通过 `pnpm deploy:production` 发布到 BOE；发布目录 `/opt/oi-manager/releases/main-a8ca6cedf378-20261028100852`，API readiness HTTP 200/ready，6 个核心服务 active，旧产物已按白名单清理。
- Judge 严格生产准入仍未完成，当前基线仍为 `legacy_local`；本次仅涉及 Web 视图默认值，不改变评测数据策略。

### 2026-10-28 题单批量编辑与排序发布

- 题单编辑入口明确为“批量编辑题号”，文本替换前展示新增、保留和移除摘要；就绪题目支持上移、下移，移动端操作区保持可访问。
- 题目选择定向测试 12/12、Web TypeScript 检查和差异检查通过。
- main 提交 `3f1d9c04793ffae0ee60a6ee9fa395c3fd24c611` 已通过 `pnpm deploy:production` 发布到 BOE；readiness HTTP 200/ready，API、Web、Worker、Executor、Judge、Agent 均 active，旧产物已清理。
- Judge 严格生产准入仍未完成，legacy_local 基线保持不变。

### 2026-10-28 提交编辑器本机草稿状态发布

- 提交编辑器新增本机草稿状态提示：保存中、已保存和保存失败；浏览器存储不可用时保留编辑能力，并提示用户复制代码。
- 修正训练课堂与共享提交编辑器静态契约，使其与当前 `SubmissionCodeDialog` 入口一致；定向 Web 契约测试 11/11 通过。
- main 提交 `11c51a6a39b7719d31430b339f4e1506b4b2caac` 已通过 `pnpm deploy:production` 发布到 BOE；Web/API/Worker/Executor 运行身份与本次提交一致，`/api/readiness` HTTP 200/ready，登录页 HTTP 200。
- 旧代码产物已按白名单清理，仅保留当前发布和 `.staging`；数据库备份保留在独立备份目录。
- Judge 严格生产准入仍未完成，当前仍为 `legacy_local`，不将本次发布视为 Judge 数据复制准入完成。



### 2026-10-28 个人主页继续练习入口发布

- 个人主页“最近提交”增加“继续上次练习”入口，使用原平台与题号回到个人题库检索，不创建新的练习记录，也不改变题目权限。
- 个人主页定向测试 12/12、Web TypeScript 检查和差异检查通过。
- main 提交 `c5e006671ac93deec5f501ad7912335c76016caa` 已通过 `pnpm deploy:production` 发布到 BOE；`/api/readiness` HTTP 200/ready，6 个核心 systemd 服务 active。
- 旧代码产物按白名单清理，仅保留当前发布和 `.staging`；数据库备份仍独立保留。


### 2026-10-28 个人与组织学习任务投影统一

- 个人主页与组织学生页现在复用同一组作业、训练、比赛任务投影函数，统一任务类型、状态动作、截止时间和作业必做题进度展示。
- 组织学生页继续按本人 `personalProgress.isComplete` 排除已完成作业；未完成作业显示完成进度和截止时间，任务排序继续使用统一优先级。
- 定向 Web 测试：共享任务投影 8/8、个人任务映射 3/3；Web TypeScript 检查和生产构建通过。
- 待发布提交：当前变更需经 `pnpm deploy:production` 发布后，补充 BOE readiness、Web BUILD_ID 和服务状态回执。

### 2026-10-28 作业草稿保存与发布检查收口

- 作业草稿新增统一“保存草稿”入口；“保存并检查”会先按当前脏区域顺序保存基本信息、题目和学生名单，再执行服务端发布检查。
- 多接口编排失败时明确提示部分草稿已保存，未保存输入继续保留；发布检查按时间、名单、题目和具体题目序号展示可执行提示，不透出内部诊断。
- 作业定向契约测试 5/5、Web TypeScript 检查通过。
- main 提交 `0d9b48c89e53291befd16a6dd2edfe8969867de2` 已通过 `pnpm deploy:production` 发布到 BOE；readiness HTTP 200/ready，核心服务 active，旧产物已清理。

## 最近发布

- **2026-10-08 Dataset V2 同机拆分部署**：2026-10-08 已在 `47.99.222.76` 同机部署：主平台 PR #18 合并提交 `ab5076fe`，独立 Judge PR #1 合并提交 `1b55d1f`，运行版本 `1.1.0`、协议包 `2.0.0`、WS `2`；保持 `legacy_local`。 主应用 `/data/oi-manager-response-refactor`、Judge `/data/oi-manager-judge`。正式迁移及 96 槽/784 对象元数据登记完成，1218 条提交、1222 条 JudgeRun 校验值不变；没有重评、迁移测试文件或新建正式测试提交。Server 构建、23 项单测、6 项真实数据库集成，Judge 98 项测试/10 项运维、严格双安装路径、文档与架构检查通过。集群无告警、节点审计/监控及沙箱冒烟通过，HTTPS/API 健康；Web 保留 `GnDaBhC2KwWDYQQmzVhdc`。浏览器 E2E 未执行、GitHub Documentation 仍有缺 TypeScript 的基线问题；replicated 未启用，启用前须发布匹配契约的 Web 并验收。两处旧质量触发器风险保留，未宣称该流程或跨机全面验收。

- **2026-10-08 Judge 独立仓库发布**：PR #16 合入 main，应用合并提交 `1c66e86b`；独立运行仓库 `carits/oi-manager-judge` 部署提交 `73dcaaf`（运行版本 1.0.1），固定协议包 1.0.0 / WebSocket 协议版本 1。主应用目录仍为 `/data/oi-manager-response-refactor`，Judge 单元已切换至 `/data/oi-manager-judge`，保留原测试数据目录和 go-judge 容器。旧 API drain 剩余任务 0，新 Judge 注册和消费、独立遥测写入正常。Server 构建和工作树依赖检查通过；Web 候选与正式发布探针通过，当前构建 `GnDaBhC2KwWDYQQmzVhdc`。不修改 Schema、不执行迁移、不重评历史提交。GitHub Documentation 因未安装 TypeScript、UI E2E 因原有活动表格门禁失败，未宣称 CI 全绿；远端文档门禁已通过。

- **2026-10-08 活动评测用户与头像发布**：应用提交 `d7579807` 已合入 main 并发布，评测人员表头改为“用户”，比赛提交传递真实账号头像，缺失头像使用 32px 居中首字圆形。9 项定向测试、Server/Web 类型检查及构建、文档影响与语言检查通过；候选 `3200`、正式 `3000`、HTTPS 登录页、API 健康与 readiness、新构建 `I8y9HZ6xoPzeK0X908Kzv` 均核对通过，已发布 CSS 与运行时头像契约确认命中。上一版 Web/API 产物保留，无数据库迁移；按用户要求不重跑无关 E2E 或聊天探针，未完成目标校园账号的真实页面验收。

- **2026-10-07 比赛自动状态同步修复**：应用提交 `d0128c76` 修复比赛详情在自动开始或结束时混用字符串 ID 与数字查询 ID 导致的 500；API 已发布，Web 产物不变。3 项定向测试、Server 构建、文档影响检查与差异检查通过。真实目标接口复验因 `platform_admin` 无该校园成员关系返回 403，尚未完成有权限账号与页面验收；未执行无关 E2E。

1. **2026-10-07 训练题目列表与活动评测表发布**：训练默认进入所选阶段、分组的题目列表；共享活动评测表明确列宽、头像、空状态和窄屏筛选。应用提交 `8a7ddac2`，Web 构建 `8J2dMRq3-f4-8YrNGt0WV` 已发布到 `3000`；API readiness、候选与正式端口、正式 HTTPS 入口及构建 ID 核对通过。无数据库迁移，保留上一版 Web/API 产物。按用户要求未重跑无关 E2E，发布聊天探针未执行。
2. **2026-10-07 题目管理与贡献流程交付**：五分区管理、OI 配置契约、原任务恢复及正式更新屏障修复已合入 main，并部署 Web/API；上线后真实管理页与发布探针通过，无 Schema 迁移或历史重评。应用合并提交 `b95b6da2`，详细证据见 [实施记录](development/PROBLEM_MANAGEMENT_WORKFLOW.md)。
3. **2026-10-06 Training 阶段编辑与名单流统一**：首阶段和后续阶段复用同一编辑器；创建时只有空的“第 1 组”，不默认加入学生或创建“全班”；团队成员进入现有组。提交 `b6f598a5` 已发布。
4. **2026-10-05 Training 容器与阶段模型**：训练收敛为长期容器，阶段成为完整课堂执行单位；私有活动改为明确参与关系。
5. **2026-10-01 HTTPS 恢复**：正式域名证书重新签发，安装自动续期与 Nginx reload hook，外部探针改查正式 HTTPS。
6. **2026-09-30 统一题目引用交互**：比赛、作业、训练和题单统一使用平台 + 题号解析及 ProblemListEditor。
7. **2026-09-28 TestSet 双槽与 UI Shell 收口**：TestSet Revision 退役为 Stable / Evolving；认证应用统一根级外壳。

## 历史

- [本次收敛前的状态快照](archive/history/STATUS-2026-10-pre-governance.md)
- [2026-09 及此前状态流水](archive/history/STATUS-2026-09.md)\n\n### 组织类型化资料收口（2026-10-24）

已完成公共组织公告字段、三类组织资料 Contract、服务端判别资料返回、资料首页/编辑页类型化字段及共享入口文案。待发布批次仍需执行完整构建、静态门禁和三类组织浏览器验收。\n
- 2026-10-25：题单与作业新增统一题目就绪检查、Stable 数据身份快照、题单作业预检和进度 CSV 导出；个人题单可保存待准备题目，组织教学场景严格拦截。

### 2026-10-28 题单选题与个人学习进展收口（已发布）

- 题目选择器新增“从题单选择”入口；读取用户有权限的题单后，仍通过现有题目身份解析、权限和评测数据就绪检查，不绕过业务校验。
- 个人主页成长记录新增“学习进展”摘要，展示已通过题目、尝试题目和累计提交；明确不把提交次数推断为掌握程度。
- 定向 Web 测试 25/25、Web TypeScript、架构进度/数据库基线和差异检查通过。
- main 提交 `35ed0450e12bfba7974e7aa7f3f5e5111b4e93e8` 已通过 `pnpm deploy:production` 发布到 BOE，release `main-35ed0450e12b-20261028121928`；数据库无待迁移，Prisma Client 已重新生成，readiness HTTP 200/ready，API、Web、Worker、Executor、Judge、Agent 均 active，旧代码产物已按白名单清理。F14 统一任务投影、家长端最小入口及 Judge 严格生产准入仍未完成。

## 2026-10-29 作业生命周期收口（已发布）

- 移除作业归档操作与归档筛选；历史 ARCHIVED 记录在迁移时统一为“成绩已发布（RELEASED）”，不删除提交、成绩、事件或题目。
- 作业题目清单在已结束/成绩发布后仍可维护；取消作业保持只读。
- 9cb8ca4a 已通过自动部署入口发布到 BOE；迁移、Prisma 生成、构建、切换及健康验收通过，数据库中 ARCHIVED 作业数量为 0。

## 2026-10-29 作业题目编辑与学生任务口径（已发布）

- 作业工作区对 SCHEDULED、OPEN、OVERDUE、CLOSED、REVIEWING、RELEASED 允许校正题目清单；CANCELLED 保持只读。
- 已发布作业题目编辑器接入统一题库/题单选择器，新增题目仍执行正式评测数据检查，历史提交与成绩不被改写。
- 学生首页和作业列表分离“进行中”与“即将开始”，并按本人必做进度和有效订正过滤待办；教师入口明确显示布置人和编辑题目。
- 通知中心区分首次加载、空数据、刷新失败和旧数据保留，避免网络失败误显示为空。
- BOE 当前部署提交：`e422f73f`，release `main-e422f73f2554-20261029083745`；通过 `pnpm deploy:production --cleanup`，readiness HTTP 200/ready，API、Web、Worker、Executor active。
