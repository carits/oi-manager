---
status: current
audience: development, operations
last_verified: 2026-10-08
source_of_truth: problem modules, OJ routes, adapter registry
---

# 题目、题单与外部 OJ

## 标签与评价

题目详情保留“标签与评价”管理入口和已审核标签读取；平台管理侧栏提供字典、审核队列与变更历史。题库六维筛选在分页前执行，同维度 OR、跨维度 AND；题解版本 K/T/P 和题单/训练 L 均按各自内容权限隔离。标签不改变难度、Judge、成绩、奖励或题目身份。唯一语义、审计规则和 API 试点操作见 [题目标签与评价](PROBLEM_TAGS.md)。

评测辅助任务在严格单 Home 模式下同样受节点执行能力约束：读取任务捕获的评测配置，
程序编译使用已载入配置；超出真实沙箱上限或缺少当前报告时等待，不以评测失败或重复扣额度结束任务。
候选评估按预算真正选中的样本核对语言；程序预检核对实际辅助程序，生成任务包含行内生成器，
质量验证和 Hack 核对真正派发的配置。相同 Home 下不支持的队首任务保持等待，领取继续按稳定游标
检查后续任务，不创建 Reader、不增加尝试或扣额度；不新增任务队列、不改变贡献与采纳语义。
执行能力、11 项领取专项与 Writer 崩溃恢复的验收范围见 [评测机与提交](../JUDGE_AND_SUBMISSIONS.md)。

## 开发分支收口（待整体验收）

开发分支补充：AI 输入检查生成、修复以现有 AiGenerationRequest 的关联编号恢复；相同编号但账号、题目、职责或题面摘要不同直接拒绝。重复读取/请求不得再次预占 Token。规则与源码保存分别通过统一程序/规则服务执行，未确认结果不得重复创建版本。管理工作区按账号、组织和题目隔离；旧编辑地址先完成规范管理地址切换，再加载可编辑表单，不能在跳转前开放输入后重置草稿；测试点保护、配对注册、删除及图更新保留待确认反馈和原输入。

评测配置的契约保留 ACM 顶层测试点和 OI 子任务内的多分组、分组聚合、成员及单点限制；OI 分组配置不要求扁平子任务的 `type`。读取和保存不得将分组或测试点静默裁剪。

资源编号数字化后，数据库内题目、测试点、测试图节点与更新任务仍使用整数主键；对外 JSON 契约的资源编号统一序列化为十进制字符串。测试图读取、配对注册、图保存、保护状态和质量/晋升任务列表必须在响应边界转换嵌套编号，不能让 Prisma 的整数值直接进入字符串契约。测试数据上传和列表同样保持文件编号的字符串响应；客户端提交的编号由服务端校验归属后再转换为数据库整数。此边界只改变传输表示，不改变 Stable/Evolving 槽、题目权限或数据写入顺序。

## Writer 应用与恢复边界

排队写入由实际队首决定 gate；复制和读者排空分别记录阶段时间，不用排队起点判定 APPLYING 超时。
每次应用保存独立 operationId 与 120 秒租约；跨进程内核锁保护目录 rename，持久身份和原槽备份支持
DB 提交前补偿。提交回包丢失时先确认记录，不删除可能已生效的目录；DB 不可确认时保留现场与 gate。
确认已提交后的通知重试不得回滚原槽或重新激活后续 Writer 已替换的清单。nextCheckAt 使超过 20 个阻塞
任务仍能公平检查；单题异常不终止整轮。历史无操作身份的 APPLYING 只标记待受控核对，不猜测恢复。
这套服务同时保留 legacy_local 正常写入；专项单测使用 mock DB 与真实隔离文件系统，不代替真实 PG 崩溃验收。

## 辅助评测的执行身份

程序验证、数据生成、候选评估、质量验证和 Hack 沿用各自队列，不新增第二套任务服务。
严格模式领取时保存题目的 Home、epoch 和实际节点会话；结果处理在写事务内重查原身份。
数据生成及 Hack 的候选创建通过内部事务回调核对执行所有权，防止旧节点结果采纳候选或扣额度。
这不是外部 API 参数，也不改变题目权限、评分、正常贡献准入和 Writer 语义。
Hack 每次领取生成独立执行 fencingToken；数据槽 baseFencingToken 不能替代它。旧尝试不能完成
重新领取后的 judging/finalizing，也不能清空新尝试的 Reader。六类任务的墙钟截止与执行租约分开，
结果入口拒绝超过执行截止的回包；Hack/生成结果开始持久化后使用独立 finalizing 恢复窗口，
不把主服务候选采纳耗时当作 Judge 仍在执行。

