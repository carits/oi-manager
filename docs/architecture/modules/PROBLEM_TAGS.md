---
status: current
audience: development
last_verified: 2026-10-25
source_of_truth: apps/server/src/modules/problem/problem-tags.service.ts, apps/web/src/features/problem/ui/ProblemTagPanel.tsx
---

# 题目标签与评价记录

## 范围

标签用于描述题目、题解版本、题单条目和训练阶段的语义信息，不参与难度、Rating、排名、评测或训练成绩计算。现有 `Problem.difficulty`、题解历史 `algorithmTags` 与题目质量评估继续保留，各自承担原有职责。

## 六个维度

- `K`：知识点。
- `S`：技能或实现能力。
- `T`：题型与结构。
- `P`：解题模式，必须记录触发条件、核心操作、适用边界、题解证据和迁移示例。
- `Q`：题目质量或语义属性，不替代评测数据质量。
- `L`：学习用途，只能绑定题单条目或训练阶段，不能成为题目永久属性。

标签通过 Taxonomy 版本、唯一 code、父子关系和合并/废弃状态管理。被引用的标签不能物理删除。

## 审核记录

标签候选先写入 `PROPOSED` 关联。审核通过、退回、拒绝和合并都追加不可修改的 `ProblemTagEvaluationRecord`，保存评价人、角色、体系版本、固定检查项、证据快照、前后快照、意见、原因和幂等键。评价记录不覆盖历史记录，也不生成学生能力分数。

审核规则：

- K/S/T/Q 必须有题面或已审核题解证据。
- P 的五项证据必须完整。
- REQUIRED 必须绑定代表性题解版本。
- L 必须有具体训练目标和题单/训练上下文。
- AI 只能产生 `AI_SUGGESTED / PROPOSED`，不能直接批准。

## 权限

贡献者只能提交自己可见题目的候选和证据；题目维护者审核自己有权管理的题目；平台管理员维护字典和体系。普通用户只读取当前上下文可见的已批准题目级标签。未发布题目和隐藏算法模式不通过标签接口泄露题名、内部 ID、题解或来源。

## 历史字段

`ProblemSolutionVersion.algorithmTags` 和 `approachKey` 保留。历史标签只做只读审计和后续映射输入，不自动变成正式标签，不自动成为 REQUIRED，也不触发重评测、排名重算或训练成绩变化。脚本 `apps/server/scripts/audit-problem-tags.ts` 默认只读并输出去重统计。

## API

- `GET /api/problem-tags/taxonomies`
- `GET /api/problem-tags`
- `POST /api/problem-tags`
- `PATCH /api/problem-tags/:id`
- `POST /api/problem-tags/:id/deprecate`
- `POST /api/problem-tags/:id/merge`
- `GET /api/problems/:problemId/tags`
- `POST /api/problems/:problemId/tags/proposals`
- `PATCH /api/problems/:problemId/tags/:assignmentId`
- `POST /api/problems/:problemId/tags/:assignmentId/evaluate`
- `GET /api/problems/:problemId/tags/evaluations`

题目管理的“标签与评价”分区已接入候选证据、审核操作及不可变历史展示，详情“管理题目”菜单提供直达入口。普通读者通过“更多 → 题目标签”只读已通过标签，不读取审核历史。字典为空时不能提交候选；记录读取失败不能显示为“暂无评价记录”。

体系和基础字典初始化、独立字典维护与审核队列页面、题目列表多维筛选、题单/训练 `L` 标签和 50 题人工试点仍未交付，应继续基于同一契约接入，不得把模型和接口存在当成整个方案已完成。
