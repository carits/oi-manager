---
status: current
audience: development, operations
last_verified: 2026-10-22
source_of_truth: Prisma schema, organization-join, organization-creation and school-directory governance services, notification application service
---

# 组织申请、邀请与成员关系

组织公开入口由统一品牌查询返回固定 organizationType；品牌可选头像、横向 LOGO 与横向横幅，displayMode 只在已有横幅时切换，注册页按组织类型显示学校或组织；公开入口不再把培训机构、教练工作室伪装成学校。组织加入流程统一面向 `school`、`training_institution`、`coach_studio` 三种固定类型；学校资料仍由 `School` 扩展表承载，培训机构和教练工作室分别使用独立扩展资料。普通账号的全局角色是 `user`；学生、教师和学校负责人均由当前有效 `OrganizationMembership.memberRole` 决定。组织上下文继续由 URL 与 `X-OI-Organization-ID` 解析。

## 当前实现状态（2026-10-21）

`approval` 已恢复为独立加入策略：用户可提交加入申请，申请保持 `pending`，由具备对应成员管理 Capability 的负责人审核；它不等同于 `open`，不会在注册时直接创建成员。申请创建使用组织级事务锁和待审去重，审核通过后才创建或恢复 Membership/Profile，并写入组织审计与账号通知。公开注册仍只允许普通学生身份，教师/教练岗位必须经邀请或审批。

`open` 仍表示学生注册后直接加入，`invite_only` 只接受组织邀请，`closed` 同时关闭主动申请与普通邀请。前端加入设置与组织目录必须原样展示四种策略，不能把 `approval` 映射成“开放注册”。

## 领域边界

- `OrganizationJoinApplication` 保存用户主动申请及审核结果。
- `OrganizationInvitation` 保存学校主动邀请及用户响应。
- `OrganizationMembership` 只保存正式或历史成员关系，目标状态为 `active/disabled/archived`。
- `UserNotification` 只负责消息展示；已读状态不是申请或邀请状态。
- `OrganizationAuditLog` 持久化加入策略、申请审批和邀请操作。
- `OrganizationCreationApplication` 专用于普通账号申请创建组织，不与加入申请、邀请或 Membership 复用。
- `PlatformAuditLog` 保存创建申请、撤销、审核和超管直接创建的平台级审计。

学校目录可见性由 `School.directoryStatus` 单独管理；培训机构和教练工作室分别由对应扩展资料的 `directoryStatus` 管理：`verified` 进入公开目录，`pending` 等待核验，`hidden` 仅对已有成员可用，`legacy` 为永久历史隔离。它不替代 `School.status` 或 `Organization.status`。普通用户的组织上下文、工作区、本人组织、申请和邀请均拒绝 `legacy`；超管只能从治理界面查询其引用和审计。学校资料是否完整只影响展示提示，不决定目录可见性。

现有学校和新学校默认 `joinPolicy=invite_only`。`approval` 开放申请，`closed` 同时关闭申请和普通邀请。负责人可以修改策略；超级管理员可以管理和审计，但不通过个人入口加入学校。

## 权限

负责人可处理全校学生和教师申请、邀请学生或教师。普通教师只能查看学生申请、邀请学生，并且批准或邀请后的学生必须归属该教师。教师不能读取或处理教师申请。`disabled` Membership 不能通过申请或邀请恢复；`archived` Membership 可原位恢复以保留历史关系。

所有审批、接受邀请和 Membership/Profile 写入都在同一 Serializable 事务及组织 advisory lock 内完成。并发重复处理返回明确 409，不允许产生两个成员关系。

## 创建学校

状态正常的普通账号能提交组织创建申请，`super_admin/platform_admin` 不使用个人申请入口。新账号的全局角色为 `user`；生产库账号全局角色已归一，组织岗位不再从 `User.role` 兼容解析。一个账号可以同时加入或负责多个学校，但同时最多一条 pending 创建申请，滚动 24 小时最多提交 3 次。被拒绝的同一规范化学校名称对原申请人冷却 24 小时。

正式学校名称按 NFKC、去除首尾空白、合并连续空白和小写化生成 `School.nameKey`，在 `pending/verified/hidden` 学校间全局唯一；`legacy` 的 `nameKey` 为 null，不占用正式名称。超管批准和直接创建共用 `createSchoolOrganizationCore()`：一次事务内创建 Organization、`verified` School、`school_principal/employee` Membership、TeacherProfile、负责人指针和审计。批准只增加组织身份，申请人的 `User.role` 仍为 `user`，工作区由 `/api/workspaces` 动态读取。

## 通知上下文

通知使用：

```text
account
organization:<organizationId>
```

个人空间与铃铛读取 account；组织空间铃铛读取 account 加当前 organization。完整账号消息中心使用 `view=account`，读取 account 加用户全部有效组织并显示来源学校，`legacy` 组织除外。学校邀请和申请结果属于 account，加入申请待办属于 organization。通知动作按通知记录的组织重新校验 Membership，不能复用另一个学校的当前页面上下文。铃铛未读数和业务 pending 数量分别计算。

## 兼容迁移

组织邀请、通知、relationType 与学校名称键已完成迁移。后续一致性检查使用服务器离线审计任务；发现无法解析通知、关系冲突或名称碰撞时停止，不猜测归属。

历史学校目录状态由离线审计任务维护。任务不删除成员、团队、活动、题单和提交；恢复 legacy 学校时仍必须通过名称唯一校验。

## 通用组织类型（PR-01，2026-10-21）

组织目录和加入申请使用固定类型枚举：学校、培训机构、教练工作室。目录只展示已核验的学校或扩展资料；教练工作室默认隐藏。负责人岗位使用 `organization_admin`，不提升账号全局权限。数据库迁移会把创建申请中的学校专属字段改为可空，避免培训机构和教练工作室被迫填写学校学制或学校性质。

## 学员—教练归属（PR-05，2026-10-22）

组织成员管理支持一个学员对应主教练和协作教练。关系由 `OrganizationLearnerCoachAssignment` 保存，主教练和协作教练均必须是同一组织内有效成员；关系结束不删除学员资料或历史学习数据。写入接口要求带当前归属版本，服务端在组织—学员事务锁内执行并记录审计，避免并发管理员覆盖。


## 通用组织工作区资料（PR-06，2026-10-22）

培训机构和教练工作室进入组织工作区后，组织信息读取对应的扩展资料，不依赖 School 表。培训机构使用 OrganizationInstitutionProfile 的地区、方向和联系人；教练工作室使用 OrganizationCoachStudioProfile 的方向和联系人。通用组织可编辑名称、简称、简介、地区和联系人，学校类型、办学性质、学制与学校公告仅对学校开放。三类组织仍共用成员、邀请、审批、团队、训练、比赛和权限边界。
