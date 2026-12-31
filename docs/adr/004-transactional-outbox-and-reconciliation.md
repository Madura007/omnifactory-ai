# ADR-004: 事务性 Outbox、真实 HTTP 适配器与凭证对账

- **状态**: 已采纳（Accepted）
- **日期**: 2026-12-31
- **关联工作项**: F-06、P-03、P-04、R-04

## 背景

原型阶段的事件总线在同一个 HTTP 函数内直接把事件标记为 `PROCESSED` 并合成凭证号，既没有与业务单据处于同一事务，也没有投递到任何真实下游；`reconcile` 仅读取本地表，`simulateLostAck` 依赖入参。这种设计不能用于生产过账承诺。

## 决策

1. **先写库、后投递（Transactional Outbox）**：所有会触发跨系统过账的写操作必须在 `BEGIN IMMEDIATE ... COMMIT` **同一事务**内完成：
   - 校验并更新 `system_records`（含 `rowVersion` 乐观锁）；
   - 写入 `integration_events`（携带唯一 `(tenant_id, event_id)` 幂等键）；
   - 写入 `outbox_jobs`（初始状态 `PENDING`）；
   - 写入仅追加 `audit_logs`。
2. **独立 `worker` 进程投递**：`worker` 轮询/抢占 `PENDING` 与到期的 `RETRY_SCHEDULED` 任务，通过 **HTTP 适配器接口**向客户既有 ERP/WMS 发送请求（携带 `Idempotency-Key: <eventId>`）。
3. **退避重试与死信**：网络超时、5xx 或 ACK 丢失时按指数退避重试（`attemptCount < maxAttempts`）；超限后进入 `DEAD_LETTER` 并触发 P1/P2 告警。支持功能开关 `FEATURE_OUTBOUND_POSTING` 一键暂停/恢复。
4. **真实对账（禁止盲目新 `eventId` 重发）**：发生 `DELIVERED_ACK_LOST` 或死信重放前，必须调用目标端查询接口校验该 `eventId` 是否已记账；已记账则回填真实 `remoteVoucherNo` 并置为 `RECONCILED`；已入账业务错误只能走**红冲/反向凭证**。
5. **范围边界**：首版聚焦 **1 个真实入站只读接口 + 1 个真实出站过账接口**；全量 16 系统适配器矩阵与 Kafka/RabbitMQ 消息中间件列为 **P2**。

## 影响与权衡

- **收益**：彻底消除“单据已改、事件未发”的撕裂窗口；无需引入额外 Kafka 集群即可实现可靠投递。
- **代价**：最终一致性存在秒级异步延迟，前端需清晰呈现 `PENDING` / `DELIVERED` / `DEAD_LETTER` 状态。
- **否决方案**：同步 HTTP 调用下游过账（下游抖动拖死本地事务）；引入 Kafka（当前 ≤5 万条/日量级过度复杂）。
