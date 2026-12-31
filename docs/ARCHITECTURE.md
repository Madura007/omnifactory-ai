# OmniFactory AI 系统架构与工程规范

**Deep Engineering Architecture, Security Zones, Governance Engine & API Reference**

> 本文档面向架构师、研发团队、信息安全审计员与现场实施工程师，完整阐述 OmniFactory AI 如何以 **IT/OT 解耦、动态 SOT 治理、幂等事件总线、正反向批次追溯图、可审计 KPI 与受控 AI Mesh** 实现工业级可靠性。

---

## 1. 五层 IT/OT 解耦架构与网络安全分区 | Security Zones（蓝图 45–46）

工业现场的核心安全铁律：**上层 IT 故障、升级或 AI 推理异常，绝对不能影响底层 PLC 安全联锁与产线停机。**

```mermaid
flowchart TB
    subgraph Z1["1. 管理区 (Corporate IT Zone)"]
        BI["集团报表 / 财务总账 / 高管看板"]
        AI_EXT["外部受控 LLM 网关 (可选 BYOK)"]
    end

    subgraph Z2["2. 工业隔离区 (IDMZ - Industrial DMZ)"]
        API_GW["受控 API 网关 / 协议转换 / TLS 终止"]
        BUS_PROXY["消息代理与审计日志缓冲区"]
    end

    subgraph Z3["3. 生产应用区 (Manufacturing App Zone)"]
        APP["OmniFactory AI Core (16 系统矩阵 / SOT / 幂等总线 / AI Mesh)"]
        SQLITE[("持久化存储 (SQLite / WAL)")]
        APP --- SQLITE
    end

    subgraph Z4["4. 边缘采集区 (Edge Collection Zone)"]
        EDGE["工业网关 / OPC UA / Modbus / MQTT / 断网缓存"]
    end

    subgraph Z5["5. 控制区 (OT Control Zone)"]
        PLC["PLC / DCS / 机器人 / 安全联锁 (自主闭环)"]
    end

    subgraph Z6["6. 运维通道 (Bastion / Ops Channel)"]
        OPS["零信任堡垒机 / MFA 审计 / 仅按需临时授权"]
    end

    Z1 <-->|"防火墙白名单 / 禁直连 OT"| Z2
    Z2 <-->|"双向受控异步事件"| Z3
    Z3 <-->|"协议代理 / 只读遥测 + 受控指令队列"| Z4
    Z4 -.->|"只读采集优先 · 写操作需硬校验"| Z5
    Z6 -.->|"会话录屏 / 审批后临时放行"| Z2
    Z6 -.->|"会话录屏 / 审批后临时放行"| Z3
```

### 1.1 分区故障隔离保障

| 安全区域 | 典型组件 | 允许通信策略 | 故障隔离效果 |
| --- | --- | --- | --- |
| **管理区（Corporate IT）** | 外部财务、OA、BI、BYOK 模型网关 | 仅允许经 IDMZ 代理的 HTTPS/TLS 流量 | 外部网络中断或云模型超时时，厂内 Built-in 引擎继续自治 |
| **工业隔离区（IDMZ）** | API 网关、双向代理、消息中转、日志脱敏 | 严禁 IT 与 OT 直接跨区路由 | 阻断勒索软件与办公网广播风暴向车间扩散 |
| **生产应用区（App Zone）** | Express 服务、SOT 治理、事件总线、SQLite | 仅接收白名单业务请求与边缘网关上报 | 应用重启或 AI 推理高负载不影响边缘缓存队列 |
| **边缘采集区（Edge Zone）** | 工业网关、本地环形缓存、协议适配器 | 断网期间本地持久化，恢复后按 `eventId` 幂等补发 | 避免网络抖动造成现场节拍/报警数据丢失 |
| **控制区（Control Zone）** | PLC、DCS、安全继电器、硬联锁 | 独立物理/VLAN 网段，**绝不依赖 IT/AI 返回值做安全判断** | 即使上层全量宕机，设备仍能安全停机或按既定节拍运行 |
| **运维通道（Ops Channel）** | 堡垒机、MFA、只读诊断端口 | 默认关闭，需双人审批临时开启并全程录屏 | 杜绝供应商远程直连车间 PLC 的合规风险 |

