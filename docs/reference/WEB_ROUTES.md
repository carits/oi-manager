---
status: reference
audience: development, testing
last_verified: 2026-09-27
source_of_truth: apps/web/src/app and e2e/fixtures/routes.ts
---

# 页面路由

本清单由实际页面生成并与 E2E 路由清单同步。组织页面统一使用组织路径，个人页面使用个人路径，平台页面使用平台路径。旧教师端和学生端页面已删除，不属于可访问路由。

认证应用路由共享根级 `Providers -> RoleShell -> AppShell`，页面 layout 不得重复创建外壳。组织授权边界
固定在 `/org/[organizationId]/layout.tsx`；其下 module 与 segments 只替换内容区域。URL 中的
organizationId 表示工作区意图，SSR 和浏览器 `/api/auth/me` 都必须用同一 ID 建立权威组织上下文。

日常个人↔组织和组织↔组织导航使用软路由与目标身份预检；`/identity` 仅用于首次选择或身份失效恢复。
导航到新 URL 后，在 Auth 上下文对齐前不得渲染旧工作区内容。页面存在未保存内容时统一经过
`UnsavedChangesProvider`，不得由各路由实现自己的硬跳转绕过保护。

| 路径 | 访问范围 | 用途 |
|---|---|---|
| `/` | 见页面权限布局 | 当前页面 |
| `/account/platform-bindings` | 见页面权限布局 | 当前页面 |
| `/account/notifications` | 已登录账号 | 完整消息中心 |
| `/account/messages` | 已登录账号 | 联系人、联系申请、黑名单和一对一私信；支持历史分页、归档与单方清空 |
| `/account/profile` | 见页面权限布局 | 当前页面 |
| `/account/security` | 见页面权限布局 | 当前页面 |
| `/account/wallet` | 见页面权限布局 | 当前页面 |
| `/admin` | 见页面权限布局 | 当前页面 |
| `/admin/blog-moderation` | 超级管理员 | 博客举报、内容处置与社区精选治理 |
| `/admin/knowledge` | 超级管理员 | 保留平台管理外壳的知识广场 |
| `/admin/knowledge/[id]` | 超级管理员 | 保留平台管理外壳的知识文章阅读页 |
| `/admin/chat-reports` | 超级管理员 | 私信举报审核 |
| `/admin/contests` | 超级管理员 | 平台比赛列表 |
| `/admin/contests/[id]` | 超级管理员 | 平台比赛详情 |
| `/admin/contests/[id]/statements` | 超级管理员 | 平台比赛题面管理 |
| `/admin/contributions` | 超级管理员 | 贡献审批、奖励冲正与经济账本审计 |
| `/admin/ops-reporting` | 超级管理员 | 按环境与节点配置运维 Agent 上报地址、Token 和应用状态 |
| `/platform-admin/chat-reports` | 平台管理员 | 私信举报审核 |
| `/admin/platform-bindings` | 见页面权限布局 | 当前页面 |
| `/admin/problems/[id]/manage` | 超级管理员，题目权限再次校验 | 五分区题目管理 |
| `/admin/profile` | 见页面权限布局 | 当前页面 |
| `/admin/schools` | 见页面权限布局 | 当前页面 |
| `/admin/schools/[id]` | 见页面权限布局 | 当前页面 |
| `/admin/schools/[id]/edit` | 见页面权限布局 | 当前页面 |
| `/admin/schools/new` | 见页面权限布局 | 当前页面 |
| `/admin/security` | 见页面权限布局 | 当前页面 |
| `/admin/submissions` | 见页面权限布局 | 当前页面 |
| `/admin/judges` | 平台管理角色 | 评测机、执行追踪与任务队列 |
| `/admin/submissions/[id]` | 见页面权限布局 | 当前页面 |
| `/admin/users` | 见页面权限布局 | 当前页面 |
| `/admin/users/[id]` | 见页面权限布局 | 当前页面 |
| `/admin/users/new-platform-admin` | 见页面权限布局 | 当前页面 |
| `/blog` | 公开；登录后增加 PLATFORM 内容 | 知识文章发现与搜索 |
| `/blog/[id]` | 按 PUBLIC/PLATFORM 可见范围 | 公开知识文章阅读页 |
| `/identity` | 见页面权限布局 | 当前页面 |
| `/login` | 见页面权限布局 | 当前页面 |
| `/[slug]` | 公开；进入校园需有效成员关系 | 学校名称与横向 LOGO 专属登录入口 |
| `/[slug]/register` | 公开；加入由组织策略或邀请码决定 | 组织品牌注册及待审或正式加入 |
| `/register` | 公开 | 个人账号注册与恢复码一次展示 |
| `/recover` | 公开 | 恢复码与验证码重设账号密码 |
| `/org/[organizationId]/[module]` | 见页面权限布局 | 当前页面 |
| `/org/[organizationId]/[module]/[...segments]` | 见页面权限布局 | 当前页面 |
| `/personal` | 见页面权限布局 | 当前页面 |
| `/personal/blogs` | 已登录账号 | 本人知识文章、草稿与发布版本 |
| `/personal/blogs/[id]` | 按文章或版本可见范围 | 博客阅读、草稿编辑、版本历史和固定引用 |
| `/personal/blogs/new` | 已登录账号 | 新建知识文章草稿 |
| `/personal/blogs/series` | 已登录账号 | 系列创建、可见范围与文章顺序管理 |
| `/personal/knowledge` | 已登录普通账号 | 保留个人工作区外壳的知识广场 |
| `/personal/knowledge/[id]` | 已登录普通账号 | 保留个人工作区外壳的知识文章阅读页 |
| `/personal/organizations` | 普通账号个人空间 | 我的组织、申请和邀请 |
| `/personal/campus` | 见页面权限布局 | 当前页面 |
| `/personal/carits` | 见页面权限布局 | 当前页面 |
| `/personal/contests` | 见页面权限布局 | 当前页面 |
| `/personal/contests/[id]` | 见页面权限布局 | 当前页面 |
| `/personal/contests/[id]/statements` | 活动管理员 | 活动多题面矩阵管理 |
| `/personal/contributions` | 见页面权限布局 | 当前页面 |
| `/personal/guardian` | 已登录账号（已确认监护关系或可管理关系） | 家长/监护关系与受限孩子概览 |
| `/personal/data-market` | 已登录账号 | 数据商品、质量证书、许可证购买与本人可管理授权 |
| `/personal/problem-lists` | 见页面权限布局 | 当前页面 |
| `/personal/problem-lists/[id]` | 见页面权限布局 | 当前页面 |
| `/personal/problem-lists/[id]/edit` | 见页面权限布局 | 当前页面 |
| `/personal/problem-lists/new` | 见页面权限布局 | 当前页面 |
| `/personal/problems/new` | 本人拥有个人题库创建权限 | 新建私有题目 |
| `/personal/problems` | 见页面权限布局 | 当前页面 |
| `/personal/problems/[id]` | 见页面权限布局 | 当前页面 |
| `/personal/problems/[id]/manage` | 已登录账号，服务端题目管理权限 | 同一题目管理工作区 |
| `/personal/problems/[id]/note` | 已登录个人账号 | 个人题目笔记 |
| `/personal/rankings` | 见页面权限布局 | 当前页面 |
| `/personal/submissions` | 见页面权限布局 | 当前页面 |
| `/personal/submissions/[id]` | 见页面权限布局 | 当前页面 |
| `/personal/teams` | 见页面权限布局 | 当前页面 |
| `/personal/teams/[id]` | 见页面权限布局 | 当前页面 |
| `/personal/teams/[id]/contests/[cid]` | 见页面权限布局 | 当前页面 |
| `/personal/teams/[id]/contests/[cid]/statements` | 活动管理员 | 团队比赛题面矩阵管理 |
| `/personal/teams/[id]/contests/[cid]` | 见页面权限布局 | 当前页面 |
| `/personal/teams/[id]/contests/[cid]/statements` | 活动管理员 | 团队训练题面矩阵管理 |
| `/personal/training-sessions` | 已登录账号 | 独立教练训练列表 |
| `/personal/training-sessions/[id]` | 教练或训练学员 | 当前轮题目、代码、提交、分组、聚焦、下一轮和动态排名工作台 |
| `/platform-admin` | 见页面权限布局 | 当前页面 |
| `/platform-admin/blog-moderation` | 平台管理员 | 博客举报、内容处置与社区精选治理 |
| `/platform-admin/knowledge` | 平台管理员 | 保留平台管理外壳的知识广场 |
| `/platform-admin/knowledge/[id]` | 平台管理员 | 保留平台管理外壳的知识文章阅读页 |
| `/platform-admin/contests` | 平台管理员 | 平台比赛列表 |
| `/platform-admin/contests/[id]` | 平台管理员 | 平台比赛详情 |
| `/platform-admin/contests/[id]/statements` | 平台管理员 | 平台比赛题面管理 |
| `/platform-admin/ai` | 平台管理员 | DeepSeek Token 总池、审计流水和人工调整 |
| `/platform-admin/carits` | 见页面权限布局 | 当前页面 |
| `/platform-admin/contributions` | 见页面权限布局 | 当前页面 |
| `/platform-admin/data-market` | 平台管理员 | 数据商品发布、质量事故与授权工作台 |
| `/platform-admin/oj-accounts` | 见页面权限布局 | 当前页面 |
| `/platform-admin/platform-bindings` | 见页面权限布局 | 当前页面 |
| `/platform-admin/problems` | 见页面权限布局 | 当前页面 |
| `/platform-admin/platform-admissions` | 仅平台管理员 | 校内题平台收录申请 |
| `/platform-admin/problem-tags` | 平台管理员 | 标签字典、审核队列和变更历史 |
| `/admin/problem-tags` | 超级管理员 | 标签字典、审核队列和变更历史 |
| `/platform-admin/problems/[id]` | 见页面权限布局 | 当前页面 |
| `/platform-admin/problems/[id]/edit` | 见页面权限布局 | 当前页面 |
| `/platform-admin/problems/[id]/manage` | 平台管理员，题库归属再次校验 | 五分区题目管理 |
| `/platform-admin/problems/[id]/note` | 见页面权限布局 | 当前页面 |
| `/platform-admin/problems/new` | 见页面权限布局 | 当前页面 |
| `/platform-admin/submissions` | 见页面权限布局 | 当前页面 |
| `/platform-admin/judges` | 平台管理角色 | 评测机、执行追踪与任务队列 |
| `/platform-admin/submissions/[id]` | 见页面权限布局 | 当前页面 |
| `/platform-admin/users` | 见页面权限布局 | 当前页面 |
| `/profile/student/[id]` | 见页面权限布局 | 当前页面 |
| `/profile/teacher/[id]` | 见页面权限布局 | 当前页面 |
| `/profile/user/[id]` | 见页面权限布局 | 当前页面 |
| `/super_admin` | 见页面权限布局 | 当前页面 |

## 训练容器与阶段路由职责

`/org/:organizationId/training-sessions` 与 `/personal/training-sessions` 提供训练列表和单页创建入口；`/training-sessions/:id` 同时承担待开始、运行、暂停和结束后的课堂工作区。系统没有训练设计器子路由。教师在同一工作区完成题目调整、聚焦题目、调整分组和准备/切换下一轮，普通学员只能看到当前有效轮次和所属分组题目。\n\n## 组织资料页面

组织资料首页和编辑入口按组织类型显示“学校信息”“机构信息”或“工作室信息”，共享路径和权限不变。工作区导航中的学习者、教学人员、负责人及管理入口从组织文案词典生成。\n
