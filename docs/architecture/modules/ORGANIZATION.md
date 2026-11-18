---
status: current
audience: development, operations
last_verified: 2026-11-17
source_of_truth: apps/server/prisma/schema.prisma, apps/server/src/modules/organization, apps/server/src/modules/organization-join, apps/server/src/modules/organization-creation, apps/server/src/modules/authorization, apps/server/src/routes/workspaces.ts
---

# 组织与学校领域

学员资料编辑将字段校验、保存错误和首次加载失败分开处理；保存失败保留输入并显示可重试错误，取消编辑经过未保存保护并恢复原档案。保存已成功但后续读取失败时，只允许重读资料，不能以旧版本再次写入；跨组织或成员切换后的迟到响应不回填当前页。

## 学员档案教学行动

学员详情读取真实的 `OrganizationMembership.joinedAt`，空值显示“未记录”，不使用创建时间冒充加入时间，也不展示内部成员编号。`canManageCoaches` 由服务端当前学员管理能力计算；教练调整入口回到带用户名查询的现有学员管理页，原写接口仍逐次鉴权。

`learnerDetail.summary` 不再返回未经资源授权的团队、作业、训练和提交总数，而返回 `assignments`、`trainings` 和原有审计记录。教学行动只读取当前组织、当前学员的近期事实：每类最多检查最新 40 条记录，按原领域的 `canManageAssignmentResource` / `canManageSession` 逐项复核后各返回最多 5 项。不把截断窗口当作总数，不把查看学员档案当作其他教师私有资源的访问权。训练排除撤权参与者，只链接学员已确认阶段及分组，不用整场当前阶段冒充其安排。

行动只包含标题、业务状态、有效截止时间及必要导航身份，不含成绩、评测结果、源码或隐藏结果。点击后进入原作业或训练页面，由原领域再次授权；训练链接保留阶段、组和题目 Tab。此读模型不新增成绩表，不改变评分、提交或课堂安排。验证范围为组织越权、资源权限撤销、无确认阶段、有限查询和链接恢复；新增测试需由集成任务统一运行，静态改动不代表浏览器或数据库已验收。

个人导航入口统一称为“我的组织”，具体校园、培训机构与工作室仍使用其自身名称和成员关系。

公告统一存放于 `Organization.announcement`；`School` Prisma 模型及隔离库 seed 不再声明或写入已由正式迁移移除的学校公告字段。发布前须以重新生成的 Client 完成空库 seed 与备份恢复升级核验，不能绕过初始化失败。

## 边界与身份

`User` 是平台账号，全局身份只应使用 `user | platform_admin | super_admin`。学生、教师和学校负责人是某个组织内的
`OrganizationMembership.memberRole`，不得通过改写账号全局角色授予。一个账号可以同时加入或负责多个学校。

组织目录与“我的组织”响应中的关系记录、组织 ID 使用数字资源 ID。浏览器将其作为不透明标识处理，拼接路由时显式转为字符串；不再要求数字主键符合旧 UUID 字符串契约。

组织上下文由 URL `/org/:organizationId/*` 和 `X-OI-Organization-ID` 显式选择。服务端必须重新查询当前账号在该组织的
有效 Membership；不从 JWT 旧 `schoolId/teacherId/studentId` 或“最早加入的学校”推断。

```text
Account Identity
  User(user | platform_admin | super_admin)
        │
        ├─ OrganizationMembership(student | teacher | school_principal | organization_admin)
        │       ├─ StudentProfile / TeacherProfile
        │       ├─ RoleAssignment
        │       └─ explicit CapabilityGrant
        └─ PersonalProfile
```

## 通用组织类型基础（PR-01，2026-10-21）

本批先完成通用组织的领域边界和数据承载，不把非学校组织伪装成学校：

