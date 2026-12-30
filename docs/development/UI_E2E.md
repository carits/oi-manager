---
status: current
audience: development
last_verified: 2026-10-25
source_of_truth: playwright.config.ts and e2e directory
---

# 全 UI E2E

## V2 收录交互专项

`pnpm exec playwright test -c e2e/v2-admission/playwright.config.ts` 在 Chromium/Firefox 的 1440px 和 390px 下运行真实收录审核页、申请历史、错误映射和未保存保护组件。传输适配器和 Next 路由被隔离替换，所有 API 必须由浏览器显式拦截；回环测试站点不连接数据库，未拦截请求固定失败。

覆盖读取失败重试、补充提交失败保留输入、重交和撤回的版本传递、审核证据展开、独立候选入口、退回原因必填、长标题和页面无横向溢出。2026-11-17 两种浏览器各四项均通过；这是组件交互证明，不替代真实账号授权、上传中断、跨机资产复制和故障恢复验收。部署与其余领域验证见 [V2 执行记录](../archive/history/development/V2_REPAIR_20261117.md)。

## 学员资料失败恢复专项

`pnpm exec playwright test --config=e2e/teaching-correctness/playwright.config.ts` 在桌面与 390px Chromium 中运行真实学员详情组件及共享未保存保护。仅身份/路由适配器和 API 被隔离替换，不访问数据库。断言非法输入无写入、503 后输入保留、写入成功但读取失败时只重读、取消恢复原值及确认保护；不将组件专项视为真实账号权限或全站 E2E 通过。

## 作业专项回归

作业专项独立使用 `apps/server/vitest.assignment-browser.config.ts`，不启动其他业务测试。先以 `NEXT_DIST_DIR=.next-candidate`、`BACKEND_URL=http://127.0.0.1:3102`、`APP_ENV=test` 构建本工作树候选；设置 `MARKET_BROWSER_DIST=.next-candidate`、`MARKET_BROWSER_FONT`、`MARKET_BROWSER_SCREENSHOTS`，并通过专用数据库身份守卫后执行。双浏览器覆盖1440×900、1920×1080、390×844的完成情况/题目切换、空名单、真实零分、按需勾选、固定选择列、公共提交详情、草稿保留和自动进度；截图在忽略的证据目录保存，同时检查面板与按钮边界，避免祖先裁切掩盖溢出。评测终态注入只证明进度投影，不代表真实沙箱判题。

## 个人主页回归

本人待办另有隔离专项 `apps/server/tests/personal-learning.browser.ts`，通过 `vitest.learning-browser.config.ts` 单独执行，不能混入普通纯测试。必须声明专用测试数据库身份，并先以 `NEXT_DIST_DIR=.next-quality-learning`、`BACKEND_URL=http://127.0.0.1:3102`、`APP_ENV=test` 构建候选 Web。运行时设置 `LEARNING_BROWSER_DIST=.next-quality-learning`；可用 `LEARNING_BROWSER_FONT` 和 `LEARNING_BROWSER_SCREENSHOTS` 指定临时字体与截图目录。

同一配置的 `training-learning.browser.ts` 单独验证训练实际提交：随机账号从个人待办以键盘进入原组织训练、原阶段、分组及题目，桌面、平板、手机分别打开编辑器，经真实 API 提交并检查数据库归属，再注入完成状态核对原记录和成绩投影。Chromium、Firefox 共六组视口流程仍计为一个集成测试。只使用专用库、隔离文件目录和回环候选服务，不启动 Judge 或后台调度；不能把注入的 Accepted 结果声称为真实沙箱判题。

### 新提交输入输出范围验收

2026-10-26 在同一专项增加练习与训练无文件 IO 选择、旧草稿忽略 IO 但保留代码及语言、迟到草稿不覆盖、失败保留编辑和成功自动打开详情的断言。OI 比赛通过真实管理接口赛前保存独立文件名，开始后入口锁定，题面与提交窗口保持相同只读说明；覆盖 Chromium/Firefox 的 1440、800、390px 训练流程和 1440、390px OI 窗口，保存中文截图并检查无横向溢出。

