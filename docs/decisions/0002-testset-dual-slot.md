---
status: reference
audience: development
last_verified: 2026-10-06
source_of_truth: docs/architecture/JUDGE_AND_SUBMISSIONS.md
---

# ADR 0002：测试数据采用 Stable / Evolving 双槽

## 背景

旧 TestSet Revision 同时承担当前可写数据、活动隔离和永久历史版本，增加了锁、引用和兼容复杂度，
而产品真正需要的是稳定比赛数据与持续演进训练数据之间的明确边界。

## 决定

每题只保留 Stable 与可选 Evolving 两个当前槽。Contest 持有 Stable 读取，Training 每次提交读取
Evolving（缺失时回退 Stable），Assignment 每次提交读取 Stable。槽替换通过读写屏障和 fencing
token 保证并发一致性。

## 原因

双槽直接表达业务用途，避免把临时演进过程提升为永久版本模型，同时保留活动运行所需的一致性。

## 影响

不存在 TestSet Revision、latest 指针或 revisionId。历史报告中出现这些术语只描述当时实现，
当前规则见 [评测机与提交](../architecture/JUDGE_AND_SUBMISSIONS.md)。