---

## 2. 单一事实源（SOT）与边界治理引擎 | SOT Governance（蓝图 44）

当客户仅启用 16 个系统中的部分子集时，传统系统会出现责任真空或多头录入。`packages/shared/src/governance.ts` 中的 `evaluateGovernance(selectedSystems)` 动态计算 **10 大核心业务域** 的权威归属（`activeOwner`）、回退状态（`isFallback`）、接口链路状态（`active` / `fallback` / `inactive`）以及治理告警。

### 2.1 十大业务域与回退链矩阵

| 域 ID / 业务域 | 首选主系统（Primary Owner） | 回退链（Fallback Order） | 防多头维护边界规则 |
| --- | --- | --- | --- |
| `master_data` · **主数据编码** | `MDM` | `ERP` → `PLM` → `MANUAL` | 物料、客商、设备与组织编码必须单点生成并版本化分发，严禁各系统私自建码 |
| `bom_engineering` · **产品 BOM 与工程版本** | `PLM` | `ERP` → `MDM` → `MANUAL` | 图纸、工艺版本与 ECN 生效范围以 PLM 为源，未部署时由 ERP 维护量产 BOM |
| `sales_order` · **销售订单与履约** | `OMS` | `CRM` → `ERP` → `MANUAL` | 拆单分配与行级履约进度归属 OMS；未启用时由 CRM 或 ERP 承接承诺与跟踪 |
| `finite_scheduling` · **有限产能排程** | `APS` | `ERP` → `MES` → `MANUAL` | APS 负责多约束工序排程并冻结版本，未部署时退回 ERP 粗排或 MES 班组派工 |
| `procurement` · **采购与供应商承诺** | `SRM` | `ERP` → `SCM` → `MANUAL` | PO 协同、送货预约（ASN）与对账评分以 SRM 为准，缺失时退回 ERP 采购模块 |
| `shopfloor_execution` · **现场工单执行** | `MES` | `ERP` → `SCADA` → `MANUAL` | 工序派工、扫码投料与实绩报工以 MES 为唯一现场执行源 |
| `inventory_location` · **库位与批次库存** | `WMS` | `ERP` → `WCS` → `MANUAL` | 实物库位、条码与批次余额以 WMS 为准；ERP 仅保留汇总财务库存账 |
| `quality_release` · **质量判定与放行** | `QMS` | `LIMS` → `MES` → `ERP` → `MANUAL` | 批次能否放行/冻结仅由 QMS 裁决，LIMS 仅提供原始检测报告输入 |
| `equipment_asset` · **设备资产与点检** | `EAM` | `MES` → `SCADA` → `MANUAL` | 点检策略、维修履历与备件消耗以 EAM 为主源，维护窗口同步 APS |
| `transport_pod` · **运输与签收回单** | `TMS` | `WMS` → `OMS` → `ERP` → `MANUAL` | 运单配载、在途节点、电子签收量与运费结算以 TMS 为唯一事实源 |

### 2.2 自动依赖告警规则（Governance Warnings）

- 启用 `WCS` 但未启用 `WMS` → 发出告警：搬运设备缺少上级库位任务源，易导致账实脱节。
- 启用 `LIMS` 但未启用 `QMS` → 发出告警：实验室检测报告缺少统一放行与不合格闭环容器。
- 启用 `APS` 但未启用 `MES` → 发出告警：有限排程缺少现场实绩回传，容易变成静态计划。
- 启用系统数 `> 5` 但未启用 `MDM` → 发出建议告警：跨系统主数据需强化统一编码治理。

---

