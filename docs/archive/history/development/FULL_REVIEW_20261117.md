---
status: archived
audience: development, operations
last_verified: 2026-11-17
source_of_truth: 本轮源码差异、隔离数据库回归、构建与实际发布回执
---

# 全面审查整改执行记录

基线：main 46a105a2a0，2026-11-17。按用户要求不等待 CI；本地及隔离 Linux 验证单独记录。

## 覆盖范围

九项确定缺陷均已修改：贡献等待事务、来源与价值证据、市场交付预检、组织归因与重复对象隔离、工作台可见范围、监护姓名、课堂请求竞态、持久删除任务、规范容量范围。学生任务统一投影，教练责任过滤，资源费用说明；课堂请求顺序抽为独立模型。其余大文件的整体重构属于后续架构工作，本次不以机械拆文件代替缺陷修复。

## 验证

隔离 PostgreSQL 使用官方 baseline 初始化，再应用后续迁移。贡献与市场集成不冒充物理 Judge 验收：贡献替代就绪检查，市场提供逐例 Judge 报告夹具，但实际数据库、对象字节、事务、权限、快照和门禁参与校验。首次运行暴露旧测试 inactive 状态不符合正式 disabled 约束，已修正夹具，不放宽数据库约束。

- Server 六组隔离 PostgreSQL 回归 53/53；新增收录故障恢复后该组 14/14，共覆盖 54 个不同用例。
- Web 课堂顺序、个人首页、组织学生首页 17/17；包括已结束作业订正保留和投影失败不回退旧接口。
- Contracts、Server 生产构建及 Web 生产构建通过；最终学生订正调整后再做类型检查，正式发布入口会构建最终源码。
- 官方 baseline 空库与正式备份恢复隔离升级均通过，174 个迁移、243 张表，完整结构签名一致：79fe32267a16f7dc0aff6cd7e49e2446d2e40cb093d0ecdac363bf03fb8208bf。
- 文档、API 鉴权和架构门禁通过；发布身份及资产对账结果在实际验收后补记。

## BOE 发布与资产核验

- 应用提交 `6d6fc7d7132e948f0519b034e46d543c4253b0d6` 已推送 main，并通过统一 `pnpm deploy:production` 于 2026-11-17 20:32:27（UTC+8）发布。未等待或复用 CI 结论，正式入口重新构建最终 Contracts、Server、Web。
- 发布目录 `/opt/oi-manager/releases/main-6d6fc7d7132e-20261117202616`；回执 `/var/lib/oi-manager-runtime/deployments/20261117202616.json`。发布前数据库备份 `oi_manager_20261117_202616.dump` 已校验，SHA-256 为 `ac4c596e2e20684c00776eceeb9bd15061328499777f108df051d576d91fb0b0`。迁移 `20261117170000_durable_file_deletion` 已应用。
- API 活动槽 3303；Router readiness 返回 ready、数据库 ready。Web `/ops-version` 与 API 返回同一应用提交，Worker、Executor 的运行目录均指向该发布；API、Router、Web、Worker、Executor、独立 Judge 均 active。组织工作台发布业务探针通过。
- 主机 GitHub SSH 凭据不可用，因此使用经 `git bundle verify` 核验的 Git bundle 传输已推送的完整提交历史，再 fast-forward；没有修改认证配置或把文件拷贝冒充合并。
- 附件对账读取实际服务的 `STORAGE_ROOT=/data/oi-manager-response-refactor/apps/server/uploads`。95 个有效本地附件中 83 个通过，12 个物理文件缺失，待处理删除任务 0。三个现存旧 uploads 目录均进行只读、摘要及大小匹配核验，可恢复数量均为 0；没有改写数据库记录或编造恢复内容。早期未带实际存储根目录、以及迁移前缺表的两次工具失败不计入文件缺失结果。
- 发布既有测试数据核验另外报告 178 道题、2,214 条文件、2,070 个对象，其中 28 个 OBJECT_MISSING；测试点及库存不匹配、无效 home 均为 0，blockingIssues 为空。对象索引缺失与上述 12 个附件物理缺失是两种问题，不能相互替代，也不能将“发布成功”写成历史资产全部修复。
- 本机当前仅安装运维同步及运行快照两个 OI Manager timer；未发现资源快照目录或 OI Manager 资源备份 timer。已有数据库备份不等于存在附件备份。本文不声称持续资源备份和真实灾难恢复已经验收。

## 未完成的外部验收

目前只确认一个可用物理宿主，不能宣称完成双物理机故障矩阵。缺失附件只有匹配既有摘要的真实备份才能恢复；代码对账入口不等于历史字节已恢复。收录复制已验证损坏字节中断、解除租约、原目标继续和重复重试不重复登记；此隔离文件测试不等于断电或双物理机故障演练。
