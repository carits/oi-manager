---
status: archived
audience: development, testing
last_verified: 2026-10-26
source_of_truth: main c83e16ca, teaching correctness branch and affected test logs
---

# 教学正确性修复执行记录

## 固定范围

基于最新主线c83e16ca核查用户提供的全局审查。BOE1负责下表，BOE2独立处理F01-F05/T01数据市场及资产权限；不修改对方工作树，不重写历史数据。用户本会话后续明确要求合并部署；只发布当前已经验证的独立批次，不把另一树未验证的迁移混入发布。

| 编号 | 当前核查 | 影响路径及最小修复 | 对应验证 |
| --- | --- | --- | --- |
| F06 | 第一批已修 | 作业创建/编辑传输明确时区，服务端拒绝无时区输入；不平移历史时间 | 上海/UTC表单往返、请求契约、服务端边界通过 |
| F07 | 待核查完整链路 | 作业提交队列到终态，仅跟踪当前授权范围并保护输入 | 延迟结果、离开和失败恢复 |
| F08 | 第一批已修 | 共用完成判定，免做不推荐继续且独立计数 | 完成/免做/未开始组合通过 |
| F09 | 第一批已修 | 计时器覆盖正文读取，finally清理，取消与超时分开 | 慢正文/主动取消/写入不重试通过 |
| F10 | 第一批已修 | 局部字段与保存错误、输入保护、保存后读取失败恢复 | 字段校验及桌面/窄屏真实组件浏览器流程通过 |
| P01 | 已确认限制，待确认服务端边界 | 训练草稿与开课校验分离，先核对模型是否支持不完整安排 | 不完整草稿保存与开始拒绝 |
| P02 | 已确认待修 | 作业语言取题目允许与现有评测能力交集 | 合法默认值、无可用语言 |
| P03 | 第一批已修 | 个人入口使用我的组织，不改具体组织称谓 | 类型检查及差异核对 |
| P06 | 待核查完整链路 | 教学授权内组织姓名优先，账号名辅助 | 跨组织姓名隔离、缺档案回退 |

P04/P05/T02/T03仅评估风险，不加入大规模页面或查询重构；T04通过本批实际行为用例改善，不删既有静态守卫。

## 验证状态

第一批受影响验证：Server时间与原评分两文件7项通过；Web API、时间、学员输入、原作业产品契约四文件34项通过；学员实际组件浏览器桌面与390px两项通过。测试未接入正式库，浏览器所有API由显式拦截提供，503和保存后读取失败不会丢失输入，重读不增加PUT次数。

Server构建及Web类型检查在第一批源码上通过；后续微小修复后重跑最终类型检查并由自动发布重新构建，不用旧产物证明新源码。浏览器首次失败暴露字段错误文本混入可访问名称，已固定姓名/年份的可访问名称后原流程通过。

本记录初始提交时没有正式数据写入、合并或部署；发布完成后另补准确提交、回执和运行身份。F07/P01/P02/P06仍未关闭，BOE2第二批仍独立开发，不声称完整审查闭环。

复现日志在服务器 `/tmp/teaching-{server-tests,web-tests,browser}.log`；截图位于当前工作树 `test-results/teaching-correctness/browser`，不提交测试产物或认证信息。

## 第一批合并与自动部署

BOE1 `114d8408` 与BOE2第一批 `5db22395` 已合入并推送main；应用提交 `0851803ba6ffce87c3bbf3ddbf3152f6c246c8bf`。合并候选Web34项、Server25项、文档影响及完整文档门禁通过。自动部署重新执行Server/Web生产构建，135个迁移目录无待执行项；未混入BOE2第二批未验证的Schema变化。

自动发布于2026-10-26 10:31:45完成，回执 `/var/lib/oi-manager-runtime/deployments/20261026102611.json` 为succeeded，目录 `/opt/oi-manager/releases/main-0851803ba6ff-20261026102611`，API槽3303，Web BUILD_ID `Sg2mwi3tN0uz1-U6smcYV`。备份为 `/data/backups/oi-manager/automatic/oi_manager_20261026_102612.dump`，已验证并保留；日志 `/tmp/teaching-production-deploy-20261026.log`。

部署后API及Web代理readiness均为ready/loaded且运行提交正确；API/Web/Worker/Executor身份PID与systemd一致，Router为active。公网登录页、health、readiness、真实账号登录、auth/me、workspaces、data-products、data-purchases、data-entitlements均为200。只读探针未创建商品、购买或修改学员；没有可用于组织写入实测的账号成员关系，不声称完成真实组织写入E2E。F07/P01/P02/P06与BOE2后续批次仍待完成，不能把本次上线等同于完整审查关闭。
