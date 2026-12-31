# OmniFactory AI 运维手册 | Operations Runbook

> 适用范围：单客户、单工厂、私有化单主机部署（Docker Compose + Nginx + `api` / `worker` / `scheduler` + SQLite WAL）。
> 核心目标：**可恢复的单机**（月度可用率目标 ≥99.5% 不含计划维护、实测 **RPO ≤15 分钟**、**RTO ≤60 分钟**）。

---

## 1. 部署拓扑 | Deployment Topology

```text
用户浏览器 ──► Nginx (:8080 / TLS :443)
                 ├── /assets/*        ──► 静态资源（长缓存，保留 N-2 版本目录）
                 ├── /                ──► index.html（no-cache）
                 └── /api/*           ──► internal net ──► api:3001
                                                            ├── worker (Outbox/重试/死信/对账)
                                                            ├── scheduler (定期快照/巡检/清理)
                                                            └── /app/packages/server/data (omnifactory_data 卷)
```

- 仅 `nginx` 对宿主暴露端口 `${HTTP_PORT:-8080}`；`api`、`worker`、`scheduler` 均在 `internal` Docker 网络内，**禁止直接暴露 3001**。
- 所有应用容器启用：`read_only: true`、`tmpfs: ["/tmp"]`、`cap_drop: ["ALL"]`、`security_opt: ["no-new-privileges:true"]`、`init: true`、`stop_grace_period: 35s`、`mem_limit`/`cpus`、日志轮转（`10m × 5`）、`TZ=Asia/Shanghai`。

---

## 2. 环境变量与密钥生成 | Environment & Secrets

从 `.env.example` 创建 `.env`（**严禁提交 `.env` 至 Git**），生产模式必须满足以下配置：

```bash
# 生成强随机密钥（Linux/macOS 或 Windows Git Bash）
openssl rand -hex 32   # 用于 SESSION_SECRET
openssl rand -hex 32   # 用于 ENCRYPTION_KEY
openssl rand -hex 32   # 用于 BACKUP_ENCRYPTION_KEY
openssl rand -hex 24   # 用于 METRICS_TOKEN
```

| 关键配置 | 生产要求 |
| --- | --- |
| `APP_MODE` | 必须设为 `production`（关闭种子数据、演示剧本与自动 BYOK） |
| `NODE_ENV` | `production` |
| `CORS_ORIGIN` | 设为精确的客户 HTTPS 域名（如 `https://mes.plant.local`），严禁 `*` |
| `SESSION_SECRET` | ≥32 字节强随机 |
| `ENCRYPTION_KEY` | ≥32 字节强随机（用于信封加密敏感设置） |
| `FEATURE_BYOK_ENABLED` | **默认 `false`**；仅客户书面批准出网与域名白名单后开启 |
| `FEATURE_OUTBOUND_POSTING` | 联调验收通过前保持 `false`；上线后按开关灰度开启 |
| `BACKUP_ENCRYPTION_KEY` | 独立备份加密密钥，须在密码库/离线介质单独保管 |

---

## 3. 标准发布顺序 | Release Sequence

1. **发布前检查**：确认当前发布镜像 tag（语义版本 + 短 sha，禁 `latest`）、记录上一版镜像 digest（保留 N-3）。
2. **强制备份**：执行一次在线一致性快照并记录 manifest 路径。
3. **独立迁移**：在启动新版本前运行 `npm run migrate`（两阶段扩展迁移；库版本高于代码时拒绝启动）。
4. **滚动切换**：`docker compose up -d --no-deps api worker scheduler nginx`。
5. **冒烟验证**：运行 `node scripts/smoke-test.mjs --url http://127.0.0.1:8080 --username <admin> --password <pwd>`。
6. **观察期**：盯盘 30 分钟（5xx、P95、Outbox 积压、内存与日志错误）。

---

## 4. 备份与恢复演练 | Backup & Restore Drill（RPO ≤15m / RTO ≤60m）

### 4.1 备份策略

- **高频快照**：每 15 分钟一次 `VACUUM INTO` 一致性快照（由 `scheduler` 或宿主 cron 调用）。
- **每日全量与离线副本**：每日低峰执行一次加密备份并同步至独立备份磁盘/NAS/离线介质。
- **保留周期**：日保留 7 天、周保留 4 周、月保留 3 月；发布前必打恢复点。
- **铁律**：**绝对禁止在运行期用 `cp` 直接拷贝 WAL 模式下的 `.db` 文件！**

```bash
# 执行加密一致性备份并自动按 7 天清理
node scripts/backup-db.mjs \
  --db /app/packages/server/data/omnifactory.db \
  --out /backups \
  --key "$BACKUP_ENCRYPTION_KEY" \
  --retain-days 7
```

### 4.2 恢复演练步骤（目标 RTO ≤60 分钟）

```bash
# 1. 停止应用写入（防止脑裂与脏写）
docker compose stop api worker scheduler

# 2. 在独立目录或目标路径执行解密 + SHA-256 + integrity_check + 行数比对
node scripts/restore-db.mjs \
  --backup /backups/omnifactory-20261231-180000.db.enc \
  --manifest /backups/omnifactory-20261231-180000.db.manifest.json \
  --target /app/packages/server/data/omnifactory.db \
  --key "$BACKUP_ENCRYPTION_KEY"

# 3. 启动服务并执行冒烟验证
docker compose start api worker scheduler
node scripts/smoke-test.mjs --url http://127.0.0.1:8080
```

演练完成后须将**恢复耗时、manifest 校验结果、逐表行数核对结果与演练签字人**记录归档。

---

## 5. 四类回滚预案 | 4 Rollback Playbooks