质量任务执行状态可以正常流转，但 slot、graphHash、输入快照及已经完成的验证证据保持不可变。
本批只修复旧触发器引用不存在字段的问题，不放宽完成证据保护。
执行身份接线仍在开发分支；线上版本和 strict 启用状态以部署记录为准。

## 题库作用域

`Problem` 按 `libraryScope` 分为两个完全独立的题库：

| 题库 | `libraryKey` | 可见范围 | 管理者 |
|------|--------------|------------|--------|
| 平台题库 | `platform` | 已发布题可供教学和个人工作区使用 | 平台管理员和超级管理员 |
| 校内题库 | `organization:<organizationId>` | 仅当前组织教师和负责人 | 作者管理自己的题，负责人管理本校全部题 |

校内题默认为 `draft`。同校教师只能看到其他作者的 `published`
题目；学生不能浏览题库，但可在已授权的题单、作业或比赛中阅读题面。

跨校资源、学校题对平台管理员及超管均表现为 `404`，不泄露是否存在。

`libraryKey + platform + problemId` 是唯一命名空间，因此不同组织可以分别
导入同一道外部 OJ 题并独立修改。教师可将已发布的平台题复制为本校草稿；
题面、题解、Judge 配置、附件和测试数据一并复制，后续不与平台副本同步。

平台题库的用户浏览入口按主来源再次分为“Carits 平台题库”和“其他题库”。
`GET /api/problems?library=platform&sourceGroup=carits|external` 在数据库查询和分页前完成分组；
不传 `sourceGroup` 时保留全部来源的兼容查询。分组只依据 `Problem.platform`，不会因附加 OJ 绑定改变。
教师校内题库和平台管理员管理工作台不使用该浏览分区。

归档代替物理删除。教师转校后题目仍属于原学校，由原学校负责人继续管理。
`visibility` 仅保留旧请求兼容，不得用于判断学校边界。

## 标签与评价的可见入口

题目维护者从题目详情的“管理题目 → 标签与评价”直达题目管理的标签分区；分区提供候选证据、审核检查、通过/退回/拒绝和只读评价历史。评价历史展示公开用户名、标签名称、体系版本、时间、意见、变更原因、状态变化及证据，不展示原始 JSON、内部主键或幂等键。不能审核自己提交的候选，重试同一审核请求复用幂等键；记录仍由已有追加写服务和数据库不可变约束保护。

普通读者从“更多 → 题目标签”查看已审核题目级标签，不读取审核历史或其他作用域的标签。管理页读取关联时返回完整审核人与时间字段，历史接口只补充公开用户名、标签名和体系版本，不查询校园档案或联系方式。字典、关联和历史分别保留失败状态；失败不能冒充无记录。

字典、审核队列、历史、筛选和上下文学习用途已有独立入口。平台管理者可使用“自动生成标签”，由服务器从已发布平台题原文生成 Q/S 正式标签并立即生效，不再让这批自动结果等待人工通过；自动评价明确留痕，不冒充人工结论。人工提交和旧题解标签导入仍沿用原审核路径。详细模型规则见 [标签与评价记录](PROBLEM_TAGS.md)。

## Carits 题号规则
题库的“来源平台”筛选同时匹配主来源与有效的附加 OJ 来源，分页和总数统计使用同一范围；接口来源集合保留主来源并合并附加来源，列表仍展示主平台与主题号。本地导入的 USACO 题可保留 Carits 主编号，以 `ojBindings` 保存 USACO 原题 cpid 和原题链接，因此选择 USACO 时可见。附加来源不参与按“平台 + 题号”的主身份解析，不改变选题身份、Carits 编号、权限或本地评测资产；损坏 JSON 和链接文字不能作为来源命中依据。

Carits 主题号只能由服务端从 `1000` 起递增分配，创建请求不得指定题号；草稿、已发布及归档题都不能修改 Carits 主题号或转出主平台，其他平台草稿也不能手工转为 Carits 身份。前端没有 Carits 改号入口，后端始终独立拒绝绕过页面的改号请求。

