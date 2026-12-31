# OmniFactory AI

**可组合、AI 原生的 16 系统工业操作系统 | Composable, AI-Native 16-System Industrial OS**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node](https://img.shields.io/badge/Node.js-24%20%7C%2026%20(node%3Asqlite)-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x%20Monorepo-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Docker](https://img.shields.io/badge/Docker-Turnkey%20Ready-2496ED?logo=docker&logoColor=white)](./docker-compose.yml)
[![Systems](https://img.shields.io/badge/Industrial%20OS-16%20Systems%20%C2%B7%205%20Domains-0F766E)](#core-capabilities)

> 源自 60 张制造业架构蓝图，将传统“重烟囱、难协同、易重账”的工厂信息化，重构为**按需乐高组合 + 动态单一事实源（SOT）治理 + 幂等事件总线 + 跨系统 AI Mesh** 的新一代智能制造底座。
>
> *Derived from 60 manufacturing architecture blueprints, OmniFactory AI replaces brittle ERP/MES/WMS silos with a composable 16-system matrix, dynamic Single-Source-of-Truth (SOT) governance, an idempotent event bus, and a cross-system AI Mesh.*

---

## 核心命题与商业价值 | Core Thesis & Value Proposition

离散与流程制造企业在数字化转型中普遍面临四大顽疾：

1. **系统重叠与烟囱林立（Siloed Overlap）**：ERP、MES、APS、WMS、QMS 各自建档，物料/BOM/工单/库存多头维护，对账成本高昂。
2. **异步丢回执与重复过账（Double Posting & Lost ACK）**：跨系统扣料、报工、入库缺少幂等键与对账闭环，重试即重复记账。
3. **IT/OT 强耦合风险（Control-Plane Coupling）**：云端应用、分析引擎或 AI 波动直接冲击车间采集与现场控制，违反安全生产边界。
4. **AI 孤立问答无闭环（Isolated Copilot）**：通用大模型既不知道当前工厂启用了哪些系统、谁是主数据权威源，也无法在人工确认下触发跨系统动作。

**OmniFactory AI 的解法**：

- **乐高式按需组合（Composable Lego Selection）**：覆盖 **16 个标准工业子系统、5 大业务域**，支持按 **6 大生产模式 + 3 大成熟度阶段**一键切换组合，随企业成长平滑演进。
- **动态 SOT 边界治理（Dynamic SOT Governance）**：内置 10 大核心业务域的主归属（Primary Owner）与回退链（Fallback Chain）。未采购某系统时自动降级托管并标注责任边界，彻底杜绝多头维护。
- **幂等事件总线与丢回执核销（Idempotent Event Bus）**：全链路 `eventId` 去重 + 显式丢回执恢复状态机，确保库存最多扣减一次（At-Most-Once Deduction）。
- **跨系统 AI Mesh（Scoped AI Mesh）**：AI 工具注册表严格绑定当前租户的 `activeSystems` 与 SOT 权威路由；零配置内置实时数据推理引擎，亦支持 BYOK 接入任意 OpenAI 兼容大模型，输出带人工审批门控的**事务型动作卡（Action Cards）**。

---

## 核心特性速览 | Quick Feature Highlights

| 能力维度 | 规格与亮点 | 业务价值 |
| --- | --- | --- |
| **16 系统矩阵 · 5 大域** | **计划与主干（Planning & Backbone）**: `ERP`, `APS`, `SCM`, `MDM` · **研发与商流（R&D & Commercial）**: `CRM`, `OMS`, `PLM`, `SRM` · **车间与设备（Shopfloor & Assets）**: `MES`, `SCADA`, `EAM` · **仓储与物流（Logistics & Fulfillment）**: `WMS`, `WCS`, `TMS` · **质量与检测（Quality & Lab）**: `QMS`, `LIMS` | 覆盖研发→订单→计划→采购→生产→质检→仓储→搬运→发运→设备全价值链，按需启停 |
| **9 大预设模板** | **6 种生产模式**: `MTS`、`MTO`、`ATO`、`ETO`、`PROCESS_BATCH`、`MULTI_PLANT` · **3 个成熟度阶段**: `STAGE_PILOT`、`STAGE_SINGLE_PLANT`、`FULL_SUITE` | 开箱映射订单切入点、必备/可选子系统、SOT 降级关系与商业报价 |
| **100 台伺服交付 AI 推演** | 实时联动销售订单、BOM/ECN 版本、库存缺口、供应商 50/20 分批承诺、有限产能排程与现场工单，秒级定位瓶颈并生成重排动作卡 | 将跨部门 2 天拉通会议压缩为 30 秒可审计的决策方案 |
| **幂等事件总线与丢回执核销** | 支持 `sync_query` / `async_event` / `batch_exchange` 三种模式；内置 `eventId` 幂等锁与 `DELIVERED_ACK_LOST` 核销对账流 | 杜绝网络抖动或重复重试导致的重复扣料、重复入库与账实不符 |
| **正反向批次/序列号追溯图** | 原料批次 → 生产工单 → 成品批次 → 单件序列号 → 质检记录 → 发运单 → 客户订单，双向一键穿透 | 质量召回与异常围堵范围定位从数小时缩短至 30 秒以内 |
| **可审计 KPI 下钻** | 严格区分“未更新（`null`）”与“真实零值（`0`）”，绑定公式版本号并直达源业务单据 | 消除管理层对“假 0 值”和“口径黑箱”的信任危机 |

---

## 系统架构图 | Architecture Overview

```mermaid
flowchart TB
    subgraph AI["AI Mesh 跨系统智能编排层"]
        COPILOT["AI Copilot 推理引擎 (Built-in / BYOK OpenAI-Compatible)"]
        REG["动态工具注册表 (严格按 activeSystems 裁剪)"]
        ACTION["人工审批动作卡 (Human-in-the-Loop Action Cards)"]
        COPILOT --> REG --> ACTION
    end

    subgraph MATRIX["可组合 16 系统业务矩阵 (5 大域)"]
        PLAN["计划与主干: ERP · APS · SCM · MDM"]
        COMM["研发与商流: CRM · OMS · PLM · SRM"]
        SHOP["车间与设备: MES · SCADA · EAM"]
        LOGI["仓储与物流: WMS · WCS · TMS"]
        QUAL["质量与检测: QMS · LIMS"]
    end

    subgraph GOV["治理与数据底座"]
        SOT["动态 SOT 边界治理引擎 (10 大业务域 / 自动回退链)"]
        BUS["幂等事件总线 (eventId 去重 / 丢回执核销)"]
        TRACE["批次与序列号追溯图 & 可审计 KPI 引擎"]
        DB[("SQLite 持久化 (node:sqlite built-in)")]
        SOT --- BUS --- TRACE --- DB
    end

    subgraph OT["IT/OT 物理隔离与现场控制层"]
        EDGE["工业隔离区 / 边缘采集网关 (OPC UA / Modbus / MQTT)"]
        PLC["车间控制区 (PLC / DCS / 安全联锁)"]
        EDGE -.->|"单向/受控协议 · 故障隔离"| PLC
    end

    ACTION -->|"幂等事务提交"| BUS
    REG -->|"SOT 权威只读路由"| SOT
    MATRIX <--> BUS
    MATRIX <--> SOT
    SHOP <-->|"安全边界 / 断网自治"| EDGE
```

> 完整的 5 层 IT/OT 网络分区、SOT 10 域矩阵、丢回执恢复状态机、追溯图模型与全量 REST API 规范，请参阅 [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)。
> 商业定价、6 大生产模式剧本、交付责任边界与 4 阶段验收方法论，请参阅 [docs/COMMERCIAL_BLUEPRINT.md](./docs/COMMERCIAL_BLUEPRINT.md)。

---

## 快速开始 | Quick Start

### 环境要求 | Prerequisites

- **Node.js >= 22.5**（推荐使用 **Node.js 24 LTS 或 26**，内置 `node:sqlite`，无需编译 `better-sqlite3` 等原生 C++ 附加组件）
- **npm**（Windows PowerShell 下如受 ExecutionPolicy 限制，请使用 `npm.cmd`）

### 本地开发与运行 | Local Development

```powershell
# 1. 进入项目目录
cd e:\github\omnifactory-ai

# 2. 安装 Monorepo 依赖（Windows PowerShell 使用 npm.cmd）
npm.cmd install

# 3. 构建 shared、server 与 web
npm.cmd run build

# 4. 启动开发模式（或启动生产服务）
npm.cmd run dev
# 生产启动（默认 http://localhost:3001）
npm.cmd start
```

> macOS / Linux 用户将 `npm.cmd` 替换为 `npm` 即可。

### Docker Compose 一键部署 | Turnkey Docker Deployment

```bash
# 构建并后台启动（含 SQLite 数据卷持久化与健康检查）
docker compose up -d --build

# 查看服务健康状态与日志
docker compose ps
docker compose logs -f omnifactory
```

服务启动后访问：
- Web 控制台：`http://localhost:3001`
- 健康检查与工作区状态：`http://localhost:3001/api/workspace`

---

## 项目结构 | Project Structure

```text
omnifactory-ai/
├── packages/
│   ├── shared/                 # @omnifactory/shared: 16 系统元数据、9 大预设、SOT 治理与报价引擎
│   │   ├── src/
│   │   └── tests/              # node:test 治理规则与预设单元测试
│   ├── server/                 # @omnifactory/server: Express REST API、node:sqlite 存储、幂等总线、AI Mesh
│   │   ├── src/
│   │   └── data/               # SQLite 数据库持久化目录（Docker 卷挂载点）
│   └── web/                    # @omnifactory/web: React 19 + Vite + Tailwind v4 控制台 SPA
│       └── src/
├── docs/
│   ├── ARCHITECTURE.md         # 技术架构、IT/OT 隔离、SOT、幂等总线、追溯图、API 参考
│   └── COMMERCIAL_BLUEPRINT.md # 商业计划书、定价矩阵、6 大剧本、交付边界与 4 阶段验收
├── Dockerfile                  # 多阶段 Node 24 Alpine 镜像构建
├── docker-compose.yml          # 单服务一键部署配置（含持久化卷与健康检查）
├── .env.example                # 环境变量示例
├── package.json                # npm workspaces 根配置
└── LICENSE                     # MIT License
```

---

## 环境变量 | Environment Variables

OmniFactory AI 采用 **零配置可用（Zero-Config First）** 策略：不配置任何外部大模型密钥时，自动启用内置的 **Live-Data Reasoning Engine**，基于 SQLite 实时业务单据完成跨系统推演、瓶颈定位与动作卡生成。

| 变量名 | 是否必填 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `PORT` | 否 | `3001` | Express HTTP 服务监听端口 |
| `HOST` | 否 | `0.0.0.0` | Express HTTP 服务监听地址 |
| `DB_PATH` | 否 | `./data/omnifactory.db` | SQLite 数据库文件路径（Docker 中固定挂载至 `/app/packages/server/data/omnifactory.db`） |
| `CORS_ORIGIN` | 否 | `http://localhost:5173` | 开发模式下允许跨域访问的前端地址 |
| `OPENAI_BASE_URL` | 否 | 空（使用内置引擎） | 可选：BYOK OpenAI 兼容接口地址（如 `https://api.openai.com/v1`、vLLM、Ollama、DeepSeek） |
| `OPENAI_API_KEY` | 否 | 空（使用内置引擎） | 可选：OpenAI 兼容 API Key |
| `OPENAI_MODEL` | 否 | 空（使用内置引擎） | 可选：目标模型名称（如 `gpt-4o-mini`、`qwen2.5-72b-instruct`） |
| `VITE_API_BASE_URL` | 否 | `http://localhost:3001` | 前端开发模式指向的后端 API 地址 |

> 亦可在前端工作区的 **AI 设置** 中按租户动态切换 `builtin` 与 `openai_compatible` 模式。

---

## 许可证 | License

本项目采用 [MIT License](./LICENSE) 开源许可。

> 商业化交付、私有化 AI 一体机部署与多厂集团实施支持，请参阅 [docs/COMMERCIAL_BLUEPRINT.md](./docs/COMMERCIAL_BLUEPRINT.md)。