- `school` 继续使用 `School` 扩展资料和学校目录治理。
- `training_institution` 使用 `OrganizationInstitutionProfile`，平台核验后可进入公开目录。
- `coach_studio` 使用 `OrganizationCoachStudioProfile`，默认隐藏，必须显式发布。
- 组织负责人使用独立的 `organization_admin` 组织岗位，能力模板与学校负责人同等受 Capability 控制；全局账号仍保持 `user`。
- `OrganizationCreationApplication` 的学校字段只对学校类型必填，其他类型通过通用描述和扩展资料提交；批准时按类型创建对应扩展资料。
- 迁移文件 `20261021150000_generic_organization_profiles` 只在受控迁移窗口执行，本分支没有对远端数据库直接执行迁移。

现有学校页面保持既有信息架构；培训机构和教练工作室复用同一组织工作区、成员、活动和能力模型，不再另建学校专用账号或第二套成员关系。组织信息页按组织类型读取对应扩展资料，学校专属的学制、办学性质和公告字段不会出现在通用组织中。

## V3 收口进度（PR-00～PR-06，2026-10-22；PR-07 待生产验收）

本阶段已完成基础安全边界、通用组织类型、组织工作区资料、学员—教练归属和服务端待办聚合：

- 开放注册只允许创建普通学生成员；教师、教练和管理岗位必须来自已授权邀请或组织审批，客户端不能自行提交岗位身份。
- 成员启停只更新 `OrganizationMembership.status`，这是认证与访问事实；学生/教师资料的 `profileStatus` 独立保留展示与档案生命周期。归档/恢复才同步两者；服务端访问校验始终以成员关系为准。
- 组织成员编辑接口只维护组织资料，不提供代改密码；账号密码由账号本人安全设置或恢复流程处理。
- 学员管理提供真实的批量导入预览与确认接口；仅匹配已有平台账号，不按姓名合并、不重置密码，未知账号转入邀请流程。
- “移出组织”“禁用成员”“恢复成员”等界面文案对应成员关系语义，不再误导为删除全局账号。

本阶段不修改现有学校模型、不改变历史组织数据；通用组织通过独立扩展资料接入工作区，不能被伪装成学校。

### 组织 V3 灰度开关（代码与隔离环境）

组织 V3 的通用类型入口由服务端环境变量 `ORGANIZATION_V3_ROLLOUT` 控制，未知值始终失败关闭：

- `off`：关闭培训机构和教练工作室入口，学校入口保持原有行为；
- `all`：开启两个通用组织类型；
- `type:training_institution` 或 `type:coach_studio`：只开启指定组织类型；
- `organization:<数字组织编号>`：只开启指定组织。

未设置时，生产环境默认关闭通用组织，测试与开发环境默认开启，便于隔离回归。组织创建、公开入口、主动申请、邀请接受、品牌读取和组织管理入口均使用同一判定；未知组织类型、无效配置和关闭后的已存在组织按失败关闭处理，不通过前端隐藏代替服务端校验。灰度启用前必须准备可恢复备份、错误率与权限拒绝监控、未分配成员积压观测以及关闭开关后的回滚演练；本地/隔离测试通过不等同于生产启用。

### PR-07 收口边界

代码和隔离测试已覆盖三类组织的公开入口、注册、审批、成员资料和组织工作区边界：学校、培训机构、教练工作室分别使用自己的扩展资料，未知组织类型和无权组织访问均按失败关闭处理。组织注册入口套件当前为 15/15，所有权矩阵为 3/3。

PR-07 尚未宣称完成生产灰度。正式启用前仍需由部署任务提供目标组织或组织类型开关、可恢复数据库备份、观测窗口、错误率/权限拒绝/归属冲突/未分配成员积压指标，以及回滚演练证据。未完成这些外部条件前，不执行数据库迁移、不修改生产组织数据，也不把隔离测试结果当作线上验收。

## 核心模型

