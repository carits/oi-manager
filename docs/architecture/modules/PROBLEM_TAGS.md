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

- `K`：知识，解题所需的算法、数据结构与数学知识。
- `S`：问题结构，题目研究的对象和关系，不是实现技能。
- `T`：解题技术，具体解法采用的可复用技术，不是题目结构。
- `P`：思维模式，必须记录触发条件、核心操作、适用边界、题解证据和迁移示例。
- `Q`：任务类型，例如计数、最优化、构造和判定，不是题目质量评级。
- `L`：学习用途，只能绑定题单条目或训练阶段，不能成为题目永久属性。

标签通过 Taxonomy 版本、唯一 code、父子关系和合并/废弃状态管理。被引用的标签不能物理删除。

## 审核记录

人工或外部提交的标签候选先写入 `PROPOSED` 关联；平台管理者使用自动生成时，服务端按已发布平台题原文直接生成 `APPROVED` 正式标签，不进入人工审核队列。两条路径都追加不可修改的 `ProblemTagEvaluationRecord`。自动记录明确标记 `evaluatorRole=automatic`，保存真实规则、版本、输入摘要、题面摘录和前后快照，不伪造人工检查或人工审核人，也不生成学生能力分数。

审核规则：

- K/S/T/Q 必须有题面或已审核题解证据。
- P 的五项证据必须完整。
- REQUIRED 必须绑定代表性题解版本。
- L 必须有具体训练目标和题单/训练上下文。
- AI 或普通贡献者提交仍为 `AI_SUGGESTED / PROPOSED`；自动生效只通过服务端受保护的生成动作，不能由客户端指定标签、状态或操作者。

## 权限

贡献者只能提交自己可见题目的候选和证据；题目维护者审核自己有权管理的题目；平台管理员维护字典和体系。普通用户只读取当前上下文可见的已批准题目级标签。未发布题目和隐藏算法模式不通过标签接口泄露题名、内部 ID、题解或来源。

## 历史字段

`ProblemSolutionVersion.algorithmTags` 和 `approachKey` 保留。历史标签只做只读审计和后续映射输入，不自动变成正式标签，不自动成为 REQUIRED，也不触发重评测、排名重算或训练成绩变化。脚本 `apps/server/scripts/audit-problem-tags.ts` 默认只读并输出去重统计。

## API

- `GET /api/problem-tags/taxonomies`
- `GET /api/problem-tags`
- `GET /api/problem-tags/review-queue`：只含题目级待审核候选；上下文候选在对应内容内审核。
- `GET /api/problems/:problemId/tags`
- `POST /api/problems/:problemId/tags/auto-generate`：平台管理员/超管，空请求体；已发布平台题的题面规则自动生成并直接生效。
- `POST /api/problems/:problemId/tags/proposals`
- `PATCH /api/problems/:problemId/tags/:assignmentId`
- `POST /api/problems/:problemId/tags/:assignmentId/evaluate`
- `GET /api/problems/:problemId/tags/evaluations`

题目管理的“标签与评价”分区已接入候选证据、审核操作及不可变历史展示，详情“管理题目”菜单提供直达入口。普通读者通过“更多 → 题目标签”只读已通过标签，不读取审核历史。字典为空时不能提交候选；记录读取失败不能显示为“暂无评价记录”。

## 字典、审核与历史入口

平台管理员从侧栏“标签与评价”进入 `/platform-admin/problem-tags`；超级管理员使用 `/admin/problem-tags`。页面分为标签字典、审核队列和变更历史，支持体系创建/编辑/发布/归档，标签创建/编辑/启用/废弃/合并及 K 知识前置依赖。依赖不能成环，目录父子关系与知识依赖分别保存。字典管理统一走 `/api/problem-tags-admin`，不再暴露绕过审计的旧字典写路由。

字典动作必须提供原因、幂等键和编辑基准时间；历史记录包含对象类型，字典启用绝不等于题目关联审核通过。题目候选建立、修订、退回、拒绝和批准都追加评价记录。自审禁止，批准时六项基础检查全部通过，P/L 另需模式完整/训练目标检查；旧页面不能批准已经修订的候选。

## 上下文与筛选

题解版本中的 K/T/P 与题目主标签分离。题单条目、训练阶段只承载 L；各处提供候选、证据、审核与历史入口，管理权限来自实际题单/训练/题解权限，不由“题目存在”或客户端角色授权。普通用户仅看已通过且当前内容可读的标签；学习用途不会污染题目全局属性。题解 REQUIRED 仅能依据当前发布的主解或推荐题解。

`POST /api/contextual-learning-tags/read|proposals|reviews|history` 使用唯一上下文；全局题目写接口明确拒绝上下文引用，全局历史不返回私有题单或训练记录。隐藏算法的比赛/训练不接入全局标签接口；训练是否展示 L 仍先执行实际分组和历史访问授权。

题库筛选同维度 OR、跨维度 AND，默认包含子标签；筛选条件在总数统计和分页前应用。未启用/废弃标签不在新增筛选中出现。L 必须从可访问的题单或训练阶段指定范围，不能枚举其他人的教学用途；没有上下文不能静默查询全站 L。

## API 初始化与自动生成

`node apps/server/scripts/seed-problem-tags-v1.mjs` 默认只读预览；`--apply` 才写入。凭据只读取 `OI_ORIGIN / OI_USERNAME / OI_PASSWORD` 环境变量，脚本不连接数据库、不保存密码。基础字典按 code 幂等创建；遇到不同定义或已归档体系停止，不覆盖人工维护内容。

脚本按来源、难度和评测模式稳定选取约 50 道已发布平台题，逐题调用自动生成 API。当前规则版本 `statement-v2` 依据原文生成最多两个 Q/S 正式标签；没有匹配依据就不生成，不猜 K/T/P、REQUIRED 或教学用途 L。自动生成结果正常进入标签读取和筛选，不要求人工点通过；管理页提供“自动生成标签”。这是一套明确的文字规则，不宣称是完整语义理解或全六维 AI 标注。

旧试点中未修改、未审核的 `pilot-text-v1` IMPORTED/SECONDARY 候选可按当前服务端规则转为正式标签，原始候选记录保留；人工候选、修订、退回、拒绝和已生效标签均不被覆盖。按题目加锁及唯一关联、评价幂等键保证重跑不重复写入。旧 algorithmTags 的导入仍保留原值与题解上下文，不借自动生成将旧算法标签批量提升为正式必需知识。
