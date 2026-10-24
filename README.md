# OI Manager V2

面向 OI 教学与竞赛训练的一体化管理与评测平台

## 项目简介

OI Manager V2 同时包含组织管理域、个人工作区与本地评测域。组织管理域负责学校组织、成员关系、教师/学生组织档案、团队、训练、作业和比赛；个人工作区承载账号自己的题目、题单、提交和团队；评测域负责题目 Stable / Evolving 测试数据槽、Submission、JudgeRun/JudgeAttempt、ACM/OI 判定、Hack 和重测。业务保持模块化单体 Server；Judge Runtime 已拆到独立仓库，不继续拆分 Web、Server 或 Worker。

### 核心功能

- 学校管理: 学校信息管理、负责人体系、公告发布
- 团队管理: 团队创建、成员管理、角色权限
- 教师管理: 教师账号管理、权限分配、主教练绑定
- 学生管理: 学生信息管理、年级计算、Rating 系统
- 比赛管理: 比赛创建、榜单导入、成绩管理
- 题单管理: 飞书文档式权限题单（题单→章节→题目）
- 团队训练: IOI/ICPC 赛制训练、实时评测、排名
- 本地评测: Carits 评测引擎、go-judge 沙箱、多语言支持
- 评测记录: 提交列表、详情查看、结果筛选

### 身份体系

