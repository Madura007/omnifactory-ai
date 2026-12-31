# OmniFactory AI 系统架构与工程规范

**Engineering Architecture, Honest Scope Boundaries, Security Controls & API Overview**

> 本文档严格区分 **当前已实现基线（Implemented）**、**首版生产目标架构（v1 Target / M1–M4）** 与 **后续参考架构（P2 Reference Only）**。决策依据见 [docs/adr/](./adr/)，完整 API 契约见 [docs/OPENAPI.yaml](./OPENAPI.yaml)，上线门禁见 [docs/PRODUCTION_READINESS_PLAN.md](./PRODUCTION_READINESS_PLAN.md)。

---

## 1. 架构定位与演进边界 | Scope & Status Legend

| 模块 / 能力 | 状态 | 说明 |
| --- | --- | --- |
| 单工作区 / 单租户（`tenant_id='default'` 预留） | **v1 首版范围** | 首版面向单客户、单工厂私有化部署；schema 预留 `tenant_id` 与复合唯一键。SaaS 多租户、RLS 与计费列 **P2**（见 [ADR-001](./adr/001-single-tenant-reservation.md)）。 |
| 动态 SOT 治理（10 域）与 9 大预设模板 | **已实现** | `packages/shared/src/governance.ts` 中的 `evaluateGovernance()` 与 `PRESETS` 均已实现并有单元测试覆盖。 |
| 16 域统一单据台账 + MTO 试点最小闭环 | **v1 首版范围** | 16 个工业域共用 `system_records`（结构化列 + 半结构化 `payload` + `rowVersion` + 软删除）；首版重点打通 MTO 试点线（订单→工单→报工→入库→发运）及暂存导入回滚，不宣称具备 16 个垂直系统的完整深度算法。 |
| 会话认证、CSRF 与 4 角色 RBAC | **v1 目标（M1）** | 浏览器采用服务端会话（`HttpOnly` + `Secure` + `SameSite=Strict` Cookie + CSRF 双提交）；机器集成采用独立服务账号与 API Key；`admin` / `planner` / `supervisor` / `viewer` 四角色最小权限（见 [ADR-003](./adr/003-session-cookie-csrf-rbac.md)）。 |
| 事务性 Outbox 与真实 HTTP 适配器 | **v1 目标（M2）** | 单据变更与 Outbox 同事务提交，`worker` 异步投递至 1 个真实只读入站 + 1 个真实出站过账 HTTP 接口，含退避重试、死信队列与目标端凭证对账。全量 16 系统适配器矩阵与 Kafka/RabbitMQ 列 **P2**（见 [ADR-004](./adr/004-transactional-outbox-and-reconciliation.md)）。 |
| 服务端动作提案审批与 AI 网关 | **v1 目标（M1/M3）** | 客户端不可提交任意 JSON 执行动作；低/中风险单人审批，高风险双人复核，卡级幂等 + 事务执行 + 仅追加审计。默认内置确定性推理（去硬编码）；BYOK 须经 SSRF 防护 AI 网关且在生产模式默认关闭（见 [ADR-006](./adr/006-ai-proposal-approval-and-gateway.md)）。 |
| 版本化迁移与加密备份恢复 | **v1 目标（M1）** | `schema_migrations` 顺序迁移、迁移前强制快照、降级启动拒绝；`VACUUM INTO` 在线一致性备份 + SHA-256 manifest + 可选 AES-256-GCM 加密，目标 RPO ≤15 分钟、RTO ≤60 分钟（见 [ADR-005](./adr/005-versioned-migrations-and-backups.md)）。 |
| SQLite WAL 单机部署 | **v1 首版采用** | 验收基线：≤50 在线活跃用户、≤10 万行单据、日事件 ≤5 万条。触发条件命中后迁移 PostgreSQL（见 [ADR-002](./adr/002-sqlite-wal-and-pg-triggers.md)）。 |
| 5 层 IT/OT 分区（OPC UA/Modbus/MQTT/边缘自治） | **参考架构 / 首版未实现（P2）** | 全仓当前无工业协议采集、边缘断网缓存或 PLC 联锁集成代码。第 6 节仅作为后续演进参考架构。 |

---

## 2. 运行拓扑：模块化单体 + 三进程角色 | Runtime Topology