- `Organization`：组织聚合根；`Organization.type` 只允许 `school`、`training_institution`、`coach_studio`；学校使用 `School`，培训机构使用 `OrganizationInstitutionProfile`，教练工作室使用 `OrganizationCoachStudioProfile`。
- `School`：学校资料、规范化 `nameKey`、业务状态和目录状态。
- `OrganizationMembership`：正式或历史成员关系，目标状态为 `active | disabled | archived`。
- `OrganizationMembershipRole` / `OrganizationMembershipCapability`：规范化岗位分配和显式能力授予。
- `OrganizationJoinApplication`：用户主动申请加入，与 Membership 分离。
- `OrganizationInvitation`：学校主动邀请，与申请独立。
- `OrganizationCreationApplication`：申请创建新组织，不复用加入申请；学校专属字段仅在 `type=school` 时填写，其他类型使用通用描述与扩展资料。
- `OrganizationAuditLog` / `PlatformAuditLog`：分别记录组织内和平台级敏感操作。

## 目录治理

`Organization.status` 和 `School.status` 表示业务启停；`School.directoryStatus` 单独表示发现与隔离：

| 状态 | 公开目录 | 已有成员工作区 | 用途 |
|---|---:|---:|---|
| `verified` | 是 | 是 | 正式学校 |
| `pending` | 否 | 是 | 等待平台核验 |
| `hidden` | 否 | 是 | 合法但不公开 |
| `legacy` | 否 | 否 | 历史测试/脏数据永久隔离 |

`legacy` 不进入目录、本人组织、工作区、申请或邀请流程，也不占用正式学校名称唯一键；关联历史数据保留。

## 加入、邀请与创建

`joinPolicy` 为 `open | approval | invite_only | closed`。`open` 注册后直接加入，`approval` 接受主动申请并由管理者审核，`invite_only` 只接受一次性邀请，`closed` 同时阻止新申请和普通邀请。
现有和新建组织默认 `invite_only`；培训机构可在平台核验后进入目录，教练工作室默认隐藏，需显式发布。

审批、接受邀请和创建学校必须在 Serializable 事务和 advisory lock 内完成：锁定业务记录、校验 pending/名称/成员状态、
创建或恢复 Membership/Profile、更新状态、写审计和通知，任一步失败整体回滚。并发重复操作返回 409。

教师只能邀请或审批最终归属自己的学生；负责人管理全校学生与教师。`disabled` Membership 不能通过申请自行恢复；
`archived` 恢复时复用原 Membership ID 以保留历史关系。

超管批准组织创建申请和直接创建共用 `createSchoolOrganizationCore()`。创建事务同时产生 Organization、`verified` School、
`school_principal/employee` Membership、TeacherProfile、负责人指针和审计；不改写现有账号的全局角色。

## 组织品牌与专属入口

平台账号体系保持唯一；学校专属入口默认是 `/school-{organizationId}`，负责人可修改分享地址后缀；入口只决定登录页展示与登录后的目标学校，不创建第二套账号或会话。公开入口只返回活动、未隔离学校的名称、加入策略与品牌素材地址；不暴露成员名单。登录后必须按该组织重新解析有效成员身份，无成员不能因为知道专属地址而进入校园工作区。组织页面的匿名会话返回对应专属入口，过期会话不显示平台品牌占位。

`OrganizationBranding` 是组织的一对一品牌资料：当前分享标识、头像文件、横向 LOGO 文件、入口启用状态和并发版本。分享标识只允许 3～48 位小写英文字母、数字和连字符；其他学校的 `school-{id}` 默认地址不可占用。修改时检查当前标识冲突及根路径保留词；旧地址立即失效，不保留别名、重定向或访问记录。停用或隔离学校不能通过专属入口访问。新建组织的两条路径（超管直接创建、申请审批通过）都要求创建前上传方形头像，并至少提供横向 LOGO 或横向横幅之一；旧的头像+LOGO 双图请求继续有效；上传草稿属于上传账号，审批事务中验证归属后将图片与组织绑定。旧组织不强制补图，界面安全回退为组织名称，不回退显示平台 LOGO。负责人可在组织管理的“组织品牌”标签更新；超级管理员和平台管理员可通过管理接口更新。更新采用版本比较，旧图片撤销公开权限并由回收任务处理；文件内容只经图片解码、尺寸与宽高比校验后规范化为 WebP，不接受客户端指定的素材地址。

