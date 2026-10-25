---
status: current
audience: development
last_verified: 2026-10-26
source_of_truth: Vitest configs, apps/server/tests, package scripts
---

## 题库协作专项

`pnpm --filter server exec vitest run --config vitest.collaboration.config.ts` 覆盖授权、保守标签、教学设置及任务/组织归因。真实 PostgreSQL 使用独立 `vitest.collaboration-db.config.ts`，必须先核对本机、专用库名、账号和 `e2e` schema；测试在连接前及库内分别断言身份，不运行通用清库 setup，不允许指向正式库。

数据库用例重复并发通过/拒绝，要求唯一成功及另一请求冲突；验证撤权后台拒绝、题面失效审计、过期预览、人工保留、程序统一分页及单人教学用途增改删与幂等。正式迁移同时通过官方 baseline 空库初始化与备份恢复升级，签名证据保留在执行记录。专项通过不代替三角色浏览器业务闭环。

## Server 数据库隔离

Server 数据库测试使用专用 PostgreSQL 测试库内的 `test` schema，并保持串行执行。每个测试结束后，测试框架执行一次多表
`TRUNCATE ... RESTART IDENTITY CASCADE`，然后重新创建平台 fixture。不要恢复逐表清理的旧循环：它会沿外键图遍历 66 次，
每个测试额外增加约 4.5 秒，即使是纯单元测试也会受影响。禁止连接生产或共享库，即使 URL 带 `schema=test` 也不允许。

通用 setup 不再提供数据库默认连接。必须同时显式设置 `TEST_DATABASE_URL` 与独立核对的 `TEST_DATABASE_IDENTITY`（包含 host、port、database、account、schema 的 JSON）。仅允许 loopback、以 `oi_manager_test/quality/ci/integration` 开头的专用库及 test/e2e schema；连接后再次读取实际库、账号和 schema，存在外部 schema 外键引用时拒绝 CASCADE 清理。文件目录固定在当前工作树 `apps/server/test-results/integration/<库>/<schema>/`，不能借用正式 TESTDATA_DIR 或 STORAGE_ROOT。

`authorization-boundary.test.ts` 只保留不读写数据库的边界断言；真实规范岗位回归移至 `authorization-normalized-db.test.ts` 并保留全部原断言。纯测试入口为 `vitest.pure.config.ts`，不得为运行纯测试导入通用清库 setup。

`data-hack-boundaries-db.test.ts` 使用上述通用隔离守卫，覆盖贡献数据排队撤权/过期/重新授权、运行中及完成后撤权、额度释放/结算、重复终态、Hack 停用账号/归档题/失效组织关系、恢复队列 Reader 释放及后续任务不饥饿。程序和槽元数据为明确的前置夹具，执行结果注入只证明 Server 事务与权限边界，不代表真实编译、Judge 判题或成功 Hack 候选采用。对象清理仅针对核对后的隔离数字题目子目录，不触及生产或共享文件。

# 单元与集成测试

## 数据库隔离

Server 测试使用 PostgreSQL：

```text
postgresql://<测试账号>:<测试凭据>@127.0.0.1:5432/oi_manager_test_local?schema=test
```

`apps/server/tests/setup-env.ts` 必须在 Prisma 单例导入前设置 `DATABASE_URL`。测试不
使用 SQLite 或 `test.db`，因为事务、锁和 PostgreSQL SQL 行为需要与运行环境一致。

规则：

- 不在测试文件中覆盖为开发 `public` schema。
- 不直接创建未统一清理的 PrismaClient。
- fixture 使用唯一 ID，并按依赖顺序清理。
- 破坏性准备脚本必须拒绝无 schema、`public` 和非测试 URL。
- 清理或重建 fixture 前同时核对数据库主机、库名、账号和 schema 与预定隔离测试目标一致；仅看到 `schema=test` 或 `schema=e2e` 字符串不足以证明安全。

## 测试分层

| 工作区 | 重点 | 2026-08-24 快照 |
|--------|------|----------------:|
| Server | 认证、权限、事务、团队、题单、训练、OJ、安全边界 | 426 |
| Web | 登录角色、API 响应解析等 | 34 |
| Judge | 心跳协议、评测与 Hack 判定 | 6 |
| 合计 | Vitest | 466 |

测试数会随代码变化；命令和覆盖行为比固定数字更重要。

## 命令

```bash
# 全部工作区
pnpm test

# 单独工作区
pnpm --filter server test
pnpm --filter web test
JUDGE_ROOT=/data/oi-manager-judge bash scripts/run-judge-command.sh test

# 单个 Server 文件
pnpm --filter server exec vitest run tests/security-boundaries.test.ts
```

## 必测场景