分配使用固定序列行的数据库原子递增，并与题目创建处于同一事务；失败回滚不留下半成品，已成功分配的题号不因归档而回收。不重编号已有题目，不影响外部 OJ 原题号、业务别名或既有校园副本的来源身份。

## 题目内容

Carits 本地题和外部 OJ 题共用 `Problem`。题面、PDF、附件、测试数据和
个人笔记使用独立模型或存储记录。所有读写入口共用集中式题目访问策略，
包括 Judge 配置、AI、测试数据、文件下载、提交和教学活动选题。

附件上传的扩展名、MIME、内容签名和大小校验失败返回中文 `400`，不透传原始错误；保持现有白名单和内容校验，磁盘、数据库等服务故障仍返回 `500`。Markdown 附件使用当前支持的 `text/plain` 类型上传。

普通题目详情中的代码提交使用临时提交对话框，不在题面页面常驻或展开代码工作台；
提交编辑器草稿按账号、题目和语言隔离保存。关闭窗口不清空代码或文件 IO 设置。提交成功先关闭
提交窗口并刷新记录，再打开提交详情，避免两个弹窗叠加；失败保留当前输入及原有幂等重试规则。

普通题目与比赛、训练复用 `ProblemReadingSurface` 的题面工具栏和 `ActivityDocument` 正文，
题头与来源复用 `ProblemReadingHeader`。零或单个可访问题面不显示选择器；多个版本使用
全宽工具栏左侧的 140×32px 选择器，不随 1050px 正文列居中。普通题目保留原有 Tab 与右栏位置，
题头和限制信息使用共享背景与分隔线。主来源按平台注册表生成链接，不依赖额外 OJ 绑定；
其他有效绑定继续展示。

官方、个人和公开题面的创建、编辑、改名、可见性、PDF 和删除功能仍从“更多 → 管理题面”
按需打开。版本内容、权限与 API 契约保持不变，选择写入 URL，地址变化重新解析可访问版本。
读取版本与列表时忽略过期响应，切换正在加载的版本期间不允许 AI 猜测目标。

可见题面是普通题目 AI 目标的唯一事实来源。AI 仅接受可编辑题目的官方 Markdown 记录 ID；
个人、公开、PDF、正文兜底或失效版本不回退到其他官方记录。切换题面时同步语言与用量状态，
并关闭旧翻译窗口；AI 完成后刷新题面列表但不卸载阅读器，保留当前选择。
该规则不扩大服务端 AI 权限，也不改变个人版本的数据模型。
页面工作区最大宽度为 1500px，正文最大宽度为 1050px；减少题头和正文留白，桌面仍保留
180px 右栏。600px 及以下窄屏将正文与工具区上下排列，避免正文被右栏压窄；AI 和提交控件、
写思路及既有内容 Tab 的功能与样式不变。

## 管理保存边界

题目管理中程序检查、数据生成、质量评估与图更新等请求键统一通过 `createClientUUID()` 生成，保证公网 HTTP 页面仍可进行幂等提交与结果恢复。

题目内容采用明确保存，包括带 `new=1` 的新建草稿；保存内容留在当前页面，不隐式保存评测配置或自动导航。
时间、内存只在评测配置编辑；普通内容更新在已有配置时拒绝实质修改评测限制，相同历史字段可以兼容接受。
同题切换已打开的评测分区不卸载配置与 OI 图编辑器；内容、配置、图修改分别参加未保存保护。
保存只清除本次提交的指纹，等待请求期间继续输入的内容仍为未保存。

评测配置读取返回编辑基准，应用时提交原基准，不以刚读取的最新版本替换旧表单。
响应保留题目摘要并增加 `mutation`：实际生效、排队等待或未生效，以及可查询的更新任务。
排队时限制与题型仍是实际使用值；完成事务才同步槽投影、限制与题型。配置失败、未知结果与等待都有
持续可见反馈，不用成功 toast 代替生效事实。管理者可以通过授权的更新任务读取接口核对原任务，
响应不包含暂存路径、内部载荷或原始错误详情。

当前开发分支采用五个平级管理分区：题目内容、评测配置、测试数据、数据贡献、检查与发布。
管理地址为工作区内 `problems/:id/manage`，分区、白名单定位与安全返回地址共用路由工具。
题目编辑详情与附件列表的资源主键、所有者 ID 使用数字 ID；原平台题号 `problemId` 保持字符串。附件操作在 URL 边界将数字 ID 转为路径文本，不改变 API 的资源身份。
空白草稿创建使用关联请求编号，重放复用原草稿；不自动发布内容或开放贡献。

