---
status: reference
audience: development
last_verified: 2026-10-27
source_of_truth: packages/contracts/src/activity-materials.ts, apps/server/src/modules/contest/contest.material.routes.ts, apps/server/src/modules/training-engine/training-material.routes.ts, apps/server/src/modules/assignment/assignment.routes.ts
---

# 比赛与训练资料接口

所有接口认证后按当前活动及组织上下文校验。领域规则分别见[比赛](../../architecture/modules/CONTESTS.md#比赛资料与题目配套文件)与[训练](../../architecture/modules/TRAININGS.md#训练资料与题目配套文件)。题目配套文件不进入整场资料列表。

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/contests/:id/materials` | 整场比赛资料列表；开始前非管理者仅返回 unavailable 与空集合 |
| `POST` | `/api/contests/:id/materials` | 管理者上传私有文件 |
| `PATCH` | `/api/contests/:id/materials/:materialId` | 管理者修改说明 |
| `DELETE` | `/api/contests/:id/materials/:materialId` | 管理者撤下资料，保留文件与审计 |
| `GET` | `/api/contests/:id/materials/:materialId/download` | 按比赛资格与开放时机下载 |
| `GET` | `/api/training-sessions/:id/materials` | 整场训练资料；不受当前所选阶段或分组影响 |
| `POST` | `/api/training-sessions/:id/materials` | 训练管理者上传私有文件 |
| `PATCH` | `/api/training-sessions/:id/materials/:materialId` | 训练管理者修改说明 |
| `DELETE` | `/api/training-sessions/:id/materials/:materialId` | 训练管理者撤下资料 |
| `GET` | `/api/training-sessions/:id/materials/:materialId/download` | 有效参与者已参加已开始阶段或具有历史授权后下载 |
| `GET` | `/api/assignments/:id/materials` | 作业资料列表；按作业可见性与当前组织权限返回 |
| `POST` | `/api/assignments/:id/materials` | 作业管理者上传私有文件 |
| `PATCH` | `/api/assignments/:id/materials/:materialId` | 作业管理者修改资料说明 |
| `DELETE` | `/api/assignments/:id/materials/:materialId` | 作业管理者撤下资料，保留文件与审计 |
| `GET` | `/api/assignments/:id/materials/:materialId/download` | 按作业收件人或管理权限下载 |

POST 为 multipart：file、可选 description（最多 1000 字）及 requestKey（UUID）；拒绝客户端指定文件 ID、上传人、活动归属。PATCH 为严格对象 `{description: string|null}`。列表数据为 `{items,canManage,available}`；资料只包含数字 id、fileName、真实 fileSize、mimeType、description、uploadedAt 和 downloadUrl，不返回磁盘路径或上传者隐私。DELETE 返回 `{id}`。同一上传请求键重试不重复建记录，跨活动或操作者复用请求键返回冲突。

文件大小上限 50 MB，沿用现有格式与真实内容校验。未登录返回 401，无管理权限返回 403，无权活动或不可用文件返回 404；错误请求按现有 Contract 返回 422。资料下载响应使用 attachment、private/no-store 和 nosniff；不提供匿名下载。
