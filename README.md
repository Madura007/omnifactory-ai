# OmniFactory AI

**可组合、AI 辅助的工业单据与治理工作台（单厂 MTO 试点架构） | Composable Industrial Ledger & Governance Workbench (Single-Plant MTO Pilot Architecture)**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node](https://img.shields.io/badge/Node.js-%3E%3D22.5.0%20%7C%20Docker%2024%20LTS-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x%20Monorepo-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![App Mode](https://img.shields.io/badge/APP__MODE-demo%20%7C%20production-0F766E)](#运行模式与生产边界)
[![Architecture](https://img.shields.io/badge/Domains-16%20Unified%20Ledgers-1D4ED8)](#能力边界与路线图)

> **当前定位说明（M0 口径对齐）**：OmniFactory AI 基于 60 张制造业架构蓝图设计，当前版本聚焦 **单客户、单工厂、私有化部署、单租户（数据库保留 `tenant_id='default'` 与复合唯一键以备未来演进）** 的离散制造 MTO 试点线。完整的生产化演进方案、验收门槛与放行检查单请参阅 [docs/PRODUCTION_READINESS_PLAN.md](./docs/PRODUCTION_READINESS_PLAN.md)。

---

## 核心价值与现状定位 | Value Proposition & Truth Alignment

制造企业在推进数字化时普遍面临系统重叠、主数据多头维护、跨系统投递缺少对账与 AI 缺少受控边界的问题。OmniFactory AI 提供：

1. **动态单一事实源（SOT）治理（已实现）**：内置 **10 大核心业务域**的主归属（Primary Owner）、自动回退链（Fallback Order）与依赖冲突告警，支持按需启用 **16 个标准工业域**及 **9 大预设模板**。
2. **16 域统一单据台账 + MTO 试点闭环（清晰边界）**：首版将 16 个工业域抽象为**统一单据台账 + 工作流步进（`system_records`）**，并在交付范围内聚焦 **MTO 试点线最小闭环（订单 → 工单 → 报工 → 入库 → 发运）** 及期初主数据暂存导入；各垂直子系统的深度行业算法（如 APS 有限产能求解、PLM 多级 BOM 冻结、WCS 路径调度）列为后续迭代（P2）。
3. **服务端动作提案与审批流（目标生产架构）**：AI 仅生成建议，由服务端签发带唯一 ID、载荷哈希与有效期的动作提案（Action Proposal）；低/中风险支持单人审批，高风险强制双人复核（发起人与审批人分离），审批后按幂等键在事务内执行并写入仅追加审计。
4. **事务性 Outbox 与对账（目标生产架构 / P2 边界）**：业务单据变更与 Outbox 任务同事务落库，由独立 `worker` 进程异步调用真实 HTTP ERP/WMS 适配器（支持退避重试、死信队列与基于目标端凭证的人工对账）。首版范围覆盖 **1 个只读入站接口 + 1 个出站过账接口**；全量 16 系统适配器矩阵与 Kafka/消息中间件列为 **P2**。
5. **受控 AI 辅助引擎（默认零配置内置）**：通过单一运行模式 `APP_MODE=production|demo` 隔离演示数据与演示剧本。生产模式默认启用**去硬编码的确定性实时数据推理引擎（builtin）**；可选 BYOK OpenAI 兼容模型经 **SSRF 防护 AI 网关**（HTTPS、域名白名单、私网/环回/元数据拒绝、超时预算、熔断与日配额）接入，**在生产模式下默认关闭**。

---

## 能力边界与路线图 | Capability Matrix

| 能力维度 | 首版生产范围（v1 / Single-Plant MTO） | 后续路线图（P1 / P2） |
| --- | --- | --- |
| **租户与部署形态** | 单客户、单工厂、私有化单机 Compose + Nginx 反代 + `api`/`worker`/`scheduler` 三角色；数据库预留 `tenant_id='default'` | P2：多租户 SaaS、RLS 行级隔离、计费与跨厂集团协同 |
| **16 系统矩阵与治理** | `evaluateGovernance` 10 域动态 SOT、9 大预设模板、16 域统一单据台账 + MTO 试点线最小闭环 + 暂存导入与回滚 | P2：16 子系统各自深度行业算法（有限排程求解、多级 BOM 变更冻结等） |
| **身份、权限与审计** | 本地账号 + 服务端会话（HttpOnly/Secure/SameSite Cookie + CSRF）、4 类角色 RBAC（`admin`/`planner`/`supervisor`/`viewer`）、服务账号与仅追加审计表 | P1：OIDC/SSO/LDAP、MFA、多级会签；P2：ABAC 与 SIEM 联动 |
| **集成与幂等总线** | `eventId` 幂等键与五状态机 + 事务性 Outbox + 1 入站只读 + 1 出站过账 HTTP 适配器 + 退避重试/死信/对账 | P2：全 16 系统适配器矩阵、Kafka/RabbitMQ 消息中间件 |
| **IT/OT 与现场采集** | **参考架构 / 首版未实现**（不承诺 OPC UA / Modbus / MQTT / 边缘断网自治） | P2：工业隔离区网关采集与边缘断网缓存补发 |
| **AI 编排与动作卡** | 工具按 `activeSystems` 严格裁剪；默认内置确定性实时推理；BYOK 经 SSRF 防护网关且默认关闭；服务端提案/审批/幂等执行 | P1：完整异步任务队列/轮询/取消；P2：RAG 知识库、多 Agent 评估 |
| **KPI 与批次追溯** | 区分 `null`（未更新）与真实 `0`（三态语义）；公式版本号配置化；业务动作最小谱系边写入与正反向查询 | P1：KPI 公式可视化编辑器；P2：实时流计算与数仓 |
| **API 契约与探针** | `/api/v1` 主路径（兼容别名 `/api`）；`GET /api/health/live`（纯存活）与 `GET /api/health/ready`（DB + schema 版本就绪）；OpenAPI 3.0.3 规范 | P1：自动 SDK 生成与多版本弃用治理 |

---

## 目标生产架构图 | Target Production Architecture

```mermaid
flowchart TB
    U["用户浏览器 (SPA)"] -->|"HTTPS / TLS"| NGINX["Nginx 反向代理 (安全头 / 限流 / 仅暴露 8080/443)"]
    NGINX -->|"静态资源 (/assets 长缓存)"| SPA["Web SPA (React 19 + Vite)"]
    NGINX -->|"/api/v1 (兼容 /api)"| API["api 进程角色 (会话/RBAC/CSRF/业务 API)"]

    subgraph APP["同一代码库 · 三进程角色 (内网隔离)"]
        API
        WK["worker 进程角色 (Outbox 投递 / 重试 / 死信 / 对账)"]
        SCH["scheduler 进程角色 (在线快照 / 备份轮转 / 巡检)"]
        GW["AI 网关 (SSRF 防护 / 域名白名单 / 脱敏 / 配额)"]
    end

    subgraph DATA["数据与加密备份"]
        DB[("SQLite WAL (预留 tenant_id='default')")]
        BK["VACUUM INTO 加密备份 + manifest 校验 + 离线副本"]
    end

    EXT["客户既有 ERP / WMS (1 入站只读 + 1 出站过账)"]
    LLM["可选 BYOK OpenAI 兼容模型 (生产默认关闭)"]

    API --> DB
    WK --> DB
    SCH --> DB
    DB --> BK
    API --> GW
    GW -.->|"受控 HTTPS 白名单"| LLM
    WK -->|"HTTP Outbound + ACK 查询"| EXT
    EXT -->|"服务账号只读入站"| API
```

> 参考文档：
> - 系统架构、API 与 IT/OT 参考边界：[docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)
> - 商业定位、售前沙箱定价与交付矩阵：[docs/COMMERCIAL_BLUEPRINT.md](./docs/COMMERCIAL_BLUEPRINT.md)
> - 生产可用性完善方案与放行检查单：[docs/PRODUCTION_READINESS_PLAN.md](./docs/PRODUCTION_READINESS_PLAN.md)
> - OpenAPI 3.0.3 接口规范：[docs/OPENAPI.yaml](./docs/OPENAPI.yaml)
> - 运维手册（部署/备份恢复/回滚/告警）：[docs/OPERATIONS_RUNBOOK.md](./docs/OPERATIONS_RUNBOOK.md)
> - 架构决策记录（ADR 001–006）：[docs/adr/](./docs/adr/)

---

## 运行模式与生产边界 | APP_MODE

系统使用单一环境变量 `APP_MODE` 控制运行行为，避免多开关组合引发误配：

| 模式 | `APP_MODE` 值 | 种子数据与演示剧本 | BYOK 外部模型 | 适用场景 |
| --- | --- | --- | --- | --- |
| **演示模式** | `demo` | 允许加载示例单据与演示剧本（打标 `isDemo`） | 按配置可选（仍受网关限制） | 售前沙箱、内部评审、功能演示 |
| **生产模式** | `production` | **强制关闭**（零演示数据、零硬编码剧本命中） | **默认关闭**（需 `FEATURE_BYOK_ENABLED=true` 且通过网关白名单校验） | 客户内网单厂试点生产环境 |

---

## 快速开始 | Quick Start

### 环境要求 | Prerequisites

- **Node.js `>=22.5.0`**（Docker 镜像统一采用 **Node.js 24 LTS**，内置 `node:sqlite`，无需原生 C++ 附加组件）
- **npm**（Windows PowerShell 5.1 如受 ExecutionPolicy 限制，请使用 `npm.cmd`）

### 本地开发与检查 | Local Development

```powershell
# 1. 进入仓库目录
cd e:\github\omnifactory-ai

# 2. 安装依赖
npm.cmd install

# 3. 复制环境变量并按需调整（默认 APP_MODE=demo 零配置体验）
Copy-Item .env.example .env

# 4. 代码检查、类型检查、构建与测试
npm.cmd run lint
npm.cmd run typecheck
npm.cmd run build
npm.cmd test

# 5. 启动开发模式（或生产启动）
npm.cmd run dev
# npm.cmd start
```

### 生产化 Docker Compose 部署 | Hardened Docker Deployment

> 本仓库提供加固后的 `nginx` + `api` + `worker` + `scheduler` 单机编排模板；仅 `nginx` 对外暴露端口 `${HTTP_PORT:-8080}`，`api`/`worker`/`scheduler` 运行于内部隔离网络且启用 `read_only`、`cap_drop: [ALL]`、`no-new-privileges`、资源上限与日志轮转。

```bash
# 准备 .env（务必修改 APP_MODE=production、SESSION_SECRET、ENCRYPTION_KEY、CORS_ORIGIN 等强随机值）
cp .env.example .env

# 构建并启动全部服务
docker compose up -d --build

# 存活与就绪探测
curl -fsS http://127.0.0.1:8080/api/health/live
curl -fsS http://127.0.0.1:8080/api/health/ready

# 运行冒烟检查
node scripts/smoke-test.mjs --url http://127.0.0.1:8080
```

详细备份、恢复与回滚步骤请参阅 [docs/OPERATIONS_RUNBOOK.md](./docs/OPERATIONS_RUNBOOK.md)。

---

## 项目结构 | Project Structure

```text
omnifactory-ai/
├── packages/
│   ├── shared/                 # @omnifactory/shared: 领域类型、16 系统目录、9 预设、SOT 治理与 RBAC 常量
│   ├── server/                 # @omnifactory/server: Express REST API (/api/v1 & /api)、SQLite、Outbox、AI 网关
│   └── web/                    # @omnifactory/web: React 19 + Vite + Tailwind v4 SPA
├── deploy/nginx/nginx.conf     # Nginx 反向代理（安全头、限流、超时、缓存策略）
├── scripts/
│   ├── backup-db.mjs           # 在线一致性 VACUUM INTO 备份（SHA-256 manifest + 可选 AES-256-GCM 加密）
│   ├── restore-db.mjs          # 校验解密、原子恢复、integrity_check 与行数比对
│   └── smoke-test.mjs          # 上线/回滚后自动化冒烟检查
├── docs/
│   ├── adr/                    # ADR 001–006 核心架构决策记录
│   ├── ARCHITECTURE.md         # 架构规范（含已实现 vs 目标 vs P2 参考边界）
│   ├── COMMERCIAL_BLUEPRINT.md # 商业定位、售前沙箱测算与交付方法论
│   ├── OPENAPI.yaml            # OpenAPI 3.0.3 接口规范
│   ├── OPERATIONS_RUNBOOK.md   # 部署、备份恢复、回滚、告警与巡检手册
│   └── PRODUCTION_READINESS_PLAN.md # 生产可用性完善方案
├── .github/workflows/ci.yml    # GitHub Actions CI（lint/format/typecheck/test/build/audit/SBOM/Docker）
├── Dockerfile                  # Node 24 LTS Alpine 多阶段加固镜像（不含 web 运行时依赖）
├── docker-compose.yml          # nginx + api + worker + scheduler 加固编排
└── LICENSE                     # MIT License
```

---

## 关键环境变量 | Key Environment Variables

完整列表见 [.env.example](./.env.example)。

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `APP_MODE` | `demo` | 统一运行模式：`production`（关闭演示数据/剧本，BYOK 默认关）或 `demo` |
| `NODE_ENV` | `development` | Node 运行环境，生产容器固定 `production` |
| `PORT` / `HOST` | `3001` / `0.0.0.0` | API 服务监听端口与地址（生产编排仅在内部网络可达） |
| `DB_PATH` | `./data/omnifactory.db` | SQLite WAL 文件路径（Docker 固定 `/app/packages/server/data/omnifactory.db`） |
| `CORS_ORIGIN` | `http://localhost:5173` | 严格 CORS 白名单来源；未配置时生产默认拒绝跨站 |
| `SESSION_SECRET` | （生产必填） | 会话签名/Cookie 安全密钥（至少 32 字节强随机） |
| `ENCRYPTION_KEY` | （生产必填） | 敏感配置（如 BYOK Key）信封加密密钥 |
| `FEATURE_BYOK_ENABLED` | `false` | 是否允许启用 BYOK 外部模型（默认关闭） |
| `FEATURE_OUTBOUND_POSTING` | `false` | 是否开启真实出站过账 worker 投递（灰度开关） |
| `LLM_ALLOWED_HOSTS` | 空 | AI 网关允许访问的 HTTPS 域名白名单（防 SSRF） |
| `LLM_DAILY_QUOTA` | `100` | BYOK 外部模型每日调用配额上限 |
| `ERP_INBOUND_URL` / `ERP_OUTBOUND_URL` / `ERP_API_KEY` | 空 | 客户既有 ERP/WMS 入站/出站接口地址与凭据 |
| `BACKUP_DIR` / `BACKUP_ENCRYPTION_KEY` / `BACKUP_RETENTION_DAYS` | `./backups` / 空 / `7` | 备份目录、AES-256-GCM 加密密钥与保留天数 |
| `METRICS_TOKEN` | 空 | Prometheus/指标端点内网鉴权令牌 |
| `LOG_LEVEL` | `info` | 结构化 JSON 日志级别 |
| `OPENAI_BASE_URL` / `OPENAI_API_KEY` / `OPENAI_MODEL` | 空 | 可选 BYOK OpenAI 兼容参数（生产未开开关前不生效） |
| `VITE_API_BASE_URL` | `http://localhost:3001` | 前端本地开发代理/接口地址 |

---

## 许可证 | License

本项目采用 [MIT License](./LICENSE) 开源许可。