- 匿名请求为 `401`，错误角色为 `403`，关闭的维护 API 为 `404`。
- 超管、平台管理员、负责人、教师、校园学生、个人学生权限差异。
- OJ 响应和日志不泄露 Cookie、账号密码或 Token。
- 多 Judge 不重复领取任务，ping/pong 会刷新活跃时间。
- 事务失败不留下部分学校、负责人、成员或状态数据。
- API 客户端正确处理 JSON、文本、空响应、HTTP 错误、超时和断网。
- Training Engine 必测 READY 开始、暂停/继续、整场到时结束、轮次到时等待、Scheduler/人工 CAS 竞争和禁止回滚；竞态至少重复 20 轮。
- Round × Group 有效题集、手工重分、待开始轮次隔离、SessionProblem 历史复用和跨 Session/Group/Problem ID 伪造。
- OI/IOI/ACM 动态排名必须只从已完成 JudgeRun 重算；暂停不累计 Session/Round 时间，整场与本轮延时分别生效。

全页面和业务闭环由[UI E2E](UI_E2E.md)覆盖。

导航静态巡检的路径匹配回归使用 `node --test scripts/lib/web-navigation-routes.test.mjs`。连续动态段、必需捕获段和可选捕获段分别校验；不得把真实组织详情路径误报为缺失，也不得以忽略测试文件或路径白名单掩盖错误链接。静态匹配不能代替模块路由权限及浏览器实际点击。

## 作业原任务提交归属回归

`apps/server/tests/assignment.test.ts` 使用当前数字资源身份及专用隔离文件目录，保留草稿、发布、时间、并发编辑、名单、提交、成绩、订正、人工完成和调度断言。补测完成后的有效订正可以提交；常规提交、过期订正、免做及移除名单仍被拒绝；原任务提交保留三项作业归属，重复终态通知不重复计数。个人练习从真实提交 API 创建，不带作业上下文，不能改变原作业进度。

夹具只在实际验证的专用数据库/schema 中清理；文件清理核对数字题目子路径和符号链接边界。题面记录本身仍使用模型声明的字符串身份，不把所有 UUID 一律当成错误。注入终态通知不等于真实 Judge 执行。

## 组织注册与账号安全测试矩阵

独立测试 schema 必须覆盖：个人与学校注册验证码单次、两分钟过期、三次失败、上下文隔离；学校邀请码七天过期、撤销、跨校误用、并发单次核销和批量上限；负责人及教师授权边界；审核制只创建待审申请；多校成员关系互不覆盖；恢复码一次使用且旧会话失效；登录风险触发验证码。浏览器补测学校品牌、键盘、窄屏和错误提示。禁止使用正式 public schema 或真实账号测试。

## 训练容器与阶段测试矩阵

`training-learning-flow.test.ts` 使用真实隔离 PostgreSQL 与 HTTP API 创建训练，覆盖本人待办、分组及未启动阶段隔离、题面快照、原训练提交与结果查询、重复通知、个人练习隔离、暂停/到时/结束、阶段切换历史只读、分组停用、训练撤权和组织成员/角色失效。文件写入与清理均使用已验证专用根目录和数字题目子路径；不借用正式测试数据。终态注入只验证归属和投影，不等于真实沙箱判题。

结合 `training-submission-window.test.ts`、`training-effective-problems.test.ts` 和 `personal-learning-feed-db.test.ts` 检查共享有效题集与待办规则。纯时间和快照测试可以使用纯测试配置；实际接口测试必须使用数据库身份守卫，不得混入无数据库配置。

测试必须覆盖创建期空名单与唯一“第 1 组”、空搜索不请求、团队头像和名称、团队成员明确加入当前组、多人移动、组级题目顺序和组级独立别名；同时覆盖稳定 SessionProblem、阶段 × 分组有效题集、题目移出后重加保持历史身份、待开始阶段对学员隐藏、显式切换、即时换组、暂停恢复计时、阶段延时、OI/IOI/ACM 动态排名，以及旧训练接口和设计器路由不存在。
## 贡献授权与程序审核边界回归

`apps/server/tests/contribution-boundaries-db.test.ts` 只能在双重身份守卫通过的专用 PostgreSQL/schema 中执行。保留真实 HTTP 并发提交审核及通过/拒绝竞争各三轮，必须恰好一个成功、另一个业务冲突，不允许 500、覆盖意见或额外激活。分别覆盖排队撤销、过期、重新授权与已领取检查撤权后的事实、重复终态和拒绝新操作。

三类组织各自执行有效归因、目录隐藏、成员/组织失效、审核、并发/重复激活、真实账本结算和冲正，不重算被冻结的历史归因。审核前的编译及验证夹具不是实际沙箱证据，不能混淆；数据生成和 Hack 需另列执行时点矩阵。

## 2026-10-24 UI 一致性回归

