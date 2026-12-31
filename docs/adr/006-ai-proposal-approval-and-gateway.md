# ADR-006: 服务端 AI 动作提案审批与 SSRF 防护 AI 网关

- **状态**: 已采纳（Accepted）
- **日期**: 2026-12-31
- **关联工作项**: F-04、P-02、P-04、S-03、S-05、R-04

## 背景

原型中 `/api/ai/actions/execute` 直接接受客户端提交的任意 JSON 载荷，缺乏审批留痕、幂等键与作用域校验；`findTargetRecord` 在条件为空时会回退修改该系统第一条记录；`ai_settings` 明文保存 BYOK `apiKey` 且 `baseUrl` 可指向任意地址（存在 SSRF 与数据外发风险）；同步 15s × 5 轮 LLM 调用可能长时间阻塞连接。

## 决策

1. **单一 Agent + 确定性引擎默认**：`APP_MODE=production` 下默认使用去硬编码的内置确定性实时数据推理引擎（`builtin`），不依赖外部网络；否决首版引入多 Agent 协同作为可信方案。
2. **服务端动作提案与审批流（Action Proposals）**：
   - 模型/推理引擎只产出**建议**，由服务端按确定性模板签发持久化 `ActionProposal`（含唯一 `id`、`payloadHash`、`targetSystem`、`riskLevel`、`expiresAt`）。
   - 状态机：`PENDING_APPROVAL` → `APPROVED` / `REJECTED` / `EXPIRED` → `EXECUTING` → `EXECUTED` / `FAILED`。
   - **风险分级审批**：`low` / `medium` 单人审批；`high` 强制**双人控制**（审批人不得与发起人相同）。
   - **强校验执行**：校验提案状态、未过期、`activeSystems`、`payloadHash` 与目标记录存在性，**彻底禁止空条件回退修改首条记录**；同提案重放按幂等键返回首次结果，事务内写单据 + Outbox + 仅追加审计。
3. **BYOK 默认关闭 + SSRF 防护 AI 网关**：
   - 受 `FEATURE_BYOK_ENABLED` 功能开关控制，生产模式**默认关闭**。
   - API Key 经 `ENCRYPTION_KEY` 信封加密或仅通过环境变量注入，接口响应永不回显明文或可逆掩码（仅返回 `hasApiKey: boolean`）。
   - 出网必须满足：**HTTPS**、域名命中 `LLM_ALLOWED_HOSTS` 白名单、DNS 解析后拒绝环回/私网/链路本地/云元数据 IP（防 DNS 重绑定）。
   - **预算与熔断**：首版同步调用总超时预算 ≤20 秒、最多 3 轮工具调用、并发上限、熔断与 `LLM_DAILY_QUOTA` 日配额；失败/超时/配额耗尽立即降级 `builtin` 并显式返回 `degraded: true` 与 `degradeReason`。
4. **后续演进（P1）**：完整异步 AI 任务表 + 轮询/取消/SSE 列为 P1。

## 影响与权衡

- **收益**：从架构根源阻断伪造/重放动作卡、误改首条记录、密钥泄露、SSRF 与外部模型抖动拖垮系统。
- **代价**：人工操作增加一次服务端提案审批请求，但换取了生产级可追责性与零副作用保证。
- **否决方案**：让前端直接回传 LLM 生成的 JSON 执行动作；用前端按钮置灰或缓存响应代替幂等键。