## 3. 集成模式与幂等事件总线 | Integration & Idempotent Event Bus（蓝图 55–56）

### 3.1 三种标准集成模式

| 模式标识 | 适用场景 | 典型示例 | 可靠性要求 |
| --- | --- | --- | --- |
| `sync_query` | 低延迟、无副作用的权威只读查询 | AI 推理查询可用库存、OMS 校验客户信用 | 超时快速失败 + 只读熔断 |
| `async_event` | 跨系统状态变更与解耦通知 | 完工报工过账、领料扣库存、质检放行通知 | 必填 `eventId` 幂等键 + 丢回执对账 |
| `batch_exchange` | 大体量周期对账与历史归档 | 日终库存快照核对、集团成本汇总交换 | 批次号 + 行数校验 + 差错隔离表 |

### 3.2 丢回执恢复与“库存最多扣减一次”状态机

在分布式工厂网络中，“消息已成功扣库但回执 ACK 丢失”是最隐蔽的重复过账诱因。OmniFactory AI 通过 `eventId` 唯一约束与显式核销流程杜绝重扣：

```mermaid
sequenceDiagram
    participant SRC as 源系统 (如 MES)
    participant BUS as 幂等事件总线
    participant TGT as 目标系统 (如 WMS/ERP)

    SRC->>BUS: 提交扣料事件 (eventId = EVT-2026-0001)
    BUS->>TGT: 执行事务扣库并持久化 eventId
    TGT-->>BUS: [网络抖动] ACK 回执丢失!
    Note over BUS: 状态标记为 DELIVERED_ACK_LOST
    SRC->>BUS: 超时重试同一 eventId = EVT-2026-0001
    BUS->>BUS: 命中 eventId 去重表 -> 阻断二次执行!
    BUS-->>SRC: 标记 DUPLICATE_BLOCKED (库存未重复扣减)
    SRC->>BUS: 触发丢回执对账 (Reconcile)
    BUS->>TGT: 查询目标端 eventId 处理结果
    TGT-->>BUS: 确认已记账 (仅扣减 1 次)
    BUS->>BUS: 更新状态为 RECONCILED 并写入审计日志
```

### 3.3 集成事件状态决策矩阵

| 事件状态（Status） | 含义 | 是否已执行扣减 | 推荐处置动作 |
| --- | --- | --- | --- |
| `PROCESSED` | 正常消费且收到目标端确认回执 | 是（恰好 1 次） | 正常归档，无需人工干预 |
| `DUPLICATE_BLOCKED` | 检测到重复 `eventId`，总线已拦截 | 否（沿用首次结果） | 审计保留，提示源系统停止无意义重试 |
| `DELIVERED_ACK_LOST` | 下游可能已处理但回执丢失，状态待确认 | **待核验** | **严禁人工直接重发新 `eventId`！** 必须先调用对账核销接口查询目标端状态 |
| `FAILED` | 目标端业务校验失败或硬拒绝（如库存不足、批次冻结） | 否（事务已回滚） | 修正业务原因后重新发起，保留原失败链路记录 |
| `RECONCILED` | 丢回执或异常事件经核销确认账实一致 | 是（确认仅 1 次） | 闭环留痕，纳入集成可靠性 KPI |

---

## 4. 正反向批次/序列号追溯图 | Batch/Serial Lineage Graph（蓝图 50）

```mermaid
flowchart LR
    RAW["原料批次 (Raw Batch)"]
    WO["生产工单 (Work Order)"]
    PROD["成品批次 (Prod Batch)"]
    SN["单件序列号 (Serial No)"]
    QC["质检报告 (Inspection / LIMS)"]
    SHIP["发运单 (Shipment / TMS)"]
    SO["客户订单 (Customer Order)"]

    RAW -->|"领料扣减"| WO
    WO -->|"报工产出"| PROD
    PROD -->|"赋码绑定"| SN
    PROD -->|"检验放行"| QC
    SN -->|"单件测试"| QC
    SN -->|"扫码出库"| SHIP
    PROD -->|"批次出库"| SHIP
    SHIP -->|"签收履约"| SO
```

