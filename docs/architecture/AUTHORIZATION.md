---
status: current
audience: development, operations
last_verified: 2026-11-17
source_of_truth: packages/contracts/src/identity.ts, auth middleware, authorization capabilities, role layouts
---

# 认证与权限

## 个人题目权限

个人题的管理权按 personalOwnerUserId 校验，学校教师上下文可操作本人题目，组织管理权限与平台管理员身份均不授予个人题编辑权。参与者只通过所属活动及其文件引用读取私有题。


## 私人题库与转移

个人管理和私人试评仅授予对应个人空间中的资产所有者。切换组织身份后按该组织的能力与题目范围校验。平台管理员的常规角色无法查看其他人的私人题面、程序、试评源码或试评记录。个人题单分享会逐条过滤私人题目，个人作者使用题目的权限与向其他空间交付资产的权限分别核验。转移授权绑定目标、资产版本和清单，任务执行与最终提交都复查。

## 登录入口

登录、注册与恢复均使用统一平台账号。`POST /api/auth/login` 仅接收用户名、密码和规范的 `workspaceMode`；旧 `role`、`mode`、`studentMode` 等字段会被严格拒绝。普通账号的校园岗位只从当前组织的有效成员关系解析，平台管理员与超级管理员使用独立的全局 `accountRole`。

登录失败保护使用“规范化用户名五分钟失败桶 + 高阈值 IP 一分钟失败洪泛桶”；机房共享网络中的成功登录不会占用失败额度。注册保留较高的共享 IP 上限，已登录密码操作按 `userId` 分桶。API 反向代理只信任 loopback，客户端不能伪造转发 IP。

统一注册支持个人入口和学校品牌入口。学校邀请码直接建立对应学校成员关系；审核制注册只建立账号和待审加入申请。注册后只展示一次八枚恢复码，服务端仅存摘要；恢复码与验证码共同核销后重设密码并撤销旧会话。验证码有效期两分钟、三次错误后失效、绑定浏览器上下文和用途；无障碍算式与图片验证码遵循相同限流。

学校专属登录页在横向 LOGO 可用时只展示图片和登录表单，不再重复显示学校名称或入校说明；没有 LOGO 或加载失败时保留校名及说明。页面始终保留可访问的学校登录标题。

学校专属入口 `/{学校地址名}`（默认 `/school-{organizationId}`）复用同一个账号登录 API 和 Cookie。地址修改后旧链接立即失效，不保留别名或重定向。未登录访问 `/org/{organizationId}` 时，服务端按组织 ID 查当前学校入口。入口地址不是授权凭证；登录后重新读取当前账号在目标学校的有效成员关系，未加入者显示明确提示并保持在品牌登录页。组织页面会话失效时回到该学校入口，不按已保存工作区或账号全局角色推断权限。品牌图片可公开读取，但草稿图片仅上传账号可读取；品牌管理需要学校设置能力或全局平台管理权限。

平台登录页在“登录”按钮正下方显示同宽、同样式的“注册”入口，直接进入 `/register`；普通平台注册无需学校邀请码。学校专属页同样显示“注册”，目标为对应学校注册页；不改变邀请码、审核、验证码和账号权限边界。

## 登录令牌

```ts
interface SessionJwtPayload {
  userId: number
  sessionVersion?: number
  accountRole: 'user' | 'super_admin' | 'platform_admin'
  username: string
  workspaceMode?: 'work' | 'personal'
}

interface JwtPayload extends SessionJwtPayload {
  organizationRole?: 'student' | 'teacher' | 'school_principal'
  organizationCapabilities?: string[]
  organizationId?: number
  organizationMembershipId?: number
}
```

浏览器和同仓脚本均使用 HttpOnly Session Cookie；登录、注册和工作区切换响应不向 JavaScript 返回 JWT。鉴权中间件不读取 Bearer Token，也不迁移 localStorage Token。缺少、无效、过期或被撤销的会话返回 `401`；已登录但角色或资源范围不足返回 `403`；数据库或认证依赖故障返回 `503 AUTH_SERVICE_UNAVAILABLE`。