| 回滚类别 | 触发阈值 / 场景 | 决策人 | 目标耗时 | 操作要点 |
| --- | --- | --- | --- | --- |
| **1. 应用 / 配置回滚** | 5xx >1% 持续 5m、启动崩溃、关键功能回归 | 发布负责人 / 值班 | ≤15 分钟（静态 ≤5m） | 保留现场日志/镜像 → 将 Compose 镜像 tag 切回 N-1 digest 与上一 `.env` 快照 → 重启服务 → 运行 `smoke-test.mjs`。因采用“扩展→清理”两阶段迁移，旧版可直接读新 schema。 |
| **2. 数据 / 迁移回滚** | 数据误改、批量导入污染、迁移损坏 | 客户 IT + 交付负责人 | ≤60 分钟 | **优先精准修复**（依审计日志导出清单 → 副本验证 → 受控修复 → 对账）；若需整体还原，严格执行 4.2 停机恢复步骤，并由客户签认丢失时间窗与手工补录清单。**严禁不停机换库或删改审计表！** |
| **3. 集成 / 红冲回滚** | 下游异常、重复/错误过账风险、死信激增 | 财务/PMC + 运维 | ≤10 分钟暂停 | 关闭 `FEATURE_OUTBOUND_POSTING` 暂停出站投递（本地记账暂存待补发）→ 逐条对账死信 → 沿用原 `eventId` 重放；**已入账下游的错误凭证严禁新 `eventId` 重发，必须走红冲/反向凭证流程**。 |
| **4. AI / BYOK 一键降级** | LLM 超时/429 >20% 持续 10m、成本突增、疑似提示注入或数据外发 | 值班 / 安全负责人 | ≤1 分钟（开关 30s 生效） | 立即将 `FEATURE_BYOK_ENABLED` 设为 `false`（管理员后台或 `.env` 热更新）→ 系统 100% 自动回退 `builtin` 确定性引擎，核心业务读写零中断。 |

---

## 6. 告警阈值与升级矩阵 | Alerts & Escalation

| 级别 | 触发条件 | 响应时限 | 通知与升级 |
| --- | --- | --- | --- |
| **P1（紧急）** | 外部探针连续 3 次失败（`health/ready` 503）、备份失败、磁盘可用 `<15%`、TLS 证书 `<7 天`、死信/Outbox 持续积压超阈值、疑似密钥泄露 | **≤5 分钟**响应 | 电话/短信直达值班工程师 → 15 分钟未响应升级交付负责人与客户 IT 经理 |
| **P2（严重）** | 5xx `>1%` 持续 5m、API P95 `>800ms` 持续 5m、LLM 失败 `>20%` 持续 10m、连续登录爆破/大量 429、`SQLITE_BUSY` 频发 | **≤30 分钟**响应 | 企业微信/钉钉/邮件群告警 → 2 小时未收敛升级二线架构师 |
| **P3（常规）** | 日常对账巡检摘要、KPI 新鲜度提示、LLM 日配额达 80%、备份成功报告 | 工作日日报 | 内部运维邮件/看板 |

---

## 7. 每日一致性巡检清单 | Daily Consistency Checklist

每日早上由 `scheduler` 或值班人员核查（并记录结果）：

1. **探针与资源**：`GET /api/health/live` 与 `GET /api/health/ready` 均为 200；宿主磁盘可用空间 `≥15%`、内存无持续爬升。
2. **备份健康**：最近一次备份成功时间距今 `≤20 分钟`（或符合客户计划窗口），manifest SHA-256 校验通过，每日离线副本已同步。
3. **Outbox 与死信**：检查 `DEAD_LETTER` 数量为 0，最老 `PENDING`/`RETRY_SCHEDULED` 年龄 `<15 分钟`。
4. **审计完整性**：检查当日写操作均存在对应 `audit_logs` 记录，无篡改/删除告警。
5. **生产纯净度**：确认 `APP_MODE=production` 且库中 `is_demo = 1` 记录数为 `0`。
6. **AI 与安全**：检查 `degraded` 比例、日配额余量、异常 `401`/`403`/`429` 峰值与登录锁定账号。

---

## 8. 常见故障排查速查 | Troubleshooting

- **`/api/health/ready` 返回 503**：检查 `omnifactory_data` 卷权限（容器非 root `node` 用户 UID 1000 须可写）、磁盘是否满、以及库 `schema_migrations` 版本是否高于当前代码版本。
- **频繁 `403 CSRF_INVALID`**：确认前端通过同源 Nginx 访问且未混用 HTTP/HTTPS 导致 `Secure` Cookie 丢失；检查 `CORS_ORIGIN` 是否精确匹配。
- **`SQLITE_BUSY`**：检查是否同时误启了多个 `api` 或 `worker` 实例挂载同一 SQLite 卷；确认 `busy_timeout` 已生效；若业务并发持续超标，按 [ADR-002](./adr/002-sqlite-wal-and-pg-triggers.md) 启动 PostgreSQL 迁移评估。
- **Outbox 积压**：先确认 `FEATURE_OUTBOUND_POSTING=true` 与下游 ERP/WMS 网络连通性；查看 `worker` 日志中的 `requestId` 与 `lastError`；切勿手工直接修改数据库删任务。
- **BYOK 拒绝保存或报错**：检查 `FEATURE_BYOK_ENABLED` 是否开启、`baseUrl` 是否为 `https://` 且命中 `LLM_ALLOWED_HOSTS` 白名单、DNS 是否解析至内网/元数据 IP。

---

> 返回总览：[README.md](../README.md) · 架构文档：[ARCHITECTURE.md](./ARCHITECTURE.md) · OpenAPI：[OPENAPI.yaml](./OPENAPI.yaml)