分享链接不是保存的品牌字段。组织品牌页只常驻显示相对入口；用户点击“分享”时，才使用浏览器当前的协议、域名和端口与已保存的学校地址拼成完整链接，并通过统一详情弹窗提供复制。更换域名访问后重新分享即使用新来源，不采用部署 IP、环境变量或上次生成的完整地址；未保存的地址草稿不参与分享。关闭弹窗不保存数据，学校或已保存地址变化时清除旧分享结果。HTTP 复制继续使用现有剪贴板降级，失败时保留链接供手动复制。本交互不负责域名解析、证书签发或服务器域名切换。

组织工作区与切换器使用同一品牌数据：头像用于工作区标识，横向 LOGO 用于顶部与专属登录页；仅提供横向横幅时，顶部使用该横幅作为组织品牌素材。普通账号没有组织成员关系时只能看到公开入口，不会因上传或浏览品牌文件获得学校访问权。未提交图片草稿超过 48 小时回收；待审核创建申请所引用的草稿受保护，拒绝或撤销后回收。品牌迁移只给历史组织建立名称回退记录，不修改现有 Membership、Profile 或学校状态。
校园信息页标题旁的方形标识也显示当前学校头像；只有未设置头像或图片加载失败时才回退为校名首字。顶部继续使用横向 LOGO，两处不重复展示横向素材。


学校创建（申请和超管直接创建）与品牌编辑共用“选图 → 调整 → 预览 → 确认上传”组件；提示分别使用“提交申请”“创建学校”和“保存品牌”，保留已选文件名与准备状态。头像以 1:1 裁切导出 512×512 WebP；横向 LOGO 默认完整保留原图，画布按原图比例初始化（允许范围为 1.8:1～8:1），支持数值输入及滑杆连续调整，4:1、6:1 仅作为快捷选项。预览按真实画布展示留白，裁切模式继续支持拖动、缩放与键盘调整。导出宽度为 1600 像素，高度按比例计算；边界取整后仍须满足服务端宽高比限制。原图支持 JPG、PNG、静态 WebP，不超过 20 MB，宽度至少 128 像素，头像高度至少 128、LOGO 高度至少 64 像素，宽高均不超过 4096 像素；导出上传不超过 4 MB，服务端继续解码、校验并规范化。创建学校须提供两张图片；编辑时可只更换其中一张，另一张文件引用不变。取消不上传，上传失败保留预览供重试；确认上传仅产生当前账号的短期草稿，提交创建或保存品牌后才正式生效。

## Capability 授权迁移

岗位是资料和默认能力模板，Capability 才是授权事实。核心组织授权已经固定读取规范化
`OrganizationMembershipRole` 与显式 `OrganizationMembershipCapability`，不再提供 legacy/hybrid fallback。
`memberRole` 继续用于学生/教师资料分类和 UI 岗位展示，但不能直接授予业务权限。

组织成员 HTTP 路由必须声明稳定 Capability；业务服务接收解析后的 Capability 集合，不接收并比较 `actor.role`。
当前基础映射为：成员均可 `organization.view`；教师默认拥有学生查看/管理、作业和比赛能力；负责人额外拥有教师查看/管理与
`organization.settings`。教师只能管理归属自己的学生这一资源范围同样从 Capability 派生，不能回退到 `memberRole` 分支。

批量解析器为列表、通知和排名提供与详情策略相同的 Capability 投影；组织加入/邀请、作业范围、补题作业、全校训练名单、
组织数据许可证、Candidate 管理预算和比赛管理员排除均不得再次查询 `memberRole` 决定权限。组织资源只使用规范路由和 Capability 策略；不得重新引入 `Request.user.role` 的校园岗位判断。