`User.sessionVersion` 是账号级会话代数。修改密码、管理员重置密码或“退出其他设备”会原子递增；当前浏览器同时获得新 Cookie，其他旧 Cookie 在下一次请求返回 `401 SESSION_REVOKED`。没有 `accountRole` 的历史 JWT 直接失效，不再自动修复或续签。

Session 只持久化 `userId/sessionVersion/accountRole/username/workspaceMode`。组织 ID、成员关系 ID、组织岗位与 Capability 都由请求 URL 和 `X-OI-Organization-ID` 在请求期解析，绝不能写入 Cookie。

## 工作区模式

- `accountRole` 是账号平台身份；学校学生、教师、负责人身份只从当前 URL 对应的有效 Membership 解析。
- `workspaceMode=work`：进入管理或校园工作台，业务资源使用 `resourceScope=campus`。
- `workspaceMode=personal`：五种角色共用个人工作区，业务资源使用 `resourceScope=personal`。
- 管理员工作区是严格独立的：超级管理员只进入 `/admin`，平台管理员只进入 `/platform-admin`；管理员不创建或切换个人/校园工作区。
- 全局管理员查看训练/比赛时不受当前工作区 scope 预过滤限制；仍由 `canAccessTraining`、组织关系和比赛管理权限决定最终可见范围。普通账号继续只能访问当前 `resourceScope` 的资源。
- `POST /api/auth/switch-workspace` 只切换规范的 `workspaceMode` 并刷新 Cookie；响应不返回 Token。
- 校园请求必须显式携带 `X-OI-Organization-ID`，服务端按该组织校验当前活动 Membership；账号级请求不隐式选择学校。
- 个人工作区只输出用户名、头像、公开简介和个人 Rating，不输出实名、学校、职称或后台岗位。
- 题库的所有者头像和用户名共用同一资料入口。组织空间保留当前组织编号，个人空间使用不带组织参数的用户资料链接，头像展示不增加资料访问权限。

`organizationId` 是 `Organization.id`，用于请求头 `X-OI-Organization-ID` 和成员关系查询；
`School.id` 仅属于学校资料模型，不参与认证、授权或组织上下文。
数据库与账号/组织响应使用数字资源 ID；URL 路由参数和请求头仍是文本传输。
组织路由参数必须是有效的正整数资源 ID；旧文字标识或超出数据库整数范围的值不得传入认证服务。
Web 判断当前组织时比较规范化后的 ID，不以 JavaScript 的数字/字符串类型差异否定有效成员关系。

Web 的浏览器请求与 Next.js SSR 必须遵守相同的显式上下文规则。访问
`/org/:organizationId/*` 时，根布局和组织 `RoleLayout` 都从可信路由参数解析 Organization ID，
并在服务端请求 `/api/auth/me` 时携带 `X-OI-Organization-ID`。组织页面只使用响应中的
`organizationRole` 校验页面岗位；个人和平台页面使用 `accountRole`。不得因为 SSR 缺少组织上下文而把
全局 `user` 加入组织角色白名单，也不得把组织岗位重新写入 Cookie。组织不存在、被隔离或 Membership
无效时返回身份选择页，不按匿名会话跳到登录页；浏览器 hydration 后的上下文刷新只作为导航兜底。

组织加入申请和邀请不会改变账号全局角色。普通账号始终以 `user` 作为平台身份，进入学校 URL 后才从有效 Membership 解析学生、教师或负责人身份。完整状态机、审批边界和通知上下文见 [组织申请、邀请与成员关系](ORGANIZATION_JOIN.md)。

### 提交组织归属

校园提交同时保存 `workspaceScope=campus` 与创建时的 `organizationId`；个人提交的
`organizationId` 为 `null`。校园评测列表、题目提交列表、详情、通用重评和远程代码重新抓取都必须
匹配当前请求组织，不能只按“提交者目前属于该校园”推断历史提交归属。这样同一账号加入多个校园时，
在 B 校产生的提交不会出现在 A 校教师或该账号的 A 校工作区中。