- 平台账号：user、platform_admin、super_admin 是全局账号身份。
- 组织身份：学生、教师、学校负责人只存在于某个 OrganizationMembership，同一账号可加入多个组织。
- 个人工作区：所有普通账号都有个人工作区；个人数据不读取组织内姓名、学校、年级或岗位。
- 请求上下文：组织页面使用 /org/:organizationId/*，服务端通过 X-OI-Organization-ID 重新校验成员关系与能力。

## 技术栈

### 前端
- **框架**: Next.js 15 (App Router)
- **语言**: TypeScript
- **UI**: React + CSS Modules + 统一组件/设计 Token
- **数据**: SWR 请求缓存
- **Markdown**: react-markdown + remark-gfm
- **LaTeX**: remark-math + rehype-katex

### 后端
- **框架**: Express
- **语言**: TypeScript
- **ORM**: Prisma
- **数据库**: PostgreSQL (Docker)
- **认证**: JWT + bcrypt
- **评测**: go-judge 沙箱

### 开发工具
- **包管理**: pnpm (Monorepo)
- **构建工具**: tsx
- **代码规范**: TypeScript strict mode

## 快速开始

### 环境要求

- Node.js >= 22
- pnpm 10.33.0
- Docker >= 20 (用于 PostgreSQL)

### 安装依赖

```bash
pnpm install
```

### 启动数据库

```bash
docker-compose -p oi-manager up -d db
```

### 数据库初始化

```bash
cd apps/server
pnpm prisma:generate  # 生成 Prisma Client
pnpm exec prisma migrate deploy # 应用版本化数据库迁移
pnpm prisma:seed      # 执行种子数据
```

### 启动开发环境

```bash
# 同时启动前端和后端
pnpm dev

# 或者分别启动
cd apps/web && pnpm dev      # 前端: http://localhost:3001
cd apps/server && pnpm dev   # 后端: http://localhost:3002
```

### 账号与测试数据

仓库文档不提供可用于公网环境的默认密码。开发与 E2E 账号由
apps/server/prisma/seed.ts、apps/server/scripts/e2e/seed.ts 和 Playwright fixture
在隔离环境创建；凭据只从运行环境或测试夹具读取，不提交到仓库。

### 稳定环境发布

生产环境只使用仓库根目录的单一发布入口：

    pnpm deploy:production

发布脚本会按固定顺序完成数据库备份、prisma migrate deploy、Prisma Client 生成、全量构建、候选健康检查、API 蓝绿切换、Web 切换、服务验收和发布记录。预演使用 pnpm deploy:production:dry-run；只有新版本验收成功后才使用 pnpm deploy:production --cleanup 清理旧代码产物。生产环境禁止手工执行 prisma db push、prisma migrate dev、复制 .next/dist 或直接删除发布目录。

部署前必须在 main 分支且工作区干净。数据库备份由独立备份策略保留，不随代码产物清理。当前稳定发布的运行证据、迁移状态和构建编号见 docs/STATUS.md，完整操作和故障回退规则见 docs/operations/DEPLOYMENT.md。

## Judge 独立仓库

- [carits/oi-manager](https://github.com/carits/oi-manager)：Web、API、数据库、Scheduler/Worker、Judge 调度、租约、结果持久化和 WebSocket Server。
- [carits/oi-manager-judge](https://github.com/carits/oi-manager-judge)：Judge Client、评测执行、Hack、数据生成、程序与质量验证、缓存、go-judge、Checker 和节点部署；普通单包 Node/pnpm 项目。
- 主平台 `pnpm build` / `pnpm test` 不构建或测试 Judge 执行器；Judge 在自己的仓库安装、构建、测试和发布。
- 唯一协议源码在 `packages/judge-protocol`，通过 GitHub Packages 发布 `@carits/oi-manager-judge-protocol`；主仓库使用本工作树 workspace 包，Judge 固定依赖已发布的精确版本。
- 节点注册报告运行版本、协议版本、能力和语言；不兼容节点不领取任务。
- 测试数据、槽与对象事实仍属于主平台；Judge 只访问分配的挂载/缓存。拆仓不复制正式数据，不新建数据库。
- 主平台 Compose 只管理 PostgreSQL；go-judge 镜像与服务安装由 Judge 仓库负责。专项联合检查显式传入 `JUDGE_ROOT`，不恢复 `apps/judge`。

安装、协议发布、独立升级与回滚见 [评测架构](docs/architecture/JUDGE_AND_SUBMISSIONS.md#独立-judge-仓库) 和 [部署手册](docs/operations/DEPLOYMENT.md#judge-独立发布)。

## 项目结构

```
oi-manager-v2/
├── apps/
│   ├── web/                 # Next.js 前端应用
│   │   ├── src/
│   │   │   ├── app/         # 页面路由 (App Router)
│   │   │   ├── components/  # React 组件 (ui/ business/ team/ training/ problem/ submission/)
│   │   │   ├── hooks/       # 自定义 Hooks
│   │   │   └── lib/         # 工具函数、设计 token、样式预设
│   │   └── package.json
│   ├── server/              # Express 后端应用
│   │   ├── src/
│   │   │   ├── routes/      # API 路由
│   │   │   ├── middleware/  # 中间件
│   │   │   ├── modules/     # 业务模块 (分层架构)
│   │   │   ├── oj-adapters/ # OJ 平台适配器
│   │   │   └── index.ts     # 入口文件
│   │   ├── prisma/          # Prisma schema + 种子数据
│   │   └── package.json
├── packages/
│   ├── contracts/           # 业务 Contract
│   ├── shared/              # 业务共享工具
│   └── judge-protocol/      # Judge 唯一协议源码与版本
├── docs/                    # 项目文档
│   ├── guide/               # 入门与项目导览
│   ├── architecture/        # 架构与业务模块
│   ├── development/         # 开发与测试
│   ├── operations/          # 环境、运行与部署
│   ├── reference/           # 路由、模型和 API 参考
│   └── archive/             # 历史文档
├── docker-compose.yml       # Docker 配置
├── package.json             # 根 package.json
├── pnpm-workspace.yaml      # pnpm workspace 配置
└── README.md                # 项目说明
```

## 文档

文档统一从 [docs/README.md](./docs/README.md) 进入：

- [项目状态](./docs/STATUS.md) - 开发阶段、验证结果和已知限制
- [开发环境](./docs/guide/DEVELOPMENT_SETUP.md) - 从干净检出到可登录
- [系统架构](./docs/architecture/SYSTEM_OVERVIEW.md) - 组件、数据和请求链路
- [认证与授权](./docs/architecture/AUTHORIZATION.md) - 统一登录、组织上下文和权限边界
- [测试体系](./docs/development/TESTING.md) - Vitest、数据库隔离和验收
- [UI 端到端测试](./docs/development/UI_E2E.md) - 角色流程、视口和无障碍验收
- [运维手册](./docs/operations/RUNBOOK.md) - 启停、端口、日志和备份
- [API 目录](./docs/reference/api/README.md) - 当前 Express 接口清单

## 开发规范

- TypeScript strict mode
- 统一 UI 组件 + CSS Modules + CSS 变量设计 Token
- RESTful API，统一响应格式 `{ success, data?, message? }`
- JWT 认证，所有 API 走 `apiClient`
- Prisma Schema 与共享 Contract 是字段、关系和 DTO 的事实来源
- 组织资源必须显式携带组织上下文，不能从旧账号字段猜测组织
- 颜色使用 `var(--xxx)` 语义变量，禁止硬编码 hex

## 常用命令

```bash
pnpm install           # 安装依赖
pnpm dev               # 启动开发环境
pnpm build             # 构建生产版本
pnpm docs:check        # 校验文档、路由、模型和 API 清单

cd apps/server
pnpm prisma:generate   # 生成 Prisma Client
pnpm exec prisma migrate deploy  # 应用版本化迁移
pnpm prisma:seed       # 执行种子数据
npx prisma studio      # 打开 Prisma Studio
```

## 项目状态

当前功能、线上入口、运行拓扑和已知限制以 [项目状态](./docs/STATUS.md) 为准；启停、部署、日志、备份和故障处理见[运行手册](./docs/operations/RUNBOOK.md)。根 README 不复制容易随发布变化的端口、蓝绿槽位或部署状态。
