---
status: current
audience: development, testing, operations
last_verified: 2026-10-06
source_of_truth: apps/server/src/modules/contest, apps/web/src/features/contest, packages/contracts/src/contest.ts, apps/server/prisma/schema.prisma
---

# 比赛领域

## 边界

比赛由 Contest 聚合及其题目、参与关系、提交和排名事实独立承载，不复用 TrainingSession。
创建、题目管理、可见性、比赛内容、提交读取、排名与赛后处理进入 Contest 模块；Rating 是比赛结果之上的独立领域，规则见 [比赛 Rating](../RATING_DOMAIN.md)。

## 身份与访问

- 个人比赛使用账号上下文；校园比赛必须携带 URL 中的组织 ID，并重新校验有效成员关系。
- 私有比赛使用明确参与关系或活动邀请，当前团队或校园成员身份不能自动开放既有比赛。
- 管理权限、参赛权限、题目内容权限、提交可见性与排名可见性分别判断，不通过前端隐藏代替后端授权。
- 普通参赛者永远不能读取管理字段、其他组织资料或仅管理者可见的远程提交标识。

## 题目与来源

- 比赛题目引用稳定的本地 Problem 身份，比赛内序号按题目顺序生成，与外部平台题号分离。
- 来源由平台与原题号组成；配置为赛后显示时，赛中响应必须裁剪来源、外链及会间接泄露来源的字段。
- 题目列表、题面、题解、附件和评测记录必须使用同一比赛题目身份规则。
- 比赛运行使用 Stable 测试数据槽；比赛开始后的测试数据隔离规则见 [评测机与提交](../JUDGE_AND_SUBMISSIONS.md)。

## 统一内容区

比赛详情使用 `apps/web/src/features/activity-content` 提供的固定五个 Tab：`题目 / 提交记录 / 题解 / 附件 / 排名`。比赛模块保留 Contest 权限、来源隐藏、OI 赛中脱敏、Rating 与业务筛选适配，共享层负责三栏题面、提交表、资源列表和排名矩阵的实际呈现。比赛题目查看直接使用与训练相同的 `ActivityProblemReader`，题面与题解的 Markdown/PDF 统一交给 `ActivityDocument`；来源可见性、题面选择偏好与管理编辑命令仍由比赛领域适配。

共享化不得削弱既有行为：参赛者资料链接、语言与评测 ID 打开详情、OI/IOI/ICPC 成绩色彩、ICPC 首 A、当前用户、前三名以及最终 Rating 变化均继续展示；没有提交的单元格不得伪装为可查看提交。

## 赛制与排名

OI、IOI 与 ICPC 共享比赛、题目和参与关系骨架，差异只存在于结果可见性和排名聚合：

- OI：按比赛规则控制赛中结果与排名可见性，最终榜按有效得分聚合。
- IOI：按每题历史最高有效分聚合，后续低分不降低已获得成绩。
- ICPC：按通过数和罚时排序；题目通过后，后续失败提交不改变已解状态。
- 首次通过、封榜、赛后公开和 Rating 只能由服务端权威事实计算，前端不得从展示状态反推。

## 写入与历史

比赛配置与题目变更必须经过 Contest application service 和事务边界。提交、JudgeRun 和最终榜单保留历史事实；已结束比赛不得通过普通编辑接口改写结果。需要修复投影时使用受控任务并输出审计，不直接写数据库。