- **正向追溯（Forward Recall）**：输入异常**原料批次**，沿图遍历所有关联工单、在制/成品批次、单件序列号、当前库位及已发运客户订单，快速生成围堵与召回清单。
- **反向追溯（Backward Root Cause）**：输入客诉**客户订单**或不良**序列号**，秒级回溯对应发货批次、质检报告（含 LIMS 原始结果）、生产工单操作人与上游原料批次。
- 图节点与边均源自实时 `system_records` 与跨系统事件关联键，避免手工维护静态报表。

---

## 5. KPI 计算与下钻可审计性 | KPI Auditability（蓝图 58）

管理看板失真最常见的两大问题：**把“未采集/未更新”当成 `0` 展示**，以及 **公式悄然变更导致环比不可比**。OmniFactory AI 实施三条硬约束：

1. **三态数值语义（Null vs Zero）**：
   - `status = 'no_data'` / `value = null`：明确显示“未更新 / 无源数据”（如未启用 `QMS` 或今日尚未同步），**绝不渲染为 `0%` 或 `0`**。
   - `status = 'ok'` / `value = 0`：表示数据源在线且真实业务发生额确为零（如今日零客诉、零超期工单）。
2. **公式版本化（Formula Versioning）**：每项 KPI 返回 `formula` 文本描述与 `formulaVersion`（例如 `v1.2`），确保月度/季度对比具备口径可追溯性。
3. **源单据下钻（Source Record Linking）**：KPI 结果附带关联的 `sourceRecords`（系统代码 + 单据号 + 状态），高管点击任意指标即可核验支撑明细。

---

## 6. 动态跨系统 AI Mesh | Scoped Cross-System AI Mesh

AI Mesh 不是外挂聊天框，而是受架构治理约束的编排中枢：

1. **作用域严格受限（Scoped Tool Registry）**：每次推理仅注入当前租户 `activeSystems` 允许的工具集；未启用的系统不会暴露写工具，避免产生“幻觉指令”。
2. **SOT 感知路由（SOT-Aware Fallback Routing）**：查询某业务域时自动读取 `evaluateGovernance` 得到的 `activeOwner`（例如未启 `WMS` 时自动查 `ERP` 库存），并在回答中显式告知用户当前数据源归属。
3. **双推理引擎无缝切换（Dual Engine）**：
   - `builtin`（默认零配置）：内置 **Live-Data Reasoning Engine**，直接读取 SQLite 实时单据、BOM/ECN 版本、50/20 供货承诺、产能负荷与异常事件，完成确定性瓶颈诊断与方案推演。
   - `openai_compatible`（BYOK）：配置 `OPENAI_BASE_URL`、`OPENAI_API_KEY`、`OPENAI_MODEL` 后启用真实大模型 Function Calling，同时在缺失/失败时优雅回退并记录原因。
4. **人工确认事务型动作卡（Human-in-the-Loop Action Cards）**：AI 对所有有副作用的写操作（如重排工单、拆分交期、触发丢回执核销、冻结异常批次）**仅生成结构化 Action Card**，必须经用户点击确认（Confirm/Approve）后，才通过幂等事件总线提交执行并写入审计历史。

---

## 7. REST API 参考表 | REST API Reference

服务默认运行于 `http://localhost:3001`，全部接口均返回 JSON。另提供 `GET /api/health` 作为轻量健康探针。