通用重评与重新抓取只允许提交本人；比赛管理者使用活动范围重测接口，全局管理员继续使用独立管理入口。
历史校园提交依次按活动组织、校内题组织和唯一有效成员关系回填；无法确定的多组织历史记录保持空值并从
校园列表隐藏，禁止猜测归属。

## 权限矩阵

| 能力 | 超管工作区 | 平台管理员工作区 | 负责人工作区 | 教师工作区 | 学生校园工作区 | 普通角色个人工作区 |
|------|:----------:|:------------------:|:------------:|:----------:|:----------------:|:------------------:|
| 学校和负责人管理 | 是 | 否 | 本校部分 | 否 | 否 | 否 |
| 平台用户管理 | 是 | 受限 | 否 | 否 | 否 | 否 |
| OJ Cookie 配置 | 是 | 否 | 否 | 否 | 否 | 否 |
| OJ 任务、账号池 | 是 | 是 | 受限导入 | 受限导入 | 否 | 否 |
| 平台题库 | 管理 | 管理 | 使用已发布题 | 使用已发布题 | 仅教学活动 | 使用已发布题 |
| 校内题库 | 不可见 | 不可见 | 本校全部管理 | 本校已发布/自己草稿 | 仅授权教学活动 | 不可见 |
| 本校教师管理 | 是 | 否 | 是 | 否 | 否 | 否 |
| 团队、比赛、题单和提交 | 管理范围 | 管理范围 | 本校/参与 | 自有/参与 | 参与 | 个人作用域内相同规则 |
| 维护迁移 API | 开关开启时 | 否 | 否 | 否 | 否 | 否 |

具体业务接口还会检查学校、团队、创建者、Capability、资源范围和可见性。前端隐藏按钮只是体验，
不能替代后端权限校验。

服务端业务域不得互相导入对方的角色判断函数。稳定组织/团队能力集中在
`modules/authorization/capabilities.ts`，Assignment 等领域再用自己的 policy 组合资源所有权、创建者和状态。
全局路由中间件 `authorize()` 只接受并校验 `AccountRole=user|platform_admin|super_admin`；不得把
`organizationRole`、兼容 `role` 或 Membership 展示岗位传给全局管理员判断。需要同时处理平台与组织范围的应用服务，
上下文必须显式携带 `accountRole` 和 `organizationRole` 两个字段（Submission Command/Query 即采用此契约），禁止再定义
一个含混的 `role` 后按取值猜测身份来源。普通“登录即可读取”的路由只使用 `authenticate`，资源、平台和组织范围继续由领域
Policy 校验，不能用学生/教师/负责人枚举代替登录态。

`OrganizationMembershipRole` 与 `OrganizationMembershipCapability` 是组织授权的唯一事实源。认证中间件按请求中的组织 ID 解析唯一基础 RoleAssignment 和 CapabilityGrant；缺少基础角色或同时存在多个基础角色时返回 `403 ORGANIZATION_AUTHORIZATION_INCOMPLETE`。生产数据已通过离线审计归一，运行时不读取旧角色映射，也不暴露在线迁移开关。后续一致性检查和修复只能通过受控离线脚本执行。

两张授权关联表分别使用 `(membershipId, roleKey)` 与 `(membershipId, capabilityKey)` 作为复合主键，
不生成无业务用途的独立 ID。对应结构变更仅在数字 ID 收敛分支的隔离库演练，正式环境仍以已部署版本为准。

登录审计 `LoginLog.id` 改由数据库分配正整数；登录、失败记录和账号权限判定不依赖日志主键。
该变更目前只在数字 ID 迁移分支与隔离库验证。

资源所有权回归矩阵同时固定以下边界：平台管理员和超级管理员都可读取全局提交；组织活动只有负责人、
创建者和超级管理员可管理，平台管理员仅有全局只读访问；校园团队同样只有 owner/admin 与超级管理员
可管理；平台管理员与超级管理员可以管理平台题，但都不能绕过组织上下文读取或修改校内题库。

## 组织数据采购权限（分支实现，待验收）