评测程序草稿明确保存，保存使用原编辑版本；文件读取、规则物化与程序创建期间新增的输入不得被迟到响应覆盖。
程序创建、版本创建、规则物化与检查任务保存请求编号，结果未知时读取原对象；不以重发创建作为查询。
质量问题按已知问题代码导航至对应配置、程序、分组或正式更新位置，未知问题不展示原始错误或猜测处理位置。

测试文件自动识别只接受唯一输入与唯一答案；同时存在同名 `.out` 与 `.ans` 等歧义时要求明确选择。
上传事务自动登记唯一配对；已登记不代表已应用，歧义仍需明确处理。失败批次保留待上传文件并允许修正后重试；
未知批次仅读取服务器文件与摘要，不能重复写入确认结果。ZIP 或不能核对摘要时保持待确认，不用同名或同大小猜测成功。
上传、登记、分组安排、候选采用和正式生效分别表达；ACM 选择和 OI 分组显式指定目标数据，
原编辑基准不会因刷新文件池而被替换。基础保护标记在 Writer 的生效事务写入，排队时不提前保护未采用数据。

正式更新捕获绑定同一次质量检查与程序证据，不借用另一套数据的最新证书。请求超时后读取原任务；
质量分、技术检查完成、候选采用、正式数据写入、内容发布彼此独立。只读本地就绪核对实际配置、
评分结构、题型所需程序、文件内容与写入状态；发布题面不要求质量高分、标准程序或贡献开放。
参考解法选择器只返回管理权限内本题、当前正式数据上的已完成本地提交，不返回源码或用户隐私；
保存时再次校验提交与数据归属，保留总分及 OI 子任务预期区间。

上述后续改动仍待整体测试，批次及未验收项目见
[题目管理实施记录](../../development/PROBLEM_MANAGEMENT_WORKFLOW.md)；不得把首批修复视为整体完成。

## Carits Markdown 内容维护

`pnpm problems:markdown -- --env-file <服务器环境文件> --summary` 只读检查 `platform=carits`
的题目描述、Markdown 题面版本、题解正文及 Markdown 题解版本。PDF、其他 OJ、个人笔记、
不可变题解投稿/发布版本和训练/比赛历史快照不在写入范围内；空内容不会被补写成假题面。

格式化使用与页面一致的 GFM、数学和指令语法解析器，统一标题/列表/表格/代码围栏及文档换行，
不改标题文字、段落顺序、样例、代码、链接、图片或公式。公式保留原始定界符及换行；
格式化前后的语法树必须一致，且重跑不产生新变化，否则拒绝整批写入。不会调用 AI 或 Judge。

正式修复显式增加 `--apply --backup-dir <仅当前用户可读写的备份目录>`。
任务先写入含原文及 SHA-256 审计信息的独占备份，再在一个 Prisma 事务内按父题目和题面版本
的时间戳及原文校验并发状态；复核失败整批回滚。只更新内容和相应更新时间，不改变权限、
发布状态、题目身份、评测配置、测试数据或历史提交。成功后产生独立审计报告，并再次以只读模式
检查剩余差异为零。备份和报告不得提交 Git；需要撤销时必须先核对后续编辑，再通过受控任务或
原有题目编辑 API 恢复备份字段，不直接执行临时 SQL。

专项测试：`pnpm test:problem-markdown`。

## 题单

题单由 section 和 entry 组成，支持排序、分享、学校/团队挂载和发布为作业。

- 校园题单只能添加已发布的平台题和本校已发布题。
- 个人题单只能使用已发布平台题。
- 学生只通过已分配的教学上下文访问校内题，不获得原始题库访问权。
- 发布作业时固定题目和目标范围，不依赖前端当前列表。

## OJ 适配器

`apps/server/src/oj-adapters` 的适配器统一输出标题、Markdown、样例、限制、来源 URL
和附件信息。OJ 抓题任务只能创建或更新平台题，不能命中学校副本。

