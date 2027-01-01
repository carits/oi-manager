---
status: current
audience: development
last_verified: 2026-11-17
source_of_truth: apps/web/src
---

# 前端架构

## 题库和活动的账号显示

题库所有者使用 24 像素圆形头像，点击头像或姓名筛选该用户的公开题目。活动评测记录使用共享的小号头像和账号名，保留个人资料链接。头像缺失和图片加载失败均显示首字。


训练和比赛共用 `lib/activityTime.ts` 展示时段、时长和倒计时。同一天只显示一次日期，跨日保留两个日期，长时长按天、小时、分钟拆分。日期输入与接口时间转换统一使用 `lib/localDateTime.ts`。分组详情按组隔离请求，切换后丢弃上一组迟到的结果。

活动题目阅读布局嵌入 AppShell 时，正文使用命名 section，不再创建第二个 main。课堂等待状态没有可见阶段时不渲染无意义的空分组、空赛制或不可用 Tab；已获授权的历史阶段仍按原规则可查看。训练报告使用现有 DetailDialog、筛选控件和排名矩阵，切换范围使旧请求失效；报告范围和列表分页分别管理，不将旧组数据冒充新组结果。

共享排名表的横向滚动区提供可聚焦的命名 region；窄屏不固定姓名列，避免其遮挡成绩与题目操作。横向滚动只发生在表格内，不扩大页面宽度。

题库列表在窄屏重排同一张表格的行。共享 `Table` 的 `stackOnMobile` 提供显式行和单元格语义及列标签，由调用页面定义卡片布局。桌面和窄屏共用题目链接、键盘操作与分页。

固定布局的管理表格可用 `Table.actionsWidth` 给操作列表头指定宽度，未传时沿用 156px。「我的题目」预留 14rem，容纳「继续编辑」和「检查与发布」及单元格内边距。

比赛与训练资料共用 activity-content 文件列表与配套文件展示组件，但整场资料列表和单题文件保持独立数据源。原附件 Tab 按上下文标为“比赛资料”或“训练资料”；当前题目右侧显示“配套文件”，无文件隐藏，窄屏在正文下方，AI 与提交控件的原有样式及相对顺序不变。资料请求用共享运行时 Contract，切换活动不得展示迟到的旧资料；训练切换分组不重置整场资料作用域。

API 请求超时覆盖响应头及完整正文读取，统一在 finally 清理定时器；外部取消与超时分别反馈，不因为超时自动重试写请求。详情页的局部保存错误不得替换整个编辑区或丢弃输入。

## 控件标签与静态审计

公告、评论和个人 PDF 上传使用持续可见的标签；比赛记录及解题思路编辑区提供独立可访问名称。布局审计逐个检查 Input/Select/Textarea 的嵌套 label、htmlFor/id、FormField.label 与 aria 名称，不再用“同文件有一个标签”代替全部字段。隐藏文件入口不当作可见字段。报告附具体控件与行号，仅标记需核实的静态风险；父级宽度、固定定位或全局色板声明不能直接当作缺陷机械删除。回归命令：`node --test scripts/lib/ui-control-labels.test.mjs`。

原17处告警的核实、修复和剩余风险见[字段标签审计记录](../archive/history/development/UI_AUDIT_LABELS_20261026.md)，静态风险计数不能代替真实缺陷和页面验收结果。

## 管理列表筛选契约

教师与学生管理统一使用 `ManagementToolbar filters`、`filterGrid` 和逐字段 `FormField`，不得直接把全宽 Input/Select 放入旧 Flex 工具栏。桌面按实际字段数分配列宽，1180px 以下两列、760px 以下单列；计数独立展示。布局审计会阻止缺少网格或可见标签的管理筛选；浏览器回归同时覆盖教师和学生，不能只验证其中一页。

## 经济系统 Feature 边界

- `features/carits` 只负责 Carits 双式账本读取与审计投影。
- `features/evaluation-credits` 只负责评测资源额度、套餐和购买命令。
- `features/account-wallet` 可以组合上述两个 Feature 的 UI，但不得定义新的“统一钱包”业务 DTO，也不得直接访问 API URL。
- Route 与校园管理页面只从各 Feature 的根 `index.ts` 装配，禁止重新引入 `components/wallet`。

## 页面与布局

页面位于 `apps/web/src/app`，按角色目录组织。每个角色 layout 使用 `RoleLayout`：

