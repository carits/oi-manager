---
status: current
audience: development, testing
last_verified: 2026-10-25
source_of_truth: apps/server/src/modules/problem-list, apps/server/src/modules/problem-selection, packages/contracts/src/problem-list.ts, packages/contracts/src/problem-selection.ts
---

# 题单模块

## 题单与作业边界

题单用于整理题目，作业用于教学发布、评测和进度管理。个人题单可以保存尚未就绪的题目，但必须显示“待准备”或“暂不可用”及可执行原因；组织教学题单和从题单创建作业必须通过正式 Stable 数据就绪检查。

## 题目就绪状态

题单详情使用 `ready`（可用于教学）、`pending`（测试数据正在更新）和 `not_ready`（尚未满足发布条件）三种公开状态。状态来自轻量或完整检查，界面不得显示路径、哈希、节点编号或内部异常。

## 接口

- `POST /api/problem-selection/readiness`：批量检查最多 100 道题，结果按输入顺序返回。
- `POST /api/problem-lists/:id/assignment-preflight`：创建作业前只读预检，阻断项逐题返回。

题单添加、复制和转作业不自动创建测试数据，也不静默丢弃失败项。
