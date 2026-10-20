---
status: current
audience: development
last_verified: 2026-10-20
source_of_truth: Vitest configs, apps/server/tests, package scripts
---

## 域名部署定向验证

`pnpm domain:test` 在独立临时目录中模拟 DNS、Certbot、systemd 和公网响应，不触碰系统配置或业务数据库。覆盖首次配置、幂等复用、错误运行目录、配置冲突、失效 DNS、续期/申请/探针失败及配置回退。`pnpm tls:verify` 生成隔离自签名证书，以真实 OpenSSL 和 Nginx 验证主机名、密钥、短期 HSTS 与配置语法，不监听公网端口，也不申请真实证书。

变更部署脚本后执行 `bash -n`；变更 Web 构建配置后串行运行候选生产构建。真实服务器验收另按[部署手册](../operations/DEPLOYMENT.md#每台服务器的域名自动配置)执行，不得用模拟成功代替真实证书机构续期演练或登录闭环。

## Server 数据库隔离

Server 测试使用 PostgreSQL 的 `test` schema，并保持串行执行。每个测试结束后，测试框架执行一次多表
`TRUNCATE ... RESTART IDENTITY CASCADE`，然后重新创建平台 fixture。不要恢复逐表清理的旧循环：它会沿外键图遍历 66 次，
每个测试额外增加约 4.5 秒，即使是纯单元测试也会受影响。`TEST_DATABASE_URL` 绝不能指向生产 `public` schema。

# 单元与集成测试

## 数据库隔离

Server 测试使用 PostgreSQL：

```text
postgresql://oi:oi_password@localhost:5432/oi_manager?schema=test
```

`apps/server/tests/setup-env.ts` 必须在 Prisma 单例导入前设置 `DATABASE_URL`。测试不
使用 SQLite 或 `test.db`，因为事务、锁和 PostgreSQL SQL 行为需要与运行环境一致。

规则：

- 不在测试文件中覆盖为开发 `public` schema。
- 不直接创建未统一清理的 PrismaClient。
- fixture 使用唯一 ID，并按依赖顺序清理。
- 破坏性准备脚本必须拒绝无 schema、`public` 和非测试 URL。
- 清理或重建 fixture 前同时核对数据库主机、库名、账号和 schema 与预定隔离测试目标一致；仅看到 `schema=test` 或 `schema=e2e` 字符串不足以证明安全。

## 测试分层

| 工作区 | 重点 | 2026-08-24 快照 |
|--------|------|----------------:|
| Server | 认证、权限、事务、团队、题单、训练、OJ、安全边界 | 426 |
| Web | 登录角色、API 响应解析等 | 34 |
| Judge | 心跳协议、评测与 Hack 判定 | 6 |
| 合计 | Vitest | 466 |

测试数会随代码变化；命令和覆盖行为比固定数字更重要。

## 命令

```bash
# 全部工作区
pnpm test

# 单独工作区
pnpm --filter server test
pnpm --filter web test
JUDGE_ROOT=/data/oi-manager-judge bash scripts/run-judge-command.sh test

# 单个 Server 文件
pnpm --filter server exec vitest run tests/security-boundaries.test.ts
```

## 必测场景

- 匿名请求为 `401`，错误角色为 `403`，关闭的维护 API 为 `404`。
- 超管、平台管理员、负责人、教师、校园学生、个人学生权限差异。
- OJ 响应和日志不泄露 Cookie、账号密码或 Token。
- 多 Judge 不重复领取任务，ping/pong 会刷新活跃时间。
- 事务失败不留下部分学校、负责人、成员或状态数据。
- API 客户端正确处理 JSON、文本、空响应、HTTP 错误、超时和断网。
- Training Engine 必测 READY 开始、暂停/继续、整场到时结束、轮次到时等待、Scheduler/人工 CAS 竞争和禁止回滚；竞态至少重复 20 轮。
- Round × Group 有效题集、手工重分、待开始轮次隔离、SessionProblem 历史复用和跨 Session/Group/Problem ID 伪造。
- OI/IOI/ACM 动态排名必须只从已完成 JudgeRun 重算；暂停不累计 Session/Round 时间，整场与本轮延时分别生效。

全页面和业务闭环由[UI E2E](UI_E2E.md)覆盖。

## 组织注册与账号安全测试矩阵

独立测试 schema 必须覆盖：个人与学校注册验证码单次、两分钟过期、三次失败、上下文隔离；学校邀请码七天过期、撤销、跨校误用、并发单次核销和批量上限；负责人及教师授权边界；审核制只创建待审申请；多校成员关系互不覆盖；恢复码一次使用且旧会话失效；登录风险触发验证码。浏览器补测学校品牌、键盘、窄屏和错误提示。禁止使用正式 public schema 或真实账号测试。

## 训练容器与阶段测试矩阵

测试必须覆盖创建期空名单与唯一“第 1 组”、空搜索不请求、团队头像和名称、团队成员明确加入当前组、多人移动、组级题目顺序和组级独立别名；同时覆盖稳定 SessionProblem、阶段 × 分组有效题集、题目移出后重加保持历史身份、待开始阶段对学员隐藏、显式切换、即时换组、暂停恢复计时、阶段延时、OI/IOI/ACM 动态排名，以及旧训练接口和设计器路由不存在。