- 未登录跳转到对应登录入口。
- 已登录但角色错误时回到自身角色首页。
- 学校负责人继承教师页面。
- 平台管理员不会通过 `super_admin` 判断获得超管页面。

导航集中在 `config/navigation.ts`。根级 `Providers -> RoleShell -> AppShell` 为认证应用区提供唯一业务壳层；
个人、组织与账号路由的 layout 只保留各自服务端访问边界，不再重复创建 Shell。

组织侧栏和移动抽屉共用同一套导航，均不显示知识广场。生成知识文章链接时，普通账号使用个人路径，全局管理员使用各自的管理路径。

`AppShell` 使用固定位置的全宽顶栏，页面滚动时始终可见；外壳预留顶栏等高空间，正文不被遮挡，且不依赖外层滚动容器的吸顶行为。唯一品牌与工作区切换在左，消息和通知固定在右；侧栏展开、
收起均不移动顶栏入口。账号身份卡菜单从“个人信息”开始，保留账号安全、平台绑定和退出，不重复提供“个人主页”或工作区入口。个人主页本身保留：普通账号个人工作区首页为 `/personal`，全局管理员主页为 `/profile/user/:userId`，不创建个人工作区。本人账号档案路径规范导航到统一主页，他人和组织成员档案仍保持各自只读语义。
组织访问边界位于 organizationId 层，模块切换只替换内容；服务端数据接口继续独立鉴权。

平台主品牌使用 `apps/web/public/logo.png`：个人、平台管理、通用认证页和身份选择页展示平台标识。组织工作区优先显示当前组织配置的横向 LOGO，工作区切换器显示组织头像；品牌缺失时使用组织名称与统一占位，不误用其他组织的素材。
品牌图必须保持原始宽高比和完整边界，不得裁切、拉伸或叠加第二个可聚焦品牌入口；替换素材时应先去除画布背景并核对桌面与窄屏显示。
校园信息页标题旁的方形标识使用学校头像，头像缺失或加载失败才显示校名首字；顶部横向 LOGO 不复制进方形标识。组织专属登录页位于根路径 `/{学校地址名}`，注册页位于 `/{学校地址名}/register`；根路径平台保留词不可作为学校地址。修改后旧地址立即 404，不提供旧链接重定向。未登录进入组织工作区时，服务端按组织 ID 查当前地址再跳转。组织专属登录页在横向 LOGO 可用时省略重复组织名和进入提示，同时保留无障碍页面标题。


响应式形态仍只有 `>=1100px` 的 232px 完整侧栏与 `<1100px` 默认关闭的模态抽屉，不引入图标 rail。
桌面展开/收起偏好以非敏感 Cookie 按 userId 在当前设备共用，由根布局读取并传入首帧；
CSS 媒体查询负责 JavaScript 执行前的形态，viewport Effect 只负责交互，不再修正桌面初始宽度。
无新 Cookie 时首次访问默认展开。旧版按角色/学校拆分的 localStorage 偏好只迁移一次：客户端仅在
Cookie 缺失时读取可确认的旧键，写入按账号统一的新 Cookie 后立即删除旧键；它不参与服务端首帧授权，
也不会覆盖已经存在的新偏好。
抽屉开关不持久化；打开时锁定背景滚动并令顶栏和正文 inert，关闭时恢复原状态和焦点。
只有用户主动操作启用几何过渡，刷新、切页和断点同步不播放；减少动态效果偏好关闭过渡。

日常工作区切换采用带未保存保护的客户端软路由：先确认离开，再用目标组织 Header 对 `/auth/me` 做无副作用权威预检；
预检成功后才清理旧作用域缓存并导航。目标学校拒绝或网络失败不得触发当前学校身份回收，dirty scopes 也不得提前清空。
切换流程用 generation/fencing 拒绝旧请求迟到提交；组织不可用事件必须携带来源 organizationId，
与当前 URL 不匹配的事件一律忽略。预检期间若用户继续编辑，导航前重新比较 dirty revision 并再次确认，
但复用已经成功的目标授权结果；取消后保留新增编辑。URL 表达目标工作区，`/auth/me` 返回的账号/成员关系
表达当前权威上下文，Workspace Directory 只负责发现，三者不得互相替代。
`/identity` 只承担首次选择和身份失效恢复，仍可使用硬进入。阶段状态与验证范围见 [UI Shell 实施记录](../archive/history/development/UI_SHELL_ROLLOUT.md)。