所有 Membership 创建、恢复、导入和负责人交接接受都在原业务事务内同步基础 RoleAssignment；学校负责人以 `School.currentPrincipalMembershipId` 为事实源，培训机构与教练工作室以唯一有效的 `organization_admin` 成员为所有者事实源。负责人交接先记录待确认提议，只有被交接者接受后才切换 Owner/负责人指针；通用组织的原所有者降为教师，学校的原负责人降为教师；附加岗位和显式能力不会因基础岗位
变化而被误删。负责人事实不唯一或已被其他操作改变时，交接失败关闭并要求重新发起，不自动猜测或覆盖。角色一致性检查与修复仅通过服务器离线任务执行：未知角色 fail closed，缺失或冲突的基础角色按成员关系幂等修复。

组织可分别授予和收回成员的题库接收权限（`problem.transfer.receive`）和迁出权限（`problem.transfer.move.out`）。成员权限页通过 `GET/PUT .../members/:membershipId/transfer-permissions` 管理这两项权限。接收、任务执行和提交各自按当前组织权限校验，撤权会阻断尚未完成的交付。

## 学校账号接入与邀请码

学校专属入口复用唯一平台账号。个人注册不授予学校权限；审核制注册只生成待审加入申请；个人一次性邀请码在事务中激活学校成员关系。负责人可签发学生和教师码，获授权教师只可签发归属自己的学生码。每枚有效期七天、仅能核销一次、可撤销；明文只在生成时展示，数据库只保存摘要。学校停用、隔离或关闭加入时禁止核销。已有成员加入第二所学校不改变原成员关系。

组织工作台的待办和统计由服务端组织 Inbox 聚合，按当前 Capability 返回加入申请、未分配学员、作业、训练、比赛及团队计数；前端不再用截断列表推算总数。

## 通知与工作区

通知上下文为 `account` 或 `organization:<organizationId>`。邀请与申请结果是账号通知，学校待审是组织通知；未读数与业务
pending 数分离。`/api/workspaces` 动态读取有效 Membership，新组织不需重签 JWT。工作区失效时返回
`ORGANIZATION_NOT_AVAILABLE` 或 `ORGANIZATION_ACCESS_DENIED`，Web 清理当前组织上下文并回到身份选择。

## 不变量

- 用户名全局唯一，密码只存 bcrypt 哈希。
- 学校正式全称的 `nameKey` 在 `pending/verified/hidden` 中全局唯一。
- 平台管理员不因全局角色自动成为学校成员，也不能跳过组织资源范围。
- 前端隐藏按钮不是权限；每个写接口在事务前重新校验 Membership、Capability 和资源所有权。
- 不物理删除仍被提交、比赛、训练、题单、团队或审计引用的组织数据。

详细状态机见 [组织申请、邀请与成员关系](../ORGANIZATION_JOIN.md)，鉴权边界见 [认证与权限](../AUTHORIZATION.md)。

## 工作区进入与 SSR 上下文（2026-09-24）