本次专用候选构建与该单条集成测试已通过；首次新增普通题目页面检查因夹具使用 `zh-CN` 而不是接口要求的 `zh` 失败，修正夹具后复用未变的候选重新通过。运行环境仅使用已核对的 `oi_manager_quality_20261025/test`、3100/3102 和隔离存储。另在独立 Judge 仓库验证真实本机沙箱的标准 IO AC、文件 IO AC、缺失命名输出 WA，以及基础设施失败的重试分类；两类证据分别记录，不将页面注入结果当作真实评测。

同一隔离专项还包含教师章节弹窗：桌面、平板和手机选择章节、设置选做、核对实际预检载荷与未选章节排除，正式数据缺失时显示阻断且不创建作业或测试槽；取消修改必须经过共享未保存保护。成功创建及分类、顺序、权限、重复题目和事务回滚由 `problem-list-assignment-selection.test.ts` 在真实隔离 PostgreSQL 中覆盖；该组显式替换物理就绪适配器，不能冒充真实 Judge 端到端验收。

其中 `personal-learning.browser.ts` 在数据库身份核对后创建临时学员和原作业订正，只启动回环 3100/3102，不初始化 Judge、后台调度或连接生产库。两个浏览器覆盖五种视口、真实 Cookie 登录、原组织题目深链、键盘进入、局部失败与重试和无横向溢出；该文件不提交代码、不触发评测，与上述训练提交专项区分。测试结束关闭候选进程并由专用数据库清理守卫回收夹具。测试凭据随机生成、仅保留内存，不启用认证 Trace。

`e2e/live/personal-profile-entry.spec.ts` 在 Chromium 和 Firefox 中串行检查两个工作区入口、五种视口、本人档案规范导航、菜单与移动抽屉关闭、Tab 键盘操作和局部失败重试。个人主页与成长记录均保存桌面、平板和手机截图；故障注入只在浏览器请求拦截层执行，不修改服务器数据。

通过 `E2E_LIVE_BASE_URL` 指向已构建的隔离候选 Web，凭据从 `PROFILE_ENTRY_USERNAME`、`PROFILE_ENTRY_PASSWORD` 注入。可设置 `PROFILE_HOME_SCREENSHOT_DIR` 保存截图；无中文字体的服务器可通过 `PROFILE_HOME_TEST_FONT` 提供仅测试浏览器使用的字体。字体路径必须在 Playwright 输出目录之外，避免测试初始化清理输出时失效。会话仅保存在内存，关闭 trace 和视频，结束后注销；不得在生产库运行 fixture 重置。

## 管理筛选回归

`management-filters.layout.test.tsx` 在 Chromium 和 Firefox 中用真实教师组件与共享学生筛选夹具检查五种视口，断言可见列数、标签关联、控件对齐、键盘顺序和无溢出。`ui-consistency-responsive.spec.ts` 同时访问教师、学生和申请页，避免只验学生页而遗漏教师页。

已有环境的只读验收使用 `e2e/live/management-filters.spec.ts`；凭据由 `MANAGEMENT_FILTER_USERNAME`、`MANAGEMENT_FILTER_PASSWORD` 传入，组织由 `MANAGEMENT_FILTER_ORGANIZATION_ID` 指定，不执行 fixture 重置或成员写入。可通过 `MANAGEMENT_FILTER_SCREENSHOT_DIR` 保存桌面、平板和手机截图；会话只保留内存，关闭 trace/video，不把凭据写进证据。

## 隔离

Playwright 不复用 `3000/3002` 开发服务：

| 资源 | E2E 值 |
|------|--------|
| Web | `127.0.0.1:3100` |
| Server | `127.0.0.1:3102` |
| 数据库 | 测试仅访问隔离服务 API |
| Next 构建目录 | `.next-e2e` |
| 文件存储 | `test-results/storage` |
| 测试数据 | `test-results/testdata` |
| 后台任务 | `DISABLE_BACKGROUND_JOBS=true` |

浏览器测试需预先启动独立测试服务。测试只使用其提供的测试账号和资源清单，不能使用服务端环境文件或数据库连接。`test:ui:prepare` 仅读取 `test-results/e2e-runtime.json` 和 `test-results/e2e-fixtures.json`，缺失则失败。旧建库、清库和灌数据流程已停用。下文涉及旧数据库的验收记录仅作历史参考。