组织资产查看 `organization.finance.view` 与支出 `organization.finance.spend` 是独立能力。负责人和组织管理员默认可以支出；教师默认只能查看，`contest.manage` 不能代替采购授权。显式规范 CapabilityGrant 可以授予支出能力，授权撤销、成员失效或账号停用后新采购被拒绝。扣组织钱包前必须在购买事务内重新解析授权；全局平台岗位不能在没有有效成员关系时借此支出。个人付款购买比赛许可证仍遵循比赛管理与个人余额边界，不会扣组织余额。

## 敏感边界

### OJ 配置

- `GET/PUT /api/oj-fetcher/platforms/:platform/config`：仅 `super_admin`。
- 读取只返回配置状态和脱敏信息，不返回 Cookie 原文。
- 抓题任务：`super_admin` 和 `platform_admin`。

### 离线迁移与审计

一次性数据修复只通过服务器离线脚本运行，先生成审计报告与快照，再在事务中应用。HTTP 不提供通用迁移或修复入口。

### 评测机

- `/ws/judge` 在开发和正式环境都要求 `JUDGE_TOKEN`。
- `ALLOW_UNAUTHENTICATED_JUDGE=true` 只用于显式 loopback 测试。
- Token 不进入浏览器、HTTP 响应或普通日志。

### 校内题库

- 题目列表、详情、附件、测试数据、Judge 配置、AI 和提交共用服务端题目访问策略。
- 学生访问原始题库列表返回 `403 TEACHER_ONLY`；指定题目或文件 ID 时返回 `404`。
- 教师必须处于 `work` 工作区且具有学校关系。不满足时分别返回
  `WORKSPACE_MODE_REQUIRED` 或 `SCHOOL_MEMBERSHIP_REQUIRED`。
- 跨校题和学校题对平台/超级管理员都返回 `404`，平台岗位不是学校内容的旁路。

平台题库的管理权限不要求 `organizationId`：平台/超级管理员在独立平台工作区可以管理平台草稿、题面、评测配置和 Checker；学校题仍必须匹配当前组织和学校岗位。

### 学校组织生命周期

学校列表、创建/编辑学校、负责人和校园成员总览接口仅允许 `super_admin`；`platform_admin` 不得通过 API 旁路进入学校管理。

## 前端会话

根布局通过服务器 Session 初始化全站唯一的 `AuthProvider`；`RoleLayout` 只做权限、上下文和 AppShell 选择，不能创建第二份客户端身份状态。这样从校园或个人工作区进入公共内容时不会因卸载内层 Provider 退化成匿名。`AuthProvider` 根据 `role:organizationId:organizationRole:userId` 计算 `sessionKey`，用于账号或工作区切换后让组件和缓存重新
挂载。它不是数据库字段、访问令牌或后端隔离机制。真正隔离由 JWT、权限中间件和
资源查询条件完成。

前端导航上下文先按全局角色约束，再按 URL 解析组织或个人工作区。超级管理员与平台管理员访问 `/account/*` 时仍属于平台上下文；Logo 和全局内容入口必须直接返回 `/admin` 或 `/platform-admin`，不得经过不存在的个人工作区。组织上下文失效后返回 `/identity?organizationUnavailable=1`，由用户选择仍有效的身份。

普通账号在校园页面的负责人、教师和学生能力必须来自当前 URL 的组织 ID 对应的有效 Membership，解析结果写入 `organizationRole`；账号页面的 `/auth/me` 不选择“最早加入的学校”。教师与负责人导航必须提供评测记录诊断入口，负责人额外提供教师与权限入口。校园 Dashboard 的团队查询必须携带当前组织上下文；即使同一账号属于多个学校，也只能统计当前学校的数据。

组织上下文明确返回 `ORGANIZATION_ACCESS_DENIED` 或 `ORGANIZATION_NOT_AVAILABLE` 时，当前 `/org/:id` 页面清除该组织缓存并回到身份选择；普通资源级 `403` 不触发工作区退出。

浏览器登录由 Server 设置同域 `HttpOnly`、`SameSite=Lax` 会话 Cookie；正式环境同时要求 HTTPS 和 `Secure=true`。鉴权中间件只读取 Cookie，不支持 Bearer 或 localStorage Token。