平台标识、历史别名、显示名称、抓取能力、归档能力和原题 URL 模板由
`packages/shared/src/oj-platforms.ts` 的 Canonical OJ Registry 唯一维护。Server 的已知平台、
适配器查找以及 Web 的筛选项、标签和原题链接均从该注册表派生；`oj.uz → ojuz`、
`loj → libreoj` 等历史值只在系统边界规范化，不再维护第二份平台清单。新增平台时必须先
登记 canonical key 与能力，再注册适配器；不得在业务页面复制 URL `switch` 或平台数组。
`OjPlatformConfig` 直接以该平台 key 为主键，不另存无用途的配置记录 ID。

- Cookie 配置：仅超级管理员，响应脱敏。
- 全局抓题任务：超级管理员和平台管理员。
- 教师导入：先获取平台题，再复制到本校，不获得全局任务管理权。
- 外部附件和题面图片下载只允许 HTTP(S) 公网地址，阻断本机/内网目标和不安全重定向；仅可信 OJ 域名会携带平台 Cookie，并限制响应体大小。
- 平台/超级管理员在平台工作区可管理平台草稿、评测配置和 Checker；学校题仍由组织权限隔离。

### 信奥一本通

主站 `https://ybt.ssoier.cn` 以 `ybt` 登记，显示“信奥一本通”，接受“一本通”“信息学奥赛一本通”的精确名称输入。
新增平台来自公开题面接入需求；题库筛选、按平台题号选择、来源链接和管理员抓题复用现有平台注册表与权限，
不批量创建题目、不绕过组织隔离。题号为正整数，原题地址为 `problem_show.php?pid=题号`。

适配器低频读取公开页面，将 `pshow` 的 JSON 字符串安全解码为中文 Markdown，保留输入输出、样例、提示、
数据范围、公式和图片链接；不执行源站脚本，不抓取教师频道。源站未公开或题面不完整时明确失败，不保存空题面。
内存限制由 KB 转为现有适配器协议的 MB。后续图片下载仍经过现有公网资源安全校验。