## 角色与数据

固定角色包括超级管理员、平台管理员、学校负责人、教师、校园学生和个人学生。负责人、教师和校园学生覆盖组织工作区；普通用户角色按 workspaceMode 切换个人工作区，管理员工作区不进入个人或组织工作区。
`auth.setup.ts` 通过登录 API 生成 `storageState`，不提交 JWT、Cookie 或真实密码。

fixture 固定创建学校、团队、题目、题单、作业、比赛和提交。动态页面使用
`e2e/fixtures/routes.ts` 中的 ID 解析，不依赖开发库现有数据。

校园学生和个人学生分别拥有独立团队 fixture。个人团队使用 scope=personal、organizationId=null 和通用 user 成员关系；组织团队使用 scope=campus 与当前 organizationId。个人团队、首页和排名只显示 username，不得返回真实姓名、学校、职称或后台岗位。

## 全角色工作区隔离计划

workspace-mode.spec.ts 与 workspace-isolation.spec.ts 是全角色工作区切换和缓存隔离门禁；旧 /teacher/*、/student/* 地址由 middleware 明确返回 410，不再作为业务兼容流程测试。两者覆盖以下矩阵：

| 范围 | 校园模式 | 个人模式 | 跨模式访问 |
|------|----------|----------|--------------|
| 团队列表 | 仅本校 `campus` 团队 | 仅全平台 `personal` 团队 | 不得出现在对方列表 |
| 团队详情 | 校园姓名与学校 | 用户名与“个人模式” | 返回 `403` |
| 团队子资源 | 题单、训练、成员、邀请、申请 | 同左，但按个人作用域 | 返回 `403` |
| Rating 排名 | 学校排名接口 | `/rankings/personal/rating` | 错误模式返回 `403` |
| 做题量排名 | 学校做题量接口 | `/rankings/personal/solved` | 错误模式返回 `403` |
| 页面与缓存 | 岗位/校园导航与校园数据 | 全角色统一个人导航与个人数据 | 切换后清空旧缓存并重新请求 |

五种角色的个人 UI 冒烟访问首页、团队、排名、题库、题单、比赛和提交记录；个人学生额外覆盖
动态详情和写流程。
每个页面检查未捕获异常、控制台错误、意外 4xx/5xx、无限加载和横向溢出；旧端路径必须稳定返回 410。模式切换测试必须
先看到个人团队，再切换到校园模式并只看到校园团队，以防缓存串用。

`workspace-knowledge-flow.spec.ts` 检查个人账号、超级管理员和平台管理员从侧栏进入知识广场后保留各自的 AppShell 和身份。教师和校园学生的组织导航应无知识广场及社区分组。旧组织链接转到个人列表或原文，从知识广场切换到组织时打开组织概览。套件还必须覆盖真实已发布文章互动、匿名登录 `next` 返回、社区读取错误不冒充零数据、Blog 元数据字段触发未保存确认、管理员 `/account/*` Logo 直接回管理首页，以及已登录用户访问安全 `next` 时不经过身份选择页。

静态导航巡检同时识别 `window.location.assign()` 和 `window.location.replace()`；新增或修改硬跳转不能绕过不存在路由和工作区边界检查。静态门禁不能替代上述真实点击流程。

日常 `WorkspaceSwitcher` 的目标行为是客户端软路由：确认未保存内容后先验证目标账号/组织上下文，失败留在原页且保留 dirty 状态；成功后新 URL 到达前不得显示旧工作区业务内容。
`/identity` 的首次选择和失效恢复允许硬进入。隔离 E2E 必须分别覆盖取消、目标 403/组织失效、网络失败、个人↔学校和学校 A↔学校 B。

工作区切换专项回归还必须覆盖以下竞态，而不能只验证最终 URL：

- 选择当前工作区是 no-op，不请求预检、不清缓存、不改变 dirty 状态。
- 目标预检失败时，来源 URL、Auth 上下文、缓存和未保存草稿全部保持。
- 用户确认离开后，若在慢预检期间继续输入，导航前必须再次确认；取消后新增内容仍在，重新确认时不得重复预检。
- 连续发起 A→B、A→C 时，旧 B 响应即使最后到达也不能覆盖 C；断言切换 generation 生效。
- 已离开 A 后，A 请求产生的 organization-unavailable 事件不能把 B 或个人空间重定向到 `/identity`。
- `/auth/me` 网络失败进入可恢复降级态，不能把已登录用户改成匿名或错误清除来源会话。
- URL 已变化但 Auth 仍是旧上下文的窗口内，`RoleShell` 不得短暂渲染旧组织业务内容。

这些场景对应 UI-11（预检期间新增编辑）和 UI-13（迟到组织事件）等高风险回归。测试应同时检查
请求次数、确认框次数、页面内容和缓存作用域；单纯等待最终地址会漏掉数据丢失与跨组织闪现。

## 组织类型界面回归

个人组织页的创建弹窗必须对三类组织保持同一条提交链，同时按类型切换字段与术语：

| 组织类型 | 关键字段 | 组织内称谓 |
|----------|----------|------------|
| 学校 | 学校类型、学校性质、学制和所在地区 | 学生、教师、学校负责人 |
| 培训机构 | 培训方向 | 学员、教练、机构负责人 |
| 教练工作室 | 工作室方向 | 学员、教练、工作室负责人 |

组织类型创建测试验证默认学校、切换培训机构和教练工作室时，旧类型字段立即消失且当前类型文案正确；该测试不提交真实创建申请。三类组织的创建、审核、品牌、注册/邀请和切换闭环仍由 Server 组织回归与已认证组织路由套件分别覆盖。

## 套件

```bash
pnpm test:ui:smoke
pnpm test:ui
pnpm test:ui:headed
pnpm test:ui:live
pnpm test:ui:report
pnpm routes:audit
```

- `smoke`：Chromium 和 Firefox 的登录、权限、导航与角色核心流程。
- `test:ui`：覆盖 1440×900、1280×720、核心 CRUD、文件、Judge、Hack、比赛重测、活动内容快照、ICPC/OI/IOI 完整闭环和安全边界。具体规格数与用例数以 Playwright 实时收集结果为准。
- `headed`：本地可视调试。
- `live`：手动真实 OJ/Judge 探针，不作为合并门禁。
- `routes:audit`：扫描前端跳转表达式，生成 `test-results/navigation-static-report.json`；不存在静态路径、缺失动态标识和已知禁止父路径会阻断。

AppShell 响应式门禁在 `human-ux-navigation.spec.ts` 覆盖 `1440×900`、`1100×800`、`1099×800`、
`1024×768`、`800×900` 和 `390×844`。测试必须证明不存在 compact rail，桌面收起偏好可恢复、
窄屏抽屉不持久化，且 Logo 唯一、焦点恢复、背景滚动锁定和水平溢出检查均通过。
补充固定顶栏入口坐标、组织内 Shell DOM 连续性以及禁用 JavaScript 时的 Cookie 首屏用例。
`e2e/live/app-shell-scroll.spec.ts` 使用专用探针账号，在 1440、800 和 390 像素宽度下真实滚动长页面，验证顶栏仍位于视口顶部、正文预留空间、桌面收起及窄屏抽屉可操作；仅在浏览器内增加页面高度，不写业务数据。
Cookie 首屏用例先通过真实按钮保存偏好，再将 storageState 交给无 JavaScript 的独立 Context；
不能只等待 hydration 后的最终截图就宣称没有闪烁。账号菜单不再包含重复的工作区或业务入口。
旧 localStorage 迁移用例必须证明：只有缺失新 Cookie 时才导入；成功后旧键被删除；已存在 Cookie、非法旧值或
`e2e/live/organization-branding-canvas.spec.ts` 使用专用探针账号，在桌面与手机创建申请弹窗中验证头像裁切、LOGO 原图留白、自定义比例、边界尺寸、预览返回及上传失败重试。只上传短期品牌草稿，不提交创建申请、不创建学校；检查文件名、当前流程提示、图片解码和页面无横向溢出。
其他账号的旧键不会覆盖当前偏好。窄屏打开抽屉不得写入桌面 Cookie。

## 2026-09-28 发布证据

UI Shell 发布代码 `f04b0aa50adb8b0dfe95310f179378db25a1ac4a` 已通过 Web TypeScript、53 个测试文件
279 项单元/组件测试、production build、UI state、architecture、routes 和 docs 门禁。Web canary 及
promote 后生产消息闭环分别完成序号 368/369 与 370/371，线上 BUILD_ID 为
`TPv-g5acV9SKdg2qySdoI`。

发布消息闭环只证明 Web/API/Cookie/SSE 与提升链健康，不等价于本文件定义的多角色、双学校、dirty、
故障注入和多视口 Playwright。后续 Shell 或 Workspace 改动仍必须运行对应专项套件，不得引用本次部署探针豁免。

训练双角色套件必须用“平台 + 题号”完成创建，并跑通“完整首阶段 → 运行观察 → 添加完整后续阶段 → 原子切换 → 历史只读”。教师可按阶段调整分组、组级赛制和题目，并执行暂停、继续、延时、结束及聚焦；学生不刷新收到 SSE，只能读取自己已确认参加的阶段和本组题目。套件同时断言界面没有训练级赛制、训练总时长、结束训练、归档训练、旧设计器、模板或必做/选做。

## 真实点击巡检

`e2e/tests/internal-link-audit.spec.ts` 不只盘点路由目录。它使用负责人、教师、校园学生和个人学生的固定会话，从各自模块页实际点击可见内部链接，并继续检查已发现详情页的包屑与返回链接。

```bash
pnpm test:ui:prepare
pnpm exec playwright test e2e/tests/internal-link-audit.spec.ts --project=chromium-desktop --workers=1 --grep principal
```

按角色分别运行可避免完整巡检超过单次执行时间。失败时必须保留来源页面、控件文本、原始 `href`、最终 URL、截图和 Trace。路由或按钮改动不得只以静态扫描或构建通过作为验收。

## 页面规则

每个页面必须：

- 使用正确角色打开，不出现 404、未捕获异常或无限加载。
- 完成主区域加载，不产生意外 4xx/5xx。
- 紧凑桌面视口没有横向溢出、遮挡或控件错位。
- 列表区分加载、错误、重试和真实空数据。
- 表单覆盖必填、成功、服务端失败和重复提交保护。

测试禁止固定等待和主套件 `test.skip`。等待以可见元素、URL 或请求状态为准。

## Mock 与报告

外部 OJ 默认使用确定性 API Mock；本地模拟 WebSocket 驱动
`queuing → judging → accepted`。Judge 种子必须显式包含 `judgeConfig`、`TestdataFile` 和物理测试数据，
不得依赖开发目录或前序用例残留。Hack E2E 使用真实 go-judge 编译 STD/Validator，并用独立 WebSocket
消息验证有效数据入库和历史提交不重测。失败时保存 HTML/JSON、截图、视频、trace、控制台
异常和失败请求，CI 保留 14 天。

`rejudge-flow.spec.ts` 使用题目范围执行真实比赛重测，必须同时验证普通参赛者返回 `403`、
已完成本地提交进入 `queuing`、重复重测只计入跳过，以及未选择题目的历史结果不变。核心流程还固定验证：
终态提交即使没有测试点明细，详情页也必须显示最终 Verdict；已退役的远端归档 API 必须保持 404。

`activity-statement-snapshot-flow.spec.ts` 真实选择整场活动题面并验证管理员/参与者权限边界、参与者读取、
活动内 Markdown 编辑、不可变 revision、陈旧快照 `409 CONTENT_SNAPSHOT_STALE` 和已移除创建接口的 404。
页面检查还要求官方语言/格式共享行使用“官方中文/官方题面”等通用标签，不能借用第一道题标题误导其他列。

PR 冒烟在安装浏览器前先执行 Web 单测，失败即停止长时间的浏览器流程；`main` 推送和每日定时任务运行 Chromium 全量与紧凑视口。真实连通性
只在手动 workflow 中使用 Secrets，且不保存可能含凭据的 trace。

## 训练阶段容器 E2E

`e2e/tests/training-engine-flow.spec.ts` 固定覆盖：

- 创建页与后续阶段共用完整阶段编辑器，请求不包含训练级赛制、总时长或计划开始时间；
- 初始只有空的“第 1 组”，没有默认学生或“全班”组；空搜索不请求名单，团队卡片显示头像和名称，点击后成员全部进入当前组且不新增分组；
- 搜索结果最多显示 100 人一批，团队批量加入、多人移动、删除空组和禁止删除非空组都有明确反馈；
- 同一阶段不同组可使用不同赛制、题序和别名，切换组不丢失未完成题目行，学生只能读取自己组；
- 新阶段继承按业务顺序紧邻的上一阶段，保存不隐式开始；已结束阶段同序只读，待执行阶段对学生隐藏；
- 原子切换后旧阶段和已移出题目保持历史只读，运行中阶段延时必须走阶段命令；
- 查看阶段和分组时题目、进度、排名同步切换，排名请求失败不能残留上一范围数据；
- OI、IOI、ACM 返回各自排名语义；
- `390×844` 下阶段、分组、成员、题目和排名区域无页面横向溢出；
- 测试使用隔离服务、独立文件目录和生产式 Next 构建，不复用 3000/3002 服务。

校园私有比赛的专项测试还必须覆盖显式名单、直接加入、邀请接受/拒绝/过期、比赛结束后拒绝接受、后来入队者无旧比赛访问，以及原参与者离校后的精确历史访问。

## 学校多分区表单响应式回归

学校直接创建和编辑页检查 1920、1440、1280、800、390px 视口：只有一个主内容区域；宽屏分区并排，容器不足时堆叠；字段、地区选择、品牌控件和保存/取消均无横向溢出。改变视口不得清空输入，校验失败不跳转，取消仍回学校列表。测试不得为布局验收创建真实学校；组件浏览器夹具与已认证线上验收必须分别记录，前者不能冒充后者。

定向组件测试：

```bash
SCHOOL_FORM_BROWSER_TEST=true pnpm --filter web exec vitest run src/app/admin/schools/school-form.layout.test.tsx src/lib/applicationShell.test.ts
```

浏览器部分显式启用，普通单测不依赖 Chromium。可用 `SCHOOL_FORM_TEST_FONT` 指定仅用于验收的中文字体文件，`SCHOOL_FORM_SCREENSHOT_DIR` 保存截图；字体与图片不提交仓库、不影响线上字体。该夹具使用真实页面组件与样式，但不运行服务端授权或保存请求，不能代替管理员已登录的端到端测试。

已认证学校表单验收使用 `e2e/live/school-form-responsive.spec.ts`，管理员凭据由进程环境安全传入，不提交源码、不启用认证 trace。覆盖两页七种宽度、真实品牌读取、平台请求不携带校园 Header、草稿保留、取消图片时确认放弃，以及返回列表；不点击保存、不创建学校或上传图片。
## 2026-10-24 管理列表响应式基线

学生管理和组织申请页面新增桌面、平板、手机基线。四列筛选在 1100px 和 800px 降为两列，390px 降为单列；申请策略提示和空状态不再渲染大面积占位。浏览器测试同时检查 Tab、按钮、下拉框的焦点与可访问名称，以及失败后重试不被空状态覆盖。作业和训练只执行共享组件兼容回归，不修改业务页面。\n\n## 组织类型界面验收

浏览器验收需分别进入学校、培训机构和教练工作室，确认资料首页、编辑、公告、品牌、成员和邀请文案匹配组织类型，非学校不显示学校专属字段，并在桌面、平板、手机视口检查无横向溢出。\n
## 题库协作隔离验收

`e2e/live/problem-collaboration.spec.ts` 仅允许连接本机隔离 Web 3100，配套服务显式核对专用数据库及 `e2e` schema。三角色使用临时私有凭据，覆盖草稿授权、本人资产工作区、题单用途设置与移除、撤权拒绝访问；Chromium 和 Firefox 在 1440、800、390px 检查无页面横向溢出。截图不包含登录表单，不记录认证 trace；沙箱编译、数据执行、训练上下文和奖励结算必须分别记录证据，不能由页面入口可见代替。

## 程序贡献等待与撤权浏览器回归

`apps/server/tests/contribution-boundaries.browser.ts` 使用同一专用浏览器配置、隔离数据库、回环 API 和候选 Web。维护者、贡献者、普通用户随机凭据仅留进程内；双浏览器三种视口验证不能自审、待维护者启用、启用前无奖励、启用后状态、撤权隐藏草稿资料及本人程序仍可读。本人任务接口不能越权读取他人任务，管理员也不例外。

键盘操作、弹窗关闭、无横向溢出、无未处理异常和截图人工复核分别记录；真实 HTTP 审核和启用不等于真实编译及沙箱执行。多视口流程只计一个集成测试，不将其数量冒充独立测试数。

## 学习闭环候选浏览器验收

`apps/server/tests/personal-learning.browser.ts` 通过专用 `vitest.learning-browser.config.ts` 运行；仅连接已校验身份的 `oi_manager_quality_20261025/test` 隔离库、回环 API 3102 和候选 Web 3100，不启动生产 Judge 或调度器。候选构建目录必须为 `.next-quality-learning`，Cookie 凭据仅在测试进程内随机生成。

保留学生五种视口待办与原作业题目深链、章节作业三种教师视口和局部失败重试。在同一 Chromium/Firefox 集成流程增加教师矩阵低于目标筛选、明确勾选、切换筛选清空选择、实际批量订正目标分、巩固草稿创建与正式工作台跳转、已选学生回显、空题阻止发布检查、矩阵 503 不伪装空名单、无页面/弹窗溢出和无未处理异常。不得通过强制点击、隐藏溢出或删除断言通过；多视口流程不是多份独立测试。

已完成收件人另在 1440、800、390px 验证有效订正入口：不显示常规提交，仍能打开当前题目的订正编辑器；源码为空时不可提交，页面及弹窗无横向溢出。HTTP/数据库专项单独验证实际排队提交及终态通知的归属和进度。

该浏览器夹具验证真实 API 和隔离数据库事务，但不代表生产沙箱成功发布、训练提交归属或贡献奖励已验收；这些仍按质量清单分别记录。


## 数据市场当前访问与未知结果重试

`apps/server/tests/data-market.browser.ts` 由 `vitest.market-browser.config.ts` 独立运行。必须先核对专用数据库与 schema 身份，再使用 `NEXT_DIST_DIR=.next-quality-market`、`APP_ENV=test`、`BACKEND_URL=http://127.0.0.1:3102` 构建候选 Web。运行时显式提供 `MARKET_BROWSER_DIST=.next-quality-market` 和仅供测试的 `MARKET_BROWSER_FONT`；可通过 `MARKET_BROWSER_SCREENSHOTS` 保存证据。测试字体与截图不提交、不进入生产静态资源。

流程在回环 API 3102、Web 3100 使用随机临时凭据，覆盖 Chromium/Firefox 的 1440、800、390px，检查购买弹窗与页面无溢出、当前访问说明以及发布入口不再提供旧承诺选项。关键故障注入是在真实购买事务完成后丢弃响应，页面刷新后不得自动重发；用户重新选择原商品和使用范围并确认时必须使用相同幂等键。验证订单、授权和扣款各仅一次，成功后清除恢复记录且刷新仍可读取授权。会话存储不可用、损坏、账号及范围隔离由纯模型测试单独覆盖，不宣称关闭标签页或跨设备自动恢复。

中文字体必须成功载入后再检查布局并人工复核截图；方框文字的截图不能用作中文视觉验收。多视口双浏览器整条链只计一个集成测试，不虚报为多份测试。Server 的实际并发和迁移测试单独运行，不能由浏览器成功替代，也不能将隔离验收当作已经上线。

## 作业结果自动同步专项

专用配置 `apps/server/vitest.assignment-browser.config.ts` 运行 assignment-learning.browser.ts，使用带明确隔离身份的数据库及 .next-quality-market 新生产候选构建，后端3102、Web3100；不得连接正式存储或把旧产物当新结果。Chromium/Firefox覆盖1440、800、390px，原作业原题深链、语言交集、刷新后源码保留、学生评测中→待投影→已同步与教师矩阵自动更新，并断言无页面横向溢出、无未处理异常，保存中文字体截图。

浏览器通过实际提交API创建归属正确的提交，再注入受控JudgeRun终态检查异步投影；该项不是实际编译或沙箱判题证明。执行结果、失败和重跑须写入审查执行记录，不能因已有用例文件便宣称已通过。数据市场浏览器继续单独核对购买未知结果恢复、非空清单实际下载及字节一致性。