首版不拆微服务、不引入 Kafka/K8s，而是在**同一套代码库与同一个 SQLite WAL 数据库**上拆出三个可独立启停的进程角色，置于 Nginx 反向代理之后：

```mermaid
flowchart TB
    U["用户浏览器"] -->|"HTTPS / HTTP:8080"| RP["Nginx 反代 (TLS/安全头/限流/静态缓存)"]
    RP -->|"/assets/* (长缓存) & / (no-cache)"| SPA["Web SPA (packages/web/dist)"]
    RP -->|"/api/v1 & /api"| API["api 角色 (Express HTTP / 会话 / RBAC / 业务读写)"]

    subgraph INTERNAL["Docker 内部隔离网络 (不暴露 3001)"]
        API
        WK["worker 角色 (Outbox 投递 / 退避重试 / 死信 / 对账)"]
        SCH["scheduler 角色 (定期快照 / 保留清理 / 巡检)"]
        GW["AI 网关模块 (SSRF 防护 / 域名白名单 / 脱敏 / 配额)"]
        DB[("SQLite WAL (/app/packages/server/data/omnifactory.db)")]
    end

    BK[("加密备份卷 / 离线介质")]
    ERP["客户 ERP / WMS (1 入站只读 + 1 出站过账)"]
    LLM["可选 BYOK LLM (生产默认关闭)"]

    API --> DB
    WK --> DB
    SCH --> DB
    SCH -->|"VACUUM INTO"| BK
    API --> GW
    GW -.->|"受控 HTTPS 白名单"| LLM
    WK -->|"HTTP Outbound + ACK 查询"| ERP
    ERP -->|"服务账号只读入站"| API
```

---

## 3. 单一事实源（SOT）与边界治理引擎 | SOT Governance（已实现）

`packages/shared/src/governance.ts` 中的 `evaluateGovernance(selectedSystems)` 基于 10 大业务域实时计算 `activeOwner`、`isFallback`、集成链路状态（`active` / `fallback` / `inactive`）与依赖警告：

| 域 ID | 业务域 | 主归属（Primary） | 回退链（Fallback Order） | 防多头维护原则 |
| --- | --- | --- | --- | --- |
| `master_data` | 主数据编码 | `MDM` | `ERP` → `PLM` → `MANUAL` | 统一编码单点生成、版本化分发 |
| `bom_engineering` | 产品 BOM 与工程版本 | `PLM` | `ERP` → `MDM` → `MANUAL` | 图纸与 ECN 生效范围统一来源 |
| `sales_order` | 销售订单与履约 | `OMS` | `CRM` → `ERP` → `MANUAL` | 拆单与行级履约进度唯一归属 |
| `finite_scheduling` | 有限产能排程 | `APS` | `ERP` → `MES` → `MANUAL` | 排程按版本号发布 |
| `procurement` | 采购与供应商承诺 | `SRM` | `ERP` → `SCM` → `MANUAL` | PO/ASN/对账评分唯一源 |
| `shopfloor_execution` | 现场工单执行 | `MES` | `ERP` → `SCADA` → `MANUAL` | 报工与完工实绩唯一源 |
| `inventory_location` | 库位与批次库存 | `WMS` | `ERP` → `WCS` → `MANUAL` | 实物库位批次以 WMS 为准，ERP 保留财务汇总账 |
| `quality_release` | 质量判定与放行 | `QMS` | `LIMS` → `MES` → `ERP` → `MANUAL` | 仅 QMS 可裁决放行/冻结 |
| `equipment_asset` | 设备资产与点检 | `EAM` | `MES` → `SCADA` → `MANUAL` | 维保履历与停机窗口主源 |
| `transport_pod` | 运输与签收回单 | `TMS` | `WMS` → `OMS` → `ERP` → `MANUAL` | 运单与电子签收量唯一源 |

依赖告警规则覆盖：`EMPTY_SELECTION`、`WCS_WITHOUT_WMS`、`LIMS_WITHOUT_QMS`、`APS_WITHOUT_MES`、`SCADA_ISOLATED`、`OMS_WITHOUT_FULFILLMENT`、`TMS_WITHOUT_DISPATCH_SOURCE`、`MISSING_MDM_MULTI_SYSTEM`、`MISSING_ERP_BACKBONE`。

---

## 4. 事务性 Outbox、幂等事件与对账 | Outbox & Reconciliation