### 7.1 Workspace 与治理配置（`/api/workspace*`）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/workspace` | 获取当前租户配置、启用系统列表、16 系统目录、9 大预设与实时治理报告（亦用作 Docker 健康检查） |
| `PUT` | `/api/workspace` | 更新租户配置（如 `companyName`、`selectedSystems`）并重算 SOT、链路、告警与商业报价 |
| `POST` | `/api/workspace/preset` | Body `{ "presetId": "..." }` — 一键应用指定生产模式或成熟度阶段预设（如 `MTO`, `PROCESS_BATCH`, `STAGE_PILOT`, `FULL_SUITE`） |
| `GET` | `/api/workspace/governance` | 获取当前启用组合的完整治理报告（SOT 10 域归属、集成链路、告警、防重账规则与报价） |

### 7.2 16 子系统业务单据（`/api/systems*`）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/systems` | 获取 16 系统定义及当前单据统计概览（`recordCount`） |
| `GET` | `/api/systems/:code/records` | 查询指定子系统的业务单据列表（支持状态/关键字筛选） |
| `POST` | `/api/systems/:code/records` | 新增一条业务单据 |
| `PATCH` | `/api/systems/:code/records/:id` | 局部更新单据字段与载荷 |
| `POST` | `/api/systems/:code/records/:id/advance` | 推进业务单据工作流步骤（`stepIndex` / `status`）并联动相关状态 |
| `DELETE` | `/api/systems/:code/records/:id` | 删除指定业务单据 |

### 7.3 集成事件总线、对账与追溯（`/api/integration*`）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/integration/events` | 查询跨系统集成事件日志与状态分布 |
| `POST` | `/api/integration/events/emit` | 发送跨系统事件（内置 `eventId` 幂等去重，重复提交返回 `DUPLICATE_BLOCKED`） |
| `POST` | `/api/integration/events/:eventId/reconcile` | 对 `DELIVERED_ACK_LOST` 或异常事件执行对账核销，确保库存最多扣减一次 |
| `POST` | `/api/integration/simulate-lost-ack` | 模拟一次“已执行扣库但回执 ACK 丢失”事件，用于验证防重账与核销闭环 |
| `GET` | `/api/integration/trace?q=...` | 正反向批次/序列号追溯图查询（如 `q=RM-CTRL-202604A`，返回多跳节点与边） |

### 7.4 分析、可审计 KPI 与蓝图导出（`/api/analytics*`）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/analytics/kpis` | 获取 6 项核心可审计 KPI 列表（区分未更新 `null` 与零值 `0`，含公式版本） |
| `GET` | `/api/analytics/kpis/:id/drilldown` | 下钻指定 KPI，返回完整计算公式版本与支撑源单据清单 |
| `GET` | `/api/analytics/blueprint-export?format=md\|json` | 导出当前租户组合的商业蓝图与报价方案（支持 Markdown / JSON） |

### 7.5 跨系统 AI Mesh 与动作卡（`/api/ai*`）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/ai/capabilities` | 查看当前 AI 引擎能力、按 `activeSystems` 动态裁剪的工具集、SOT 路由与 LLM 状态 |
| `GET` | `/api/ai/settings` | 读取租户 AI 引擎设置（`apiKey` 脱敏返回） |
| `PUT` | `/api/ai/settings` | 更新租户 AI 引擎配置（`builtin` 或 `openai_compatible` BYOK 参数） |
| `GET` | `/api/ai/history` | 获取历史对话消息、`reasoningSteps` 与动作卡状态 |
| `DELETE` | `/api/ai/history` | 清空当前租户 AI 对话历史 |
| `POST` | `/api/ai/chat` | 发送自然语言问题（如“100台设备月底怎么交付？”），返回实时推理步骤、结论与建议 `actionCards` |
| `POST` | `/api/ai/system-copilot` | 在单一子系统工作台内调用专属 AI 技能进行定向诊断与动作建议 |
| `POST` | `/api/ai/actions/execute` | 人工审批后在 SQLite 事务中执行指定动作卡（联动发射幂等 `IntegrationEvent`） |

---

> 返回总览：[README.md](./README.md) · 商业蓝图：[docs/COMMERCIAL_BLUEPRINT.md](./COMMERCIAL_BLUEPRINT.md)