这个分层源自账号身份与组织身份拆分后的 SSR 回归：全局账号角色始终可能只是 `user`，组织角色必须由
URL organizationId 与显式 `X-OI-Organization-ID` 在服务端实时解析。不能通过让组织页面接受全局 `user`
来绕过授权，也不能把目录条目里的展示角色当成服务端访问凭据。
资源 ID 在 JSON 响应中按运行时契约保留数字类型；URL、路径参数和部分请求体中的 ID 可以是规范十进制字符串。
工作区当前项判断须统一两侧表示，再比较身份，不能直接用 `number === string`。
前端契约测试使用真实数字资源 ID；只有明确声明为文本身份的领域对象继续使用字符串。
公网 HTTP 页面不保证提供 `crypto.randomUUID()`。浏览器业务代码生成请求键和本地临时 ID 时统一使用
`createClientUUID()`，由其优先使用 Web Crypto 并在受限环境降级；服务端中间件不属于该约束。

账号级 UI 能力集中在 `lib/capabilities.ts`。全局管理员工作区、个人/校园工作区、全量评测记录、
组织管理和平台密钥入口只能通过 `hasAccountCapability()` / `isGlobalAdministrator()` 判断，业务组件
不得重复拼接 `super_admin || platform_admin`。资源归属、比赛管理权、题目编辑权等动态能力仍以
后端响应和权限 API 为唯一事实源，前端能力矩阵只能决定入口展示，不能替代服务端鉴权。

业务页面静态内联样式已清零，动态尺寸、坐标和 CSS 自定义变量的受控例外见[设计系统](DESIGN_SYSTEM.md)。当前由 `AppShell`
独占普通页面的宽度、边距和导航；迁移中的旧页面通过 `data-page-host` 兼容层去除第二层
页面边距，新增和已迁移页面使用 `PageFrame`。
训练详情等全宽工作区通过显式 layout variant 获得空间，不在业务组件内部重新创建整页
Header、背景和最大宽度。

业务表格应复用统一表格组件以保持键盘、窄屏和语义一致；表面与行悬停颜色使用设计令牌，不在单个 Feature 样式中硬编码白色或灰色。

## 管理编辑与浏览器历史保护（待整体验收）

题目管理分区保留已访问编辑面板；运行数据刷新与编辑基准分离，晚到响应不重置未保存输入。
共享未保存保护覆盖链接、工作区切换、页面关闭及浏览器前进/后退；历史状态追加索引时保留 Next 原字段，
用户取消离开后恢复原页面，确认前重新核对编辑指纹。
任务查询采用串行、有界轮询；离开作用域、权限拒绝或终态后停止，未知写结果只能查询原任务。
这轮全局历史保护改动尚未通过后续整体回归，不能以首批题目测试代替各页面的导航验收。

## 组件层次

| 层次 | 目录 | 职责 |
|------|------|------|
| 页面 | `app/` | 路由参数、页面编排 |
| Feature Slice | `features/<feature>/{api,model,ui}` | 业务 API、状态模型和完整交互；从根 `index.ts` 或根级按页面公共入口导出 |
| 组合组件 | `components/organization-pages` | 跨 Feature 页面编排，不拥有已迁移领域事实 |
| 通用业务 | `components/business` | 用户管理、地区等跨页面能力 |
| UI | `components/ui` | Button、Pagination 等基础控件 |
| 数据 Hooks | `hooks/data` | 缓存、加载、错误和刷新 |
| Contract Client | `lib/apiClient.ts` | 认证、作用域、超时及共享 Runtime Schema 校验 |

## 外部 OJ 平台展示

