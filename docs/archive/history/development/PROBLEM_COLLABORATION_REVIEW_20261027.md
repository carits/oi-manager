---
status: archived
audience: development, operations
last_verified: 2026-10-27
source_of_truth: git history, quality database audit, Judge admission audit
---

# 2026-10-27 题库协作与 Judge 准入复核

## 结论

本次源码复核以 BOE 运行提交 `6304ebff` 为基线。草稿定向协作、保守自动标签、程序审核条件更新、程序贡献任务以及三类组织归因均已有实现；本次没有重复建立第二套业务流程。

## 验证证据

- 独立质量库相关测试 63/63 通过：保守标签 14、自动标签 9、协作权限与审核条件 10、贡献任务 21、三类组织归因 9。
- 固定协作 PostgreSQL 专项 7/7 通过；2 个需要真实 Judge runner 的编译/奖励用例因未提供独立 runner 按设计跳过。
- 协作专项测试修复了两个隔离问题：固定库目标被通用测试守卫拒绝，以及全局 `afterEach` 清库破坏有序夹具。只有显式设置 `COLLABORATION_TEST_PRESERVE_FIXTURE=1` 才保留专项夹具，其他测试仍逐项清理。
- UI 契约检查为 0，Server 类型检查、文档检查和生产构建通过；全站布局审计仍有 182 项静态存量发现。

## 未完成门槛

Judge 生产仍为 `JUDGE_DATA_MODE=legacy_local`、`JUDGE_HOME_MODE=observe`，数据副本未启用。严格准入审计因此保持 blocked；不得将应用发布、Judge active 或隔离夹具通过表述为 strict 已完成。

下一步顺序：配置复制数据卷、同步/哈希校验、Home strict 和独立节点容量证据；再执行真实 Judge runner 的草稿程序与奖励闭环；最后按 182 项布局基线逐批收口。难度标准及人工校准继续保持草案。