> 说明：演示原型中事件总线仅写入本地表模拟 `PROCESSED`；v1 生产架构要求通过 **事务性 Outbox + `worker` + 真实 HTTP 适配器** 实现可靠投递与对账（见 [ADR-004](./adr/004-transactional-outbox-and-reconciliation.md)）。

```mermaid
sequenceDiagram
    participant API as api 进程
    participant DB as SQLite WAL
    participant WK as worker 进程
    participant ERP as 下游 ERP/WMS (真实 HTTP)

    API->>DB: BEGIN IMMEDIATE
    API->>DB: 更新 system_records (校验 rowVersion)
    API->>DB: 插入 integration_events (唯一 eventId) + outbox_jobs (PENDING)
    API->>DB: 插入 audit_logs (仅追加)
    API->>DB: COMMIT
    WK->>DB: 抢占 PENDING / 到期 RETRY_SCHEDULED 任务
    WK->>ERP: POST 过账 (携带 Idempotency-Key: eventId)
    alt 收到 2xx 与 remoteVoucherNo
        WK->>DB: 更新 outbox=DELIVERED, event=PROCESSED
    else 超时 / ACK 丢失
        WK->>DB: 标记 DELIVERED_ACK_LOST / RETRY_SCHEDULED
        WK->>ERP: GET 按 eventId 查询目标端凭证
        ERP-->>WK: 返回已过账凭证号
        WK->>DB: 标记 RECONCILED (记录 remoteVoucherNo，禁止新 eventId 重发)
    else 超过 maxAttempts
        WK->>DB: 标记 DEAD_LETTER 并触发 P1/P2 告警
    end
```

---

## 5. 可审计 KPI 与正反向追溯 | KPI & Lineage

1. **三态 KPI 语义（已保留并持续强化）**：
   - `dataStatus = 'unupdated'` / `rawValue = null`：无源数据或未同步，**严禁渲染为 `0`**。
   - `dataStatus = 'zero_actual'` / `rawValue = 0`：源在线且真实发生额确为 `0`。
   - **公式版本化（v1 目标）**：`KpiMetric` 返回 `formulaVersion`、`effectiveFrom` 与关联 `sourceRecords`；移除说明文本中的种子单号硬编码，并确保 OEE 计算公式与实现严格一致。
2. **正反向批次/序列号追溯图（最小写入链路）**：
   - 节点链路：`raw_batch` → `work_order` → `prod_batch` → `serial` → `inspection` → `shipment` → `customer_order`。
   - 首版在演示阶段预置静态种子边；v1 生产版本由投料、完工、放行、发运动作事件自动幂等写入谱系边，支持 `GET /api/v1/integration/trace?q=<id>` 双向穿透。

---

## 6. 五层 IT/OT 安全分区（参考架构 / 首版未实现 P2）

> **重要声明**：本仓库首版 **不包含** OPC UA / Modbus / MQTT 协议适配、工业网关采集或边缘断网自治代码。以下分区仅作为后续 P2 工业现场集成时的参考安全边界。

| 分区 | 角色定位 | 首版状态 | 安全边界要求（P2 实施） |
| --- | --- | --- | --- |
| 管理区（Corporate IT） | 集团报表、财务总账、受控 LLM 网关 | 仅 BYOK 经 AI 网关可选 | 禁直连车间控制网 |
| 工业隔离区（IDMZ） | 协议转换、双向代理、日志缓冲 | 参考架构（未实现） | 阻断办公网风险扩散至车间 |
| 生产应用区（App Zone） | OmniFactory AI (`nginx` + `api` + `worker` + `scheduler` + SQLite) | **v1 首版实现范围** | 仅经反代与受控 API 通信 |
| 边缘采集区（Edge Zone） | 工业网关、本地环形缓存、协议适配器 | 参考架构（未实现，P2） | 断网自治、恢复后幂等补发 |
| 控制区（OT Control） | PLC / DCS / 安全联锁 | 范围外（P2 亦不得依赖 IT/AI） | 上层宕机绝不影响安全联锁 |

---

## 7. 受控 AI 编排与动作提案 | AI Governance & Gateway

详见 [ADR-006](./adr/006-ai-proposal-approval-and-gateway.md)：