平台选项、显示名称、精确名称输入与原题链接统一由 Shared 注册表派生，页面不得另建平台清单。
“信奥一本通”使用 `ybt`，展示中文名称；题库来源和“平台 + 题号”输入共享该身份，原题链接只接受正整数题号。
题面抓取能力不等同于支持远程评测或具有完整测试数据，界面不能因为抓取可用就宣称可以评测。
能力边界见[题目与外部 OJ](../architecture/modules/PROBLEMS_AND_OJ.md#信奥一本通)。

## 用户信息与诊断信息边界

数据库、API、并发控制和数据一致性字段不能直接进入界面。Domain/API 数据必须先经过显式
Presentation Adapter，再分别进入用户信息或诊断信息通道：

- 用户信息只表达业务事实、影响和可执行动作。业务枚举、评测结果、平台、角色和状态必须使用完整
  mapper；未知值返回通用业务文案或省略，严禁回退到原始输入。
- `revision`、内部 ID、哈希、fencing token、slot、canonical 标识、原始枚举、协议 key、契约名和
  后端原始错误只能进入日志、遥测或有权限且默认收起的诊断区域，不能作为标题、状态、Toast、表格值
  或导出字段。
- `ApiError.userMessage` 是业务组件唯一可展示的错误字段；`debugMessage`、原始响应和校验详情只用于
  诊断。未知错误采用固定、可操作的安全文案，不根据后端 `message` 猜测是否适合展示。
- requestId 只在用户主动展开或复制诊断信息时出现。原始 JSON 不得直接渲染到 JSX；需要展示的证据
  必须转换为结构化业务摘要。
- CSV、下载包、通知和浏览器错误页同样属于呈现边界，不能绕过上述规则。

`scripts/ui-language-check.mjs` 扫描完整 `apps/web/src`，并由 `pnpm ui:state-check` 和文档工作流执行。
新增 mapper 必须用 `FUTURE_INTERNAL_VALUE` 验证未知值不会穿透到展示结果。长期约束见
[用户界面表达规范](UI_PRESENTATION.md)，历史整改范围和验证证据见
[前端呈现边界审计](../archive/history/development/UI_PRESENTATION_BOUNDARY_AUDIT.md)。

Assignment、Blog、Submission、Contest Rating、Solution Review、Problem、Contest、Training Session、Chat、
Organization Account、Notification、Workspace、Auth、User Profile、Team 与 Data Market 已迁入
Feature Slice。路由和跨域组件只能从 `@/features/<feature>` 根入口或根级按页面公共入口引用，不得深层导入
`api/model/ui`，也不得在 `components` 下重新建立同名业务目录。根级按页面入口用于保持 Next.js 路由的切块
边界，避免一个聚合 barrel 将同一 Feature 的全部管理工作台装入首屏。

训练前端只呈现“长期训练容器 + 完整阶段”模型。创建页填写训练名称和说明，并使用与后续阶段相同的阶段编辑器配置首阶段；每个阶段独立配置时长、分组、成员、组级赛制和题目。运行页展示当前阶段、历史阶段和下一待执行阶段，教师通过明确命令开始、暂停、继续、延时、结束或原子切换下一阶段。课堂顶部的阶段与分组范围是题目阅读器、进度矩阵、未提交名单、提交详情和聚焦操作的唯一选择状态；教师可切换各组，学生只能看到自己参加的组，单组不渲染分组 Tab。所有进度、草稿、提交和覆盖配置使用稳定的 `sessionProblemId`；分组和题目分配使用当前阶段身份，不得恢复训练级稳定分组或旧设计器路由。前端通过 `features/training-session/api` 调用共享运行时契约，SSE 作为登记的原始传输；题目添加只允许共享的“平台 + 题号”组件，不恢复题库浏览或题单选题。

普通题目、比赛与训练共享 `ProblemReadingSurface`：仅在两个以上可访问题面时显示
140×32px 的左对齐选择器，零或单版本直接阅读；已有权限允许的“编辑题面”与选择器同处工具栏。
所有场景不保留常驻版本侧栏。普通题目的题面管理按需打开，规则见
[题目领域文档](../architecture/modules/PROBLEMS_AND_OJ.md)。比赛、训练只展示其 API 允许的活动版本，
不因此读取个人或公开题面列表；比赛专用正文、训练冻结快照和文件鉴权保持不变。

比赛、训练和作业的基础编辑弹窗只管理活动元数据、题目顺序、别名和分值。活动页面不提供
个人题面或题解的创建、派生、删除和共享入口；题面通过独立“题面选择”矩阵选择，题解通过
当前题目的“题解选择”弹窗选择。只有 `training.isAdmin` 用户显示活动快照编辑入口，编辑
Markdown 或替换 PDF 后必须刷新到新的不可变 revision。

比赛与训练的题目查看必须直接使用 `ActivityProblemReader`，其中央阅读面与普通题目共享 `ProblemReadingSurface` 和 `ProblemReadingHeader`：左侧只显示 A…Z、AA… 序号的自适应矩阵，完整题名留在中央题头和悬停说明中。中央题头采用“序号 - 题目标题”，来源文字或链接紧接标题并在同一行按基线对齐；窄屏或长标题只在空间不足时自然换行。中央按“题目身份与可点击来源 → 限制信息 → 题面工具栏 → 正文”分层，信息栏与纯白正文以背景和细线区分。工具栏在中央列全宽左对齐，选择器宽 140px、高 32px；仅正文使用 1rem 字号和 1050px 最大宽度。来源由领域层按活动可见性提供，隐藏时不生成文字或 href；Carits 链接还需遵守当前身份的独立题库访问边界，无该权限时只展示来源文字。右侧操作区及其响应式轨道保持不变。比赛与训练的 Markdown/PDF 题面、题解统一使用 `ActivityDocument`，领域外层不得另设正文字号和版本栏样式；训练在内容区外增加阶段与分组范围，活动权限和命令通过适配参数传入。

## API 契约与响应

账号认证与资料能力由 `packages/contracts/src/auth.ts` 和 `features/auth` 共同形成唯一边界。登录、注册、
`/auth/me`、退出、资料更新、改密和退出其他设备必须经 `authApi`；布局和业务组件从
`@/features/auth` 读取 `useAuth()`，不得重新创建认证 Context、直接请求 Auth JSON 接口或在页面内声明账号 DTO。
头像上传是 multipart Raw Transport 例外，仍由 Auth Feature 封装。Server Session 在使用 `/auth/me` 同型数据前
执行 `CurrentAccountSchema` 校验；可选兼容字段只能在共享 Contract 中显式登记，不能依赖 Zod 未知字段透传。

公开账号/校园成员资料和身份链接统一由 `features/user-profile` 提供。页面不得直接调用
`/api/users/:id/profile` 或自行声明资料 DTO。该接口属于上下文契约：个人上下文只暴露账号公开字段，显式
Organization Header 才能选择当前组织内的学生/教师 Profile；链接组件根据当前工作区生成相同语义的资料 URL。

账号工作区目录由 `packages/contracts/src/workspace.ts` 定义，浏览器只能经
`features/workspace/api/workspaceApi.ts` 的账号级 Client 读取。身份页、切换器以及 Blog、Problem Hack、
组织管理、Data Market 等消费者不得再次声明 `WorkspaceSummary` 或直接调用 `/api/workspaces`；校园页面发起
该请求时也不能继承 `X-OI-Organization-ID`。

团队领域统一由 `packages/contracts/src/team.ts` 与 `features/team` 形成边界。列表、详情、成员、邀请、
加入申请、公告和负责人转移不得在页面或组合组件内直接请求 `/api/teams/*`，也不得重新声明 Team DTO。
头像上传属于 multipart Raw Transport 例外，但仍必须由 Team Feature API 封装；团队比赛、训练和题单的
聚合展示属于跨领域组合，不应被塞入 Team Contract 伪装成团队实体字段。

数据商品、授权、购买和质量事故统一由 `features/data-market` 与 `packages/contracts/src/data-market.ts`
管理；页面不得直接拼装价格或绕过 Contract。列表消费标准分页包并使用共享 Pagination；不同账号或翻页后的旧响应不得覆盖当前结果。购买前先保存并回读当前标签页的账号隔离恢复记录，未知结果跨刷新复用原键，不自动重发；存储失败时禁止继续购买。失败提示不能被空列表文案替代。题目、版本和比赛选择属于跨领域读取，但必须由该 Feature
的 API 层集中适配，UI 不直接访问通用 Client。

跨端 DTO 的事实源位于 `packages/contracts`。一个 Endpoint Contract 同时声明方法、作用域、请求、查询和成功
响应 Runtime Schema，并由 Zod 推导 TypeScript 类型。Server Route Adapter 使用 `parseContractBody()`、
`parseContractQuery()`、`sendContractData()`；Feature API 使用 `queryContract()`、`mutateContract()`。
契约不匹配必须显式失败：请求为 422，服务端生成错误响应为 500，浏览器收到不合规成功响应时抛出
`invalid_response`，不得将其伪装成空状态。

```ts
const Contract = defineApiEndpoint({
  key: 'assignment.progress',
  method: 'GET',
  scope: 'organization',
  query: AssignmentProgressQuerySchema,
  data: AssignmentProgressDataSchema,
})
```

Wire Envelope 固定为 `{ success: true, data } | { success: false, code?, message, details? }`；
`ApiClientResponse` 只是浏览器传输结果，不是另一套服务端 Contract。客户端先读取文本，再尝试 JSON 解析，
因此能处理 JSON、纯文本和空响应。HTTP 错误保留
真实 `status`；网络错误和超时使用 `status: 0`。页面不得把服务端错误显示为
“网络错误”，也不得把失败显示为“暂无数据”。

## 页面状态

读取型请求使用 `apiClient.query()` 和 `useResource()`。`query()` 在失败时抛出带 `kind`、
`status`、`retryable` 和可选请求编号的 `ApiError`，总截止时间为四秒；`401/403/404/429`
不自动重试，早期网络错误和 `5xx` 最多在截止时间内重试一次。

列表和详情使用 `pending/ready/empty/error` 资源状态，并遵守：

1. 首次请求：导航、标题和操作立即显示，只有数据区域使用稳定骨架，不显示整页等待文案。
2. 错误：显示经过 Presentation Adapter 处理的 `userMessage`；可重试错误提供重试，原始服务端消息仅进入诊断通道。
3. 空数据：只在成功响应且集合为空时显示。
4. 重新验证：保留旧数据，只显示非阻塞刷新状态。

实时数据刷新与本地编辑状态必须分离。轮询、SSE 和操作后的重新验证不得重新初始化代码编辑器、表单或弹窗草稿；初始化读取应依赖稳定的资源身份，并在本地发生修改后拒绝迟到响应覆盖。带乐观并发控制的编辑器必须固定使用打开时的 revision，后台刷新只能提示存在新版本，不能把刷新后的 revision 与旧表单一起提交。

人员选择器和成员列表统一使用 `UserAvatar`，头像必须有稳定的方形尺寸且不得被相邻文本的伸缩规则拉伸；可识别人员时同时展示业务显示名与 `@username`。团队批量入口同样展示团队头像与名称，已选择成员和搜索结果使用一致的信息层级。

浏览器业务代码不得直接调用原生 `fetch`。读取、写入和文件下载分别通过
`apiClient.query()`、`apiClient.mutate()` 和 `apiClient.download()`，确保 Cookie、
四秒读取截止时间、取消与请求编号处理一致。切页、参数变化和组件卸载会取消旧读取，
旧 key 的迟到响应不能覆盖当前资源。

浏览器认证是 Cookie-only；登录响应、客户端状态与 localStorage 都不持有 JWT。`AuthProvider`
根据当前 `/org/:organizationId` 重新读取权威 Membership 身份，离开组织 URL 时恢复纯账号上下文。
只有当前组织明确不可用/无成员关系时才触发身份回收，数据库 `503` 和普通资源 `403` 均保留会话。

`/account/notifications` 必须使用 `view=account + accountScoped`，汇总全部有效学校并显示来源；
铃铛仍继承当前 URL 组织上下文。跨学校通知动作必须显式携带该通知的 `organizationId`，不能复用页面上下文猜测。

路由级 `error.tsx`、`global-error.tsx` 和 `not-found.tsx` 负责渲染异常与不存在页面。CI 的
`pnpm ui:state-check` 会拒绝页面级 `mounted` 渲染门、重复 `ProtectedRoute`、“加载中”
文案、业务组件中的原生 `fetch`，以及绕过账号能力矩阵的全局管理员复合角色判断。

图片、菜单、表格行和图标操作使用可聚焦的按钮或链接。图标按钮必须有
`aria-label` 或 tooltip。

统一基础控件包括 `PageFrame`、`PageHeader`、`Toolbar`、`Tabs`、
`SegmentedControl`、`Table`、`FormField`、`StatusBadge`、`Empty`、`Pagination`
和 `Modal`。样式由 CSS Modules 与全局 Token 组成；Lucide 提供通用操作图标。

2026-08-25 起新增代码必须使用统一表单控件、DataTable、Section、Menu/Popover，以及
FormDialog、ConfirmDialog、DetailDialog 三类业务弹窗。静态样式放入 CSS Modules，内联样式只允许
动态尺寸、坐标和 CSS 自定义变量。门禁同时检查对象字面量和 `formStyles/cardStyle` 等静态对象引用；
遗留基线按文件计数且只能下降，门禁命令为
`pnpm ui:state-check`；确需重建基线必须在同一提交中说明减少项，不能用于放宽新增违规。

普通题目提交复用 `DetailDialog` 与现有 `SubmissionCodeEditor`，不另建工作台或专用弹窗组件。
交互契约测试保护临时打开、关闭保留草稿和成功后切换详情；具体提交行为以
[题目领域文档](../architecture/modules/PROBLEMS_AND_OJ.md)为准，不继续锁定旧页内工作台。

109 路由的目标、页面类型、筛选和交互契约见[UI 路由与交互矩阵](UX_ROUTE_MATRIX.md)。

## 数据缓存

SWR/Hooks 的 key 包含接口、查询参数和 `sessionKey=role:userId:workspaceMode`。登出和工作区
切换会清除旧作用域的浏览器资源缓存；`sessionKey` 不能用于后端权限判断。写操作成功后只刷新
受影响 key。

`/personal/*` 是五种角色共用的个人路由，固定导航为首页、团队、题库、比赛、题单、评测记录和排名。
`/account/*` 是两个工作区共享的账号资料、安全和平台绑定。个人 Shell 只展示用户名与“个人工作区”，
不得渲染岗位、学校、职称或实名。

`useResource` 使用接口路径与会话标识作为 SWR 缓存键。同一会话的多个组件可复用正在进行的读取。单个组件卸载时保留共享请求，使重新挂载的题库页面和其他订阅者都能收到结果。

## 视口

当前验收重点是 `1440×900` 和 `1280×720` 桌面端。固定格式控件使用明确的
grid、min/max、aspect-ratio 或稳定按钮尺寸，避免动态内容导致布局跳动。

## 活动内容与训练阶段前端约定

`apps/web/src/features/activity-content` 是比赛与训练核心内容的共享展示层，训练与比赛均提供 `题目列表 / 题目 / 提交记录 / 题解 / 附件 / 排名` 六个 Tab；默认从题目列表浏览，题目和所选活动范围写入 URL。比赛列表与读题矩阵用途不同，选题、Tab 与 problem 写入 URL，前进、后退及刷新恢复相同题目。共享层同时提供三栏题面、提交表、资源面板和排名表。活动领域组件只做 DTO、权限、筛选和命令适配，禁止复制一套外观相近但实现独立的表格或阅读器。

训练创建固定为单页，首阶段与后续阶段共用 `TrainingStageEditor`。下一阶段使用 Round × Group 题集编辑，并在明确切换前对学生隐藏。Training Feature API 是唯一 JSON 访问入口，组件不直接调用 `apiClient`。

课堂工作区遵守以下约束：

- 顶部只保留一套阶段与分组范围；分组以 Tab 切换，并同步更新五个内容 Tab、题目统计、按需未提交名单和聚焦目标。
- `stage / group / tab / problem` 必须写入 URL；用户切组后刷新、前进和后退仍停留在同一内容范围。
- 教师可查看训练快照内有权限的题解、附件和学生逐题提交；学生只能读取自己阶段、分组和本人提交。训练提交详情必须携带真实训练活动上下文。
- 代码编辑器以账号、工作区、训练、稳定 `sessionProblemId` 和语言构成草稿身份。SSE、轮询、分组切换及聚焦临时切题不能覆盖其他题目的未保存代码。
- 排名和提交记录均由服务端分页，浏览器不得一次加载全组全部历史，也不得把每道题完整未提交名单嵌入排名响应。
- 横向题目列只在排名表内部滚动，页面本身不横向溢出；排名与学生列保持可扫描。

### 活动题目列表与评测表样式归属

训练题目列表属于 `features/training-session`，仅适配阶段、分组快照和权威进度，并通过共享 `DataTable` 呈现和处理空状态；共享评测表与移动端筛选属于 `features/activity-content`。`ActivitySubmissionTable` 根据权限生成唯一列配置，列头、宽度和空状态 colspan 使用同一配置；动态最小宽度通过受控 CSS 变量表达。表格背景和悬停色使用语义色变量，表头 44px、记录行约 56px、字号 14px，题目列承担剩余空间，其他列固定宽度，溢出只在表格内滚动。人员列表头统一为“用户”，头像读取账号真实头像，缺失时使用首字占位；评测表头像固定为 32px 圆形、内容居中，姓名和用户名布局仅作用于文字容器，不得覆盖头像组件的布局。提交时间固定为 YYYY-MM-DD HH:mm:ss。移动端折叠筛选不重置筛选值，图标重置必须有名称与 tooltip。不得依靠比赛或训练祖先选择器修补共享表格，也不得改通用 TablePrimitives 扩散样式。

## 学校多分区表单

学校直接创建和编辑使用应用标准内容宽度，由壳层负责最大宽度与页面边距。页面只使用一个 PageFrame，不再嵌套 main、整页背景、额外居中窄列。内容容器至少 960px 时各分区两列排列，否则单列；分区内字段在容器不超过 600px 时单列。断点依据可用内容宽度而非设备名称，侧栏展开或缩放后也能正确适应。题单等短表单仍使用 form 布局，不将所有创建页一律拉宽。

组织品牌设置组件显式接收平台或组织上下文。管理员页面传入平台上下文，避免无学校成员关系的管理员被错误校园 Header 拦截；校园页面保留组织绑定。两者仍使用原有品牌 Contract 和服务端鉴权。
## 2026-10-24 全站响应式收口

学生管理和组织申请等管理列表统一通过共享工具栏承载筛选：字段标签持续可见，筛选网格在 1180px、760px 断点降级为四列、两列、单列。页面标题、主要操作、筛选、数据和分页保持固定顺序；计数不再挤在控件末端。空数据、加载中和失败状态使用不同组件和文案，失败状态必须提供局部重试。

新增只读 scripts/ui-layout-audit.mjs 扫描 apps/web/src 的容器、筛选控件、硬编码视觉值和窄屏风险；严格模式只阻止新增整页高度和视口宽度风险，完整发现写入审计报告供后续批次收口。\n\n## 组织资料展示边界

组织资料组件使用 organizationType + profile.type 判别专属字段。非学校组织不得显示学校类型、办学性质、学制、校园资料或学校公告等学校专属内容；公共公告、品牌和专属入口使用组织称谓。\n
## 题目协作与教学用途展示

草稿协作页以服务端能力展示本人程序和数据入口，隐藏题面编辑、正式资产管理及他人源码；撤权后重新请求拒绝，不依赖旧页面能力继续操作。上下文学习用途就地设置并明确标注“教师设置”，字段有可访问名称，窄屏允许文字和按钮换行。题单多列表格在自身容器内滚动，不通过隐藏溢出来遮盖操作按钮；页面本身不得横向溢出。

## 一致性回归补充（2026-10-25）

资料编辑中的复选框复用共享 Input，标签区使用已存在的语义 Token；新增导航标签必须登记实际图标。首帧测试区分平台品牌与当前组织品牌，不要求组织页重复显示平台 LOGO；组织岗位称谓通过真实词典函数覆盖学校、机构、工作室，不能用匹配硬编码 `return '学生'` 的方式阻止类型化文案。

共享 PageFrame 使用 `minmax(0, 1fr)` 约束网格轨道，避免长表格的固有宽度撑大整个页面子项。PageHeader 在标题与操作总宽度超出容器时换行，操作区最大宽度不超过父容器，按钮在自身区域换行；不得靠隐藏溢出或强制点击掩盖平板端操作不可达。题单转作业的团队选择复用 Team Contract 和管理范围查询，分页列表读取契约中的 data；加载失败显示局部错误和重试，不能降级成空团队列表。

## 学生任务与课堂刷新（2026-11-17）

组织学生首页作业及训练只消费组织学习任务投影，不再在旧接口失败后计算另一份待办。课堂刷新顺序守卫抽离到 training-session/model，按作用域、请求序号及修订控制响应采用；具体行为见[训练领域](../architecture/modules/TRAININGS.md#课堂异步响应顺序2026-11-17)。

## 公共入口与读取

新页面从 Badge、Empty、Table、Toolbar 和 Dialogs 导入公共控件。通用请求使用 useResource，业务读取按模块使用 useFeatureResource，切换账号或组织时隔离旧数据。账号资料、安全和绑定统一使用 account 路由，保留原管理员地址跳转。

## 评测机与评测记录

两套平台管理路由共用 submission 功能入口。评测机每五秒刷新摘要，详情按标签分页，离线保留上次更新时间。仅管理工作区渲染领取时地址，节点链接与提交弹窗的激活分离。分配历史使用独立白名单接口，禁用跨会话、跨提交保留上次数据。