本次只接入公开题面，不代表已经取得完整评测数据或接通远程提交评测；样例不能作为完整测试集。
本地评测仍需管理员合法上传数据并完成现有评测配置。平台选题仍只精确解析库中已经存在的题，不隐式联网抓取。
参考[官方公开题面](https://ybt.ssoier.cn/problem_show.php?pid=1000)。

## 平台绑定、账号池与 AI

用户平台绑定属于账号级数据。Codeforces/洛谷归档和提交同步归入个人作用域，
不会创建学校题。OJ 账号池只允许平台管理员和超级管理员管理。

AI 翻译、格式整理和 Validator 助手只对题目管理者开放，并在调用和再次写入前
校验作用域权限。所有 DeepSeek 调用统一经过 AI Gateway：调用前从平台 Token 池预占，
调用后按供应商返回的 `prompt_tokens`、`completion_tokens` 和 `total_tokens` 结算；网络失败
释放预占，编译失败仍结算已经发生的 API 用量。普通管理者只能查看单次预估与实际用量，
平台管理员在 `/platform-admin/ai` 管理总池和不可变流水。数据模型由平台唯一的
`AiTokenPool`、追加式 `AiTokenLedgerEntry` 和逐次调用的 `AiGenerationRequest` 组成；
`AiUsageLog` 通过 request ID 关联真实输入、输出和总 Token 数。

### AI 翻译的格式保护

题面翻译必须先保护代码块与行内代码、数学公式、样例输入输出、URL、文件名、HTML/XML 标签
和竞赛要求的输出字面量，再分块翻译、还原占位符并校验 Markdown 结构。上述内容不得因翻译
改变字符、缩进或定界符；校验失败不能静默发布损坏结果。现行流水线以
`apps/server/src/lib/ai-translate/` 的 `protectFull`、分块、`restoreAndVerify` 与 `validate`
为准，术语优先级以 `glossary.ts` 实现为准；修改时补格式保护回归，不以整篇直接交给模型替代保护流程。

Validator 助手只接受官方 Markdown 题面。题面以不可信分隔区传入模型，默认返回受 JSON
Schema 约束的 Validator DSL、Feature、Subtask Rule 建议和边界样例；服务端以可信模板生成
C++17/testlib Validator 并在 go-judge 编译。DSL 无法表达时保留 C++17 fallback。AI 结果不会
自动启用或发布；管理员审阅后才能保存、验证和激活不可变版本。

## 评测资产与数据生成

题目评测设置中的“评测资产与生成”是 STD、Validator、Classifier、Generator 和候选测试点
的统一入口。`ProblemJudgeProgram` 表示逻辑程序，`ProblemJudgeProgramVersion` 保存每次
上传或编辑产生的不可变源码版本、哈希、编译状态、作者和来源：

- 协议、语言能力、机器 Schema、帮助文本和编辑器模板由共享 Protocol Registry 唯一维护；详细约定见[评测程序协议](../JUDGE_PROGRAM_PROTOCOLS.md)。
- STD 使用 C++17；Validator、Classifier 支持 C++17 与 Python3，Validator 另支持 DSL 的可信 C++ 投影。
- Generator 可创建多个，C++17/Python3 新版本统一使用 `oj.generator/v1`；旧 `legacy-args-v1` 只读兼容。
- 只接受有大小上限的文本源码；二进制和可执行文件被拒绝。
- ProgramVersion 依次经过 `compiled → verified → active → retired`，编译成功不能直接成为活动版本。
- Hack 配置可以引用程序版本，同时保留旧源码字段双读兼容。

数据生成不是普通 Submission。`ProblemDataGenerationJob` 通过 Judge WebSocket 持久队列领取，
租约和 fencing token 阻止延迟结果覆盖；每一参数行保存为 `ProblemDataGenerationCase`，
独立经历 Generator、Validator、STD 与
Checker 自检。成功输入、答案、参数、种子、程序版本、耗时和内容哈希进入候选池，失败点
保留阶段与错误，不影响同批其他点。

所有可提交用户都可以贡献直接输入或 `oj.generator/v1` Generator。贡献任务以单一 Reservation
固化用户当日免费额度、已购钱包与平台日预算三层 Evaluation Credits，并受单用户、单题、
全局并发、数据体积和 Candidate HOT 池硬上限。任务创建/终态与预占/结算为同事务，Scheduler
另行对账异常中断留下的孤儿预占。
Generator 从 JSON stdin 读取服务器选择的十进制 Seed/Profile/参数；C++ 由平台注入 helper，同一 Context 连续两次输出哈希不一致时拒绝。

贡献页面和写接口共用 `resolveContributionReadiness`：只有已激活的 STD、Validator 才能接收任务，
Validator DSL 激活时物化为不可变程序版本。Classifier 对 ACM 不需要；OI 普通贡献缺少 Classifier
时仍可完成 Validator、STD 与去重，但 Candidate 保持 `ADMITTED/awaiting_classifier`。Wrong Corpus
或渐进评估器尚未就绪时分别保持 `awaiting_corpus`、`awaiting_evaluator`，不得用占位价值发布。
页面立即展示贡献任务 ID，Generator 产生的 Candidate 作为逐点子结果返回；普通用户看不到其他贡献者、
Kill Vector、Holdout 或隐藏 Feature。

Candidate 通过技术验证后进入有界池。OI 每题最多 15 个 Subtask，每个 Subtask 在全部 Official
Group 与系统 Hack Gate 中合计最多 10 个唯一测试点；前三个管理员正式点作为最小 Official Core。
各 Subtask 独立按错误程序和行为簇数量进入 `CLOSED / LIMITED / OPEN`：无错误程序时只允许管理员
Bootstrap，至少 1 个错误程序后允许观察评估，达到 5 个错误程序且至少 3 个行为簇后才允许自动选择。

Wrong Behavior Corpus 使用本站稳定可复现的本地错误/部分分源码与人工错误程序，按当前判定行为
聚类并固定为 80% Evaluation 与 20% Hidden Holdout。Candidate 评估由独立持久任务依次执行
L1（24 个代表簇）、L2（最多 96 个）和 Holdout（最多 256 个），任务具有租约、fencing token、
执行/CPU 硬预算和幂等预算流水。未覆盖 Holdout 的任务不会自动晋升。普通贡献者只获得粗粒度结论；
题目管理者可查看每个 Subtask 的 readiness、dry-run 决策和成员替换审计，但不能绕过硬结构约束。

技术有效 Hack 只会产生带 14 天保护期的 Candidate，不再从 Judge 回调直接改正式数据。Selector
以错误簇覆盖、语义多样性、Feature、Hack 证据和运行成本计算集合价值；满 10 点时执行 11 选 10，
遵守手工保护、7/14 天新点保护、至少 3 个 Official Core 和同语义簇最多 2 点，并要求替换增益达到
`max(50, 当前质量的 5%)`。入选后通过 writer-priority 屏障串行替换 Evolving，旧成员只记录 retirement 审计且不复制 Blob。题目级写入受预算与队列限制；紧急写入需要原因和平台审计，仍须通过结构、保护和 fencing 校验。Contest 持有 Stable Reader 时 Stable 不得更新。

## Replicated 辅助任务与捕获

本节能力已随同机拆分部署，复制模式尚未开启；正式使用 `legacy_local`；协议、placement 与 READY 定义见 [Judge 与提交](../JUDGE_AND_SUBMISSIONS.md#dataset-manifest-与节点放置)。

Candidate 在 SQL 领取前按本节点与当前 Evolving 槽 manifest 过滤 READY，事务锁内再次复核。无 READY 保持 QUEUED，不获取 Reader、不改变候选基准、不消费 Evaluation Budget、不增加 attempt。Quality 同样在领取前过滤，不把缺数据作为一次已领取后的 infra 失败。

Quality 普通验证必须匹配输入快照和当前槽；promotion 验证则只使用捕获的不可变 testSet 身份、图、配置、fence 和 manifest，不得拿当前槽 hash 替代。新 promotion 输入通过 `buildDatasetManifest/persistDatasetManifest` 生成并引用捕获 manifest，不引入额外数据库 Schema。旧 immutable 快照没有 manifest 时不能猜测补齐；legacy 快照继续省略复制字段，保留原指纹和幂等语义。

构造 replicated payload 时携带 datasetManifestHash/datasetSlot，testdataPath 为空，并调用 `portableProblemConfig`。Candidate 读取所选槽，Quality promotion 读取 capture 的物化目录；checker/interactor/manager 以源码快照跨机，不扩展 manifest 的 input/output 角色。快照可用与程序编译检查独立于数据 READY。

主平台还须确保排队中 capture manifest 有有效 placement、重连后可修复，并在生命周期与 GC 中保护该捕获的对象引用；旧缓存 STALE 不得冒充 current READY。定向 mock 测试证明领取前屏障，不替代真实 PostgreSQL、捕获恢复或跨机验收。此变更不触发历史重评，也不涉及模板拆分 P2。

## DQS / PQS 质量证书

当前 TestSet 槽替换和 Wrong Corpus 激活都会幂等尝试创建 `QualityEvaluationJob`。任务在创建时把
slot/graph/对象哈希、Evaluation 与 Hidden Holdout 错误簇、Feature Schema、Kill Evidence、当前
STD/Validator/Classifier 版本及源码哈希、Checker/Judge 配置与自定义 Checker 内容哈希、
已确认 Critical Incident、Reference Solution Profile
及质量规则版本完整固化；数据库触发器禁止后续修改这些
输入。Worker 使用 `FOR UPDATE SKIP LOCKED`、十分钟租约、fencing token 和最多三次重试领取，只有仍持有
当前 fencing token 的 Worker 才能在同一事务写入终态和不可变 `TestSetQualitySnapshot`。

质量任务在计分前还必须经过 Judge 的独立语义复验。Judge 对当前槽中去重后的每个物理测试点执行
Validator，并在 OI 模式校验 Classifier 返回的全部 Subtask 与固定 Test Graph 一致；随后用固定 STD 对
整套槽数据运行一次完整评测，使现行 Checker 对所有正式答案完成自检。沙箱或通信故障只会重试，
不会生成证书；Validator 拒绝正式输入、Classifier 归类不一致或 STD/Checker 自检失败会进入 Critical Gate。

DQS 分为正确性、区分度、覆盖、多样性、Subtask 质量和稳定性六项，总分 100；Confidence 和 Maturity
是独立维度。Evaluation 与 Holdout 始终分别计算，再按固定规则合成区分度。对象丢失、槽 graph 哈希不一致
等正确性 Critical Gate 会强制 `qualityStatus=CRITICAL` 且 `overallScore=null`，其他维度不得补偿；关键
前置证据不足则为 `NOT_READY`。完整 evidence、Corpus 身份、固定输入和错误诊断只允许题目管理者读取，
公开 DTO 采用字段白名单，不返回 Kill/Feature/Holdout 明细或操作者身份。

OI 的 Subtask Quality 一半来自图结构校验，另一半来自 `ProblemSolutionProfile`：管理员只能引用本题已经
按固定 slot/graph 形成终态的本地提交，并为代表算法声明预期总分和各 Subtask 区间。Profile 使用 graph
CAS 更新；定义变化使旧证书显示 STALE 并 best-effort 自动排队一份新固定输入评估。Feature Schema、活动
评测程序、Wrong Corpus 和已确认 Critical Incident 的变化也会触发同样的 STALE/重评语义。

PQS 对题面、标准解/题解、难度与约束设计、OI Subtask 结构生成版本化自动评估。专家评分只允许
`platform_admin`/`super_admin` 追加算法价值、题解质量与原创性三项；数据库保护自动得分和自动 evidence，
专家结论不能覆盖既有审核。管理工作台“质量评估”页展示当前/历史 DQS、Confidence、Maturity、
Critical/Not Ready 状态、任务队列以及 PQS 机器和专家审查结果。

## 题解投稿相似度检查

题解正文与代码的相似度检查是异步风控证据，不直接判定抄袭。每个不可变投稿 Revision 创建唯一
`SolutionSimilarityJob`，后台 Worker 使用租约、fencing token 和有界重试计算归一化文本/代码的
bottom-k 指纹，再生成只对题目审核者可见的 `SolutionSimilarityCheck`。审核接口在事务锁内要求当前
Revision 的任务为 `READY` 且证据存在；QUEUED/RUNNING/FAILED 均不能绕过。

迁移为既有投稿当前 Revision 幂等回填任务：已有旧检查的任务直接标记 READY，其余进入 QUEUED。
失败任务可由题目管理员显式重试；若历史异常导致任务缺失，重试入口会补建唯一任务。指纹和证据仅用于
审核提示，不进入作者公开 DTO，也不会自动拒绝投稿。投稿换 Revision 后必须重新计算，旧 Revision 证据
保持不可变。

外部平台研究和旧实现方案保存在[研究归档](../../archive/research/)和
[计划归档](../../archive/plans/)。

## 组织 V3 关联说明（2026-10-22）

组织类型、成员档案和品牌入口不改变题目身份、平台题号或本地评测资产。题库与题单仍按题目权限和组织资源范围过滤，培训机构、学校和教练工作室共用同一题目与评测模型；组织侧不得因成员关系扩大平台题库或外部 OJ 管理权限。

## 题库贡献者与评测资产授权（2026-10-25）

题目级贡献授权使用固定的 data_contributor / asset_contributor 预设，不改变平台角色，也不授予题目发布、正式数据写入、Selector、Test Graph 或质量策略管理权限。授权状态、到期和撤销只由服务端当前 Grant 判断；归因组织由服务端冻结，客户端不能覆盖。

评测程序版本的创建、编译、协议预检、审核和激活分开校验：资产贡献者只能操作自己的草稿、版本、Fixture 和验证任务，题目管理者负责审核与激活。拒绝版本必须创建新版本，审核通过不自动激活。正式激活奖励使用 program-version:{versionId}:activated 幂等键，并复用现有贡献账本与冲正机制。激活事件必须冻结 versionId、programId、problemId、reviewId、programKind 和 sourceSha256；重复激活只复用同一贡献事件、组织归因和奖励投递，不得重复发放。跨题、跨作者、撤权或过期授权在服务端拒绝，不能依赖前端隐藏按钮。

公开数据贡献仍遵循 dataContributionEnabled；显式 Grant 只可在题目已发布、用户仍可见、评测资产就绪、额度、并发和 Judge 沙箱均满足时放开对应贡献动作。未发布题目不通过 Grant 对外协作，贡献者不得读取其他人的源码、Fixture、完整审计或隐藏质量证据。

## 平台题目难度

难度与六维标签独立，统一使用 D0–D14。只有已确认等级对普通用户展示；旧三档与外部 Rating 保留为证据，不自动换算。管理者在既有“标签与评价”中评定，贡献者只能建议；内容保存不能旁路修改正式等级。题库单档、区间、待评定筛选在统计与分页前执行。完整契约、校准和迁移边界见 [统一难度体系](PROBLEM_DIFFICULTY.md)。

首期代表题规模按用户确认收敛为50题，审计默认抽取50题，正式发布至少需要50题完成双人独立校准；分歧及15档正反例门禁保持不变。数量足够不等于已经完成人工评定。
