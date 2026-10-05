---
status: current
audience: development
last_verified: 2026-10-06
source_of_truth: docs tree, docs/documentation-ownership.json, scripts/docs-check.mjs
---

# 文档治理规范

## 目标

仓库中的活动文档只描述当前事实、当前操作方法和稳定参考。实施计划、交接记录、专项审计、故障报告和发布证据必须进入 `docs/archive/`，不能与当前架构并列。每个领域只指定一个主要文档，其他文档只能补充不重复的参考内容。

## 文档状态

| 状态 | 用途 | 是否可作为当前事实 |
|---|---|---|
| `current` | 当前架构、指南、开发和运维规则 | 是 |
| `reference` | 仍有效的专项参考或自动生成清单 | 是，但服从主要文档 |
| `archived` | 历史计划、交接、审计、事故和发布证据 | 否 |

活动文档必须位于 `docs/archive/` 之外，并带 `status: current` 或 `status: reference`。历史文档必须位于 `docs/archive/` 并带 `status: archived`。冲突时按源码与 Schema、生成配置、领域主要文档、专项参考、历史材料的顺序判断。

## 事实归属

- 领域唯一主要文档由 `docs/documentation-ownership.json` 指定。
- `STATUS.md` 只记录当前运行状态、当前架构摘要和最近五次发布。
- `CHANGELOG.md` 只记录近期“何时改变了什么”，较早流水按时间归档。
- 根 `README.md` 只负责项目介绍、快速开始和文档入口，不复制线上端口、蓝绿槽位或领域细节。
- `reference/` 保存由代码、Schema 或清单核对得到的接口与字段参考；可以生成的内容优先由脚本生成。

## 中文表达

面向开发者阅读的标题、段落、表头、告警说明和操作说明使用中文。代码标识、命令、文件路径、协议字段、第三方产品名和必须保持原值的枚举可以保留英文。自动生成文档的中文标题必须在生成脚本中维护，禁止只修改生成产物。

## 本轮分类结果

| 类别 | 保留位置 | 处理 |
|---|---|---|
| 当前架构、领域规则 | `architecture/` | 保留并按源码校准 |
| 开发与测试规则 | `development/` | 保留；实施审计和 rollout 归档 |
| 当前运维方法 | `operations/` | 保留；带日期的演练、事故和收口报告归档 |
| 接口、Schema、路由和变量 | `reference/` | 保留并由当前代码核对 |
| 训练第三版目标与交接 | `archive/history/training/` | 归档，当前事实只读 `TRAININGS.md` |
| 题目、UI、可用性专项审计 | `archive/history/development/` | 归档 |
| 故障、压力、TLS 和架构收口报告 | `archive/history/operations/` | 归档 |
| 组织历史迁移说明 | `archive/history/migrations/` | 归档 |
| 旧变更流水 | `archive/releases/` | 按时间归档 |

## 维护流程

1. 开始任务时读取领域 `primaryDoc` 和当前代码。
2. 修改长期事实时同步主要文档；没有长期影响时记录明确原因。
3. 新建文档时先判断它是当前事实还是历史证据，不用 `FINAL`、`TARGET`、`HANDOFF` 等过程文件代替主要文档。
4. 运行 `pnpm docs:impact-check -- --base <基线> --head HEAD` 和 `pnpm docs:check`。
5. 文档与源码冲突时修正文档；不能确认时明确标记待核验，不能猜测。