UI 收口批次除既有门禁外运行 pnpm ui:layout-audit、pnpm ui:state-check 和 git diff --check。审计报告必须生成且记录源码文件数和发现项；发现项按页面批次处理，不得把历史发现伪报为零。管理列表浏览器回归覆盖 1440×900、1280×720、1100×800、800×900 和 390×844，至少断言无横向溢出、筛选网格断点、可见标签、紧凑空状态、局部错误重试和键盘可达。\n\n## 三类组织回归测试

组织资料测试覆盖学校、培训机构和教练工作室的 Contract、公告、联系方式脱敏、编辑字段和导航文案；另验证未知类型安全降级为“组织”，不回退到学校。作业业务不在本轮修改范围。\n

## 数字身份与固定平台夹具

默认 Server 集成入口在连接及隔离 schema 双重守卫通过后，才允许清空专用测试表。固定平台夹具显式占用用户、组织及成员编号 1 后，按当前最大编号推进这三个测试序列，保证后续真实注册和创建接口使用自增编号时不冲突；这不是生产序列修复脚本。

夹具按当前 Prisma 字段分别处理：资源外键使用整数，文本归档引用和公开文本编号显式序列化，复合主键不额外伪造单列编号。认证请求使用 accountRole 和 organizationRole，不恢复旧 role 声明；测试令牌使用数字用户编号。表面相似的 UUID 可能仍是文件、租约或候选的合法文本身份，不做全局替换。

外部评测账号回归同时保留合法不存在编号的 404，并覆盖非法、非十进制、零、负数和溢出编号的 400。个人题面及题解覆盖 Markdown、PDF、共享范围和活动快照；数据库查询用数字身份，契约断言用各端点已有表示。质量证书回归核验同一语料不会误报变化，并保留严重事件失效及公共证据隔离断言。

全套失败与专项修复分别保存输入摘要、终态 JSON 和日志，不把局部通过换算成完整门禁通过；专用数据库测试的作用域限制不靠换用默认库、删除守卫或跳过断言绕过。

## 提交生命周期与完整测试数据夹具

`helpers/testdataFixture.ts` 只在已核对的专用数据库及其隔离文件根目录中创建成对输入输出、真实文件摘要和测试点，再通过现有 `ensureInitialTestSetSlots` 初始化正式数据槽。夹具不得用空用例、虚构哈希或只写数据库行冒充物理数据就绪；未开启数据贡献的题目不要求额外生成 Evolving，也不为测试擅自开启贡献能力。清理只针对本夹具创建的数字题目子目录，核对实际路径和符号链接边界，不删除根目录。

`judge-run-domain.test.ts` 覆盖创建时提交、评测轮次和尝试的原子性；缺少正式数据时，三者及 Reader 均不得遗留。结果只存于 JudgeRun/JudgeAttempt，Submission 不重新增加结果镜像。重试、过期 fencing 拒收、重测批次和最终比赛进入 HELD 的原断言保留。资源主键使用当前整数身份，仍为文本的操作者与归档引用按模型序列化，不恢复旧比赛 publicId 路由。

`local-external-judge.test.ts` 使用完整正式数据验证外部来源题本地排队、提交级文件 IO、非法路径拒绝，以及比赛持有 Stable Reader 后仍可使用其数据；`makeup-homework.test.ts` 验证团队管理者创建独立作业草稿、非管理者拒绝及结束时间规则。此类 Server 集成测试不运行编译器或真实沙箱，不能被记为实际判题或生产验收。

## 比赛积分数字边界回归

`rating-domain.test.ts` 使用数字 Contest 路由与当前模型分别构建整数资源、文本快照和复合岗位主键；不恢复已退役的 publicId。真实 HTTP 检查组织、全局及双范围的具体得分、积分变化及本人回执，重复结算、权限拒绝、较早比赛阻挡、调度和重放历史必须保持原断言。规则摘要失败不得留下部分榜单或积分事实。测试按既有受保护专用数据库入口运行，终态 JudgeRun 注入不等于实际判题。

## 题库与题单文件隔离回归

`problem-library-isolation.test.ts` 保留跨组织、学生、同校教师、平台及超级管理员的完整题库边界，覆盖草稿归属、公开列表、独立外部题副本、主题号分配、事务回滚和提交归属。数据库整数资源、文本操作者归档和仍为文本的题单条目分别建模，不放宽接口契约。

题单上下文补测未引用文件、测试数据文件、合法不存在编号及非法编号；分享撤销后题面与文件均不可访问。测试文件只记录本用例真实上传的物理路径，清理前核对专用根目录、实际路径和符号链接边界，仅删除拥有的文件，不递归删除存储或测试数据根目录。PDF 用例验证当前上传及下载权限，不代表完整文档渲染质量或生产验收。