1. **工具严格受限于 `activeSystems`**：`toolRegistry` 仅暴露当前启用系统对应的工具；禁用的系统绝不可写。
2. **默认内置确定性推理引擎（builtin）**：`APP_MODE=production` 下禁用演示剧本与硬编码种子单号；BYOK（OpenAI 兼容模型）受 `FEATURE_BYOK_ENABLED` 开关控制，**生产默认关闭**。
3. **SSRF 防护 AI 网关**：启用 BYOK 时仅允许 HTTPS 与 `LLM_ALLOWED_HOSTS` 域名白名单，DNS 解析后拦截环回/私网/链路本地/元数据地址；强制总超时预算 ≤20 秒、最多 3 轮工具调用、并发上限、熔断与日配额（`LLM_DAILY_QUOTA`），失败自动回退 builtin 并标记 `degraded: true` 与 `degradeReason`。
4. **服务端动作提案与审批状态机**：
   - 状态：`PENDING_APPROVAL` → `APPROVED` / `REJECTED` / `EXPIRED` → `EXECUTING` → `EXECUTED` / `FAILED`。
   - 低/中风险：单人审批即可执行；**高风险**：强制双人控制（审批人不得等于发起人）。
   - 执行层校验 `payloadHash`、卡级幂等键、`rowVersion` 与 `activeSystems`，拒绝空条件回退修改首条记录。

---

## 8. API 契约总览 | API Reference Overview

**主路径采用 `/api/v1`，并保留 `/api` 作为向后兼容别名**。完整请求/响应 Schema、错误码（`ApiErrorEnvelope`）与安全方案请查阅 [docs/OPENAPI.yaml](./OPENAPI.yaml)。

| 分组 | 代表端点 | 鉴权要求 |
| --- | --- | --- |
| 健康探针 | `GET /api/health/live`（零 DB 探测）、`GET /api/health/ready`（DB + 迁移版本检查） | 匿名（供容器/LB 探针） |
| 认证会话 | `POST /api/v1/auth/login`、`POST /api/v1/auth/logout`、`GET /api/v1/auth/me` | login 匿名，其余需会话 |
| 工作区与治理 | `GET/PUT /api/v1/workspace`、`POST /api/v1/workspace/preset`、`GET /api/v1/workspace/governance` | 会话 + RBAC |
| 16 域单据台账 | `GET /api/v1/systems`、`GET/POST /api/v1/systems/:code/records`（分页 default 50 / max 200）、`PATCH/DELETE .../records/:id`、`POST .../advance` | 会话 + RBAC + 乐观锁 |
| 暂存导入 | `GET /api/v1/imports`、`POST /api/v1/imports/stage`、`POST /api/v1/imports/:batchId/commit`、`POST /api/v1/imports/:batchId/rollback` | 会话 + RBAC |
| 集成 / Outbox / 追溯 | `GET /api/v1/integration/events`、`POST /api/v1/integration/events/emit`、`POST .../reconcile`、`GET /api/v1/integration/outbox`、`POST .../outbox/:id/replay`、`GET /api/v1/integration/trace`、`POST /api/v1/integration/inbound/sync` | 会话或服务账号 |
| KPI 与蓝图导出 | `GET /api/v1/analytics/kpis`、`GET /api/v1/analytics/kpis/:id/drilldown`、`GET /api/v1/analytics/blueprint-export` | 会话 + RBAC |
| AI 与动作提案 | `GET /api/v1/ai/capabilities`、`GET/PUT /api/v1/ai/settings`、`POST /api/v1/ai/chat`、`GET/POST /api/v1/ai/proposals`、`POST .../approve`、`POST .../reject`、`POST .../execute` | 会话 + RBAC + 审批门控 |
| 管理与运维 | `/api/v1/admin/users`、`/api/v1/admin/audit`、`/api/v1/admin/feature-flags`、`/api/v1/admin/service-accounts`（含 `revoke`/`rotate`）、`/api/v1/admin/system-status` | 仅 `admin` |
| 指标与遥测 | `GET /api/v1/metrics`（内网/Token 鉴权）、`POST /api/v1/telemetry/client-error` | `METRICS_TOKEN` / 会话 |

---

> 返回总览：[README.md](./README.md) · 架构决策：[docs/adr/](./adr/) · 运维手册：[docs/OPERATIONS_RUNBOOK.md](./OPERATIONS_RUNBOOK.md)