组织身份是请求上下文，不写入账号身份。/org/:organizationId/* 的服务端布局必须把 URL 中的 organizationId 传给 getServerSession，由服务端以 X-OI-Organization-ID 调用 /api/auth/me，从而在 SSR 阶段解析当前成员关系和组织角色。页面不得在首屏渲染前等待 /api/workspaces 发现列表，也不得把账号角色 user 当作组织角色授权。

WorkspaceSwitcher 只在用户主动打开切换器时懒加载组织列表；当前组织标题优先使用 SSR 返回的组织上下文。组织访问被拒绝返回 403，身份服务不可用返回 503/degraded，均由页面显示明确恢复提示。该约束保证个人 → 组织、组织 A → 组织 B 和组织 → 个人切换不因额外发现请求阻塞。

## 2026-09-24 — 工作区进入性能与 SSR 身份上下文收口

- 组织页面不再在首屏等待 /api/workspaces 发现列表，直接消费 /api/auth/me 的组织上下文；无权访问与身份服务降级分别显示 403/503 恢复状态。
- WorkspaceSwitcher 改为打开时懒加载，SSR 已知组织标题立即可见，避免切换器的 mount-time 请求阻塞工作区进入。
- Server authenticate 建立请求级账号与组织授权快照，/api/auth/me 复用该快照，避免同一请求重复读取 User/Membership；JWT、权限和 API 契约保持不变。
- 补充组织工作区 SSR 上下文架构说明，并通过 Web/Server 类型检查与定向回归测试。

## 组织管理表单布局

直接创建与编辑学校包含学校信息、品牌、联系和负责人等多个分区，不能复用登录或短表单的窄列。两页使用应用标准宽度和共享分区组件，宽屏并排、窄屏堆叠；图片调整、校验、负责人创建、保存和权限规则不变。品牌单独保存仍不隐式提交其它学校资料。

平台管理员编辑学校时，品牌读取和更新必须使用显式平台上下文，不携带校园 Header；校园设置仍使用指定组织上下文。服务端继续独立校验全局管理角色或组织设置权限，不能通过把管理员伪装成学校成员来绕过鉴权。

## 学员—教练多关系（PR-05，2026-10-22）

学员和教练的关系属于组织成员关系，不写入全局账号，也不再使用整场组织的单一教练字段作为唯一事实。`OrganizationLearnerCoachAssignment` 允许一个学员拥有一个当前 `primary` 主教练及多个 `collaborator` 协作教练；关系包含有效时间、结束原因、操作者和版本号。

- 主教练变更会在同一组织事务中结束旧关系、建立新关系，并同步更新学生资料中的当前主教练投影；历史归属仍保留在关系表。
- 每次写入都要求 `expectedAssignmentVersion`，组织与学员组合使用事务 advisory lock；并发修改只允许一个请求成功，失败返回版本冲突。
- 教练成员必须属于同一组织且为有效教师/负责人/组织管理员；学员成员必须是同一组织内有效学生。
- 结束关系必须填写原因；结束后不删除学员进度、提交或训练记录。
- 读取路径为 `/api/organizations/:organizationId/members/learners/:membershipId/coaches`；新增和结束分别使用同路径的 `POST` 与 `DELETE`。浏览器只能通过组织 Feature API 调用这些契约。
- 学员详情页使用 `/org/:organizationId/learners/:membershipId`，服务端通过 `/api/organizations/:organizationId/members/learners/:membershipId/detail` 按成员编号读取，避免把档案编号暴露为页面身份。

这套关系只表达“谁负责这名学员”，不自动授予跨组织权限；业务数据访问仍由组织 Capability 和资源范围共同决定。


### 账号凭据边界

组织管理页面只负责成员资料、归属与状态，不提供既有成员的密码重置入口。创建成员时填写的密码仅作为初始凭据；成员后续必须通过本人账号安全设置或平台恢复流程修改密码。组织管理员的编辑请求也不会接收密码字段，避免组织权限越权修改平台账号凭据。\n\n## 三类组织统一资料架构（2026-10）

组织是共同业务容器，类型限定为学校、培训机构和教练工作室。三类组织共享头像、名称、地区、简介、公告、负责人、联系方式、品牌入口和成员/加入结构；类型专属资料通过 profile.type 判别。学校使用学校类型、办学性质和学制，培训机构使用培训方向，教练工作室使用工作室方向。共享界面不得把“学校”作为默认称谓，未知类型只显示“组织”安全文案。\n

## 工作台责任范围（2026-11-17）

组织管理员可看组织范围；教练的团队限本人有效 owner/admin 关系，教学活动限本人创建或管理团队。学生只看本人有效参加的团队、被分配作业、有效参与的训练及比赛，不返回加入审批和未分配学员等管理计数。计数与列表共用条件，ENDED 阶段显示已结束。详情接口继续独立鉴权。