账号资料只编辑用户名之外的全局字段：用户名只读，头像、邮箱、手机号和简介属于账号。学校真实姓名属于各自 Membership Profile，不允许账号页将某一学校姓名冒充为全局姓名。

右上角铃铛保持“账号 + 当前学校”上下文；`/account/notifications?view=account` 是全账号消息中心，聚合账号通知和用户全部有效学校通知并标注来源学校。`legacy` 学校不进入聚合，可操作状态始终由服务端按通知对应学校实时计算。

## 组织 V3 关联说明（2026-10-22）

组织通用化后仍坚持账号身份与组织成员身份分离。学校、培训机构和教练工作室共享平台 User，但每个请求必须按当前组织、有效 Membership、RoleAssignment、Capability 和资源归属重新鉴权；切换组织不会把岗位或资料带到另一组织。开放加入只能授予学员身份，教练、管理员和所有者岗位必须由服务端审批或受控邀请授予。

个人档案入口位于 AppShell 左下角账号菜单的“个人主页”，与编辑账号资料的“个人信息”分开。普通账号入口与首页统一为 `/personal`；本人 `/profile/user/:userId` 规范导航到该页，他人账号与组织成员档案不变。全局管理员保持账号档案入口，不进入个人工作区。档案身份仍使用 User 数字编号，不携带组织成员编号。资料路由允许账号级 `user`、`platform_admin` 与 `super_admin` 访问；组织资料和公开字段仍由各 API 独立鉴权、按隐私设置过滤。档案总览 GET 显式声明严格空查询契约，普通无查询请求不得被误判为 422，额外作用域参数仍被拒绝。

## 难度评定权限

个人资料的公开档案、统计、比赛及活跃记录开关使用共享表单控件并保留逐项可见标签；控件样式不改变隐私字段或默认值，公开查询仍由服务端按每项设置过滤。前端控件契约与隐私权限必须分别回归，不能以复选框可操作代替数据过滤验收。

难度接口复用题目可见性及组织范围，未知和无权题目使用原防枚举响应。题目管理者可确认、复核和校准；显式贡献权限仅开放证据建议，不授予确认权。普通用户不读取旧值、私有外部证据或评价历史；个人成长档案只投影已确认等级，不读取组织隐私。标准发布仅平台管理者可执行，仍须满足真实独立校准门禁。

## 本人跨组织学习待办

`/api/me/learning-tasks` 仅允许已认证本人的个人上下文，不能传入他人账号或任意组织参数。组织列表来自规范授权解析，要求有效账号、组织、成员及角色；旧学校隔离规则继续生效。作业需实际分配给本人且已到发布时间；完成后的未解决订正独立保留。训练需本人有效参与且当前阶段的分组成员已确认。任务不进入公开档案，链接携带原业务上下文但不替代目标接口鉴权。

`/api/me/organization-learning-tasks` 复用同一聚合服务，但由组织上下文中间件限定当前组织；服务端按当前用户在该组织的有效成员关系过滤，客户端不能通过查询参数切换组织或读取其他成员任务。

## 监护资料所属组织（2026-11-17）

监护关系列表姓名只读取 GuardianLink 所属组织的有效学生资料，没有匹配成员时降级账号用户名，不取另一组织第一条资料。

## 工作区切换

组织工作区的可用模块和导航均不包含知识广场。用户从个人知识广场切换到任一组织时进入该组织概览。学生的团队和排名入口归入「学习」。

工作区目录与路由共用角色可用模块定义。组织负责人切换时保留目标组织允许的分区，其余回到概览。导航只控制入口，访问资源仍由业务接口鉴权。

## 评测基础设施诊断

仅 super_admin、platform_admin 可以访问管理诊断。评测列表需明确请求全局管理视图，由服务端同时核对账号角色；历史筛选只在管理视图生效。个人练习的私密边界与内部验证任务隔离继续生效。诊断只返回限定的业务和机器字段，不授予代码阅读权限。连接对端、内外网 IP、会话标识、数据目录不进入教学、个人或比赛视图。
