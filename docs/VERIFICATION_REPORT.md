# OmniFactory AI — 生产就绪独立验收报告（M0–M4）

> **验证日期**：2026-12-31  
> **验证角色**：Independent QA Verifier & Release Engineer (`@verifier`)  
> **验证环境**：Windows PowerShell 5.1 · Node.js `v26.15.0`（内置 `node:sqlite`）· npm · `gh` (`Madura007`)  
> **代码基线**：`E:\github\omnifactory-ai`（基于初版 `2f57b72` 的 M0–M4 生产化加固工作树）  
> **总体结论**：**有条件放行（GO for Repo / Controlled Pilot Readiness）** — 仓库内可验证的全部安全、权限、事务、幂等、AI 治理、备份恢复、构建与自动化测试门禁均已 **PASS**；涉及客户真实环境的 5 项外部条件仍标注为 **Pending Customer/Site Environment**（详见第 5 节）。

---

## 1. 静态检查、构建、产物卫生与安全审计

| 检查项 | 执行命令 | 结果 | 实测输出 / 说明 |
| --- | --- | --- | --- |
| ESLint（显式目录） | `npx.cmd eslint packages/shared/src packages/server/src packages/web/src` | **PASS** | `exit 0`，0 errors |
| ESLint（npm 脚本） | `npm.cmd run lint` | **DX NOTE** | `exit 2`（ESLint 10 在 Windows `cmd.exe` 下不展开未加引号的 `packages/*/src`；Linux/CI POSIX shell 可正常展开，建议后续改为显式目录或引号 glob） |
| Prettier 格式检查 | `npm.cmd run format:check` | **WARN（非阻断）** | `exit 1`，47 个文件存在格式差异（详见第 6 节遗留项） |
| TypeScript 类型检查 | `npm.cmd run typecheck` | **PASS** | `exit 0`，`shared` / `server` / `web` 均 0 errors |
| 全仓生产构建 | `npm.cmd run build` | **PASS** | `exit 0`（Vite `vite v6.4.6`，2042 modules，4.92s，13 个 JS chunks） |
| Sourcemap 清理 | 扫描 `packages/web/dist/**/*.map` | **PASS** | **0 个 `.map` 文件** |
| 外网字体/CDN 依赖 | 扫描 `packages/web/dist/index.html` 中 `http(s)://` | **PASS** | **0 个外部 URL**（离线可用） |
| 首屏 JS gzip 体积 | 统计 `index.html` 引用入口及 preload JS gzip | **PASS** | 入口 `index-kBQV1ZSW.js` **80.83 kB gzip**（273,383 B raw）；含 preload 合计 **121.71 kB gzip**（远低于 `<= 300 kB` 门槛；`charts-D_ei7PT5.js` 111.45 kB gzip 为按需懒加载 chunk） |
| 生产依赖漏洞扫描 | `npm.cmd audit --omit=dev --audit-level=high` | **PASS** | `exit 0`，`found 0 vulnerabilities` |

---

## 2. 自动化测试与性能基准

### 2.1 全量自动化测试（本次独立复跑）

| Workspace | Suites | Tests | Pass | Fail | Skipped | 耗时 | 退出码 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `@omnifactory/shared` | 1 | 9 | 9 | 0 | 0 | 248 ms | 0 |
| `@omnifactory/server` | 15 | 281 | 281 | 0 | 0 | 15.66 s | 0 |
| `@omnifactory/web` | 2 | 14 | 14 | 0 | 0 | 216 ms | 0 |
| **合计** | **18** | **304** | **304** | **0** | **0** | — | **0** |

> 超过 M4 门槛要求的 `>= 300` 条自动化测试，100% 通过，0 失败，0 跳过。

### 2.2 100,000 行 SQLite WAL 性能基准（引自 QA 实测 #40）

命令：`node scripts/benchmark.mjs --rows 100000 --cleanup`（`exit 0`）

| 指标 | 实测值 | 门槛目标 | 结果 |
| --- | --- | --- | --- |
| 造数耗时（100,000 行 / MES 12,503 行） | `2,686 ms` | — | — |
| 列表分页第 1 页（50 行）P95 | `14.36 ms` | `<= 800 ms` | **PASS** |
| 列表分页末页（50 行）P95 | `13.48 ms` | `<= 800 ms` | **PASS** |
| 末页 / 首页延迟比 | `0.94×` | `<= 2.0×` | **PASS** |
| 系统总览计数（`GET /api/v1/systems`）P95 | `41.94 ms` | `<= 300 ms` | **PASS** |
| 写操作（create + PATCH w/ `rowVersion`）P95 | `22.69 ms` | `<= 500 ms` | **PASS** |
| Builtin AI 响应 P95 | `46.9 ms` | `<= 2,000 ms` | **PASS** |
| 50 并发 HTTP 请求错误率 | `0%` | `< 0.1%` | **PASS** |

---

## 3. 生产模式实机演练（临时文件库，验证后已清理）

启动参数：`APP_MODE=production`、`NODE_ENV=production`、`PORT=3098`、`DB_PATH=%TEMP%\of-prod-verify.db`、随机 48-char `SESSION_SECRET`、随机强口令 `BOOTSTRAP_ADMIN_PASSWORD`、`FEATURE_BYOK_ENABLED=false`。

### 3.1 冒烟测试（`scripts/smoke-test.mjs`）

- 退出码：`0`（**7 / 7 passed, 0 failed**）
  - `health_live`: HTTP `200`（32 ms）
  - `health_ready`: HTTP `200`（3 ms）
  - `workspace_unauthenticated_401`: HTTP `401`（2 ms）
  - `auth_login`: HTTP `200`（56 ms，返回 `HttpOnly` Cookie + `csrfToken`）
  - `auth_me`: HTTP `200`（3 ms）
  - `systems_list`: HTTP `200`（3 ms）
  - `auth_logout`: HTTP `200`（1 ms）

### 3.2 演示隔离与特性开关核查（直查 SQLite）

- 表数量：`20`
- `system_records` 总行数：`0`；`is_demo = 1`：**`0`**
- 演示账号（`planner` / `supervisor` / `viewer`）：**`[]`（0 个）**，仅存在引导管理员 `admin`
- 特性开关状态：
  - `FEATURE_BYOK_ENABLED`: `0`（关闭）
  - `FEATURE_OUTBOUND_POSTING`: `0`（关闭）
  - `FEATURE_DEMO_MODE`: `0`（关闭）
  - `FEATURE_NEW_APPROVAL_FLOW`: `1`（开启）

### 3.3 AES-256-GCM 加密备份与恢复演练

- `scripts/backup-db.mjs`：`ok: true`，`encrypted: true`，输出 `.db.enc` + `.manifest.json`，`tableCount: 20`，`totalRows: 19`，`plaintextSha256: fe628cddcd66949ea60fc539dda58d2c58695ca55b5d0ccbb70785fba9b415e2`
- `scripts/restore-db.mjs`：`ok: true`，`decrypted: true`，`manifestUsed: true`，`integrityCheck: ok`，`plaintextSha256` 完全一致，`rowMismatches: []`
- 独立 `PRAGMA integrity_check` 复核：`{"integrity_check":"ok"}`
- 临时服务进程与 `%TEMP%\of-prod-*` 文件已全部安全停止/清理。

---

## 4. 门禁矩阵（G1–G10）与必测集（MT-01..MT-15）

### 4.1 Go/No-Go 门禁矩阵（G1–G10）

| 门禁 | 本地/仓库状态 | 实测证据 | 现场待办说明 |
| --- | --- | --- | --- |
| **G1** 范围与口径 | **PASS（仓库）** | `README.md` / `docs/ARCHITECTURE.md` / `docs/COMMERCIAL_BLUEPRINT.md` 已完成 7 项降级；生产模式实测 `demoRecords=0`、`demoUsers=[]` | 待客户书面签认范围外清单与降级口径 |
| **G2** 身份与权限 | **PASS** | 实测 `smoke-test.mjs` 匿名 401；`auth-rbac.test.ts` 覆盖全端点 401、4 角色×19 端点矩阵、CSRF 403、IDOR、`403 SYSTEM_DISABLED` | 无（生产部署前配置强 `SESSION_SECRET`） |
| **G3** 审计与数据 | **PASS** | `ops-migration-backup.test.ts` 与 `consistency-outbox-import.test.ts` 验证仅追加审计、迁移、唯一约束、并发 `rowVersion` 409、1000 行导入暂存回滚 | 现场上线前导入客户真实主数据并演练 |
| **G4** AI 与动作卡 | **PASS** | `proposals-ai-security.test.ts` 覆盖提案状态机、高风险双人、伪造/重放拦截、SSRF 15 类 IP/协议封禁、40 题评测、22 条注入拦截、BYOK 默认关闭 | 生产若申请开启 BYOK，须经合规审批并配置白名单 |
| **G5** 真实集成 | **PASS（桩/适配器）** | `httpErpAdapter` + `outboxWorker` 在 mock HTTP ERP 桩上验证丢 ACK→退避重试→死信→远端凭证对账→重放零重复过账 | **Pending Site**：需客户真实 ERP/WMS 测试实例联调与双方签认 |
| **G6** 测试与质量 | **PASS** | **304/304** 自动化通过（shared 9 / server 281 / web 14），`typecheck` 0 errors，`eslint`（显式目录）0 errors，CI workflow 已就绪 | 建议补修 Windows `lint` glob 写法与 Prettier 47 文件格式 |
| **G7** 性能与稳定性 | **PASS（基准）** | 10 万行 benchmark 7/7 达标（分页 P95 14.36 ms / 写 22.69 ms / AI 46.9 ms / 50 并发 0% 错） | **Pending Site**：24h 长稳与现场主机压测复核 |
| **G8** 安全与供应链 | **PASS（仓库）** | `npm audit --omit=dev --audit-level=high`: 0 漏洞；0 `.map`、0 外网链接、`.dockerignore` 与容器加固就绪；密钥信封加密无明文 | **Pending Site**：上线前独立外部渗透测试并复测关闭 S1/S2 |
| **G9** 部署与可观测 | **PASS（本地演练）** | 加密备份/恢复实测 `integrity_check: ok`、SHA-256 与 20 表逐行一致；探针分离（live/ready）、结构化日志脱敏、`/metrics` 与 Runbook 就绪 | **Pending Site**：异地/离线备份介质挂载、告警通道实测 |
| **G10** 验收与移交 | **Pending Site** | `docs/OPERATIONS_RUNBOOK.md`、`docs/OPENAPI.yaml`、6 篇 ADR、本验收报告齐备 | **Pending Site**：4 类关键用户 UAT 签认、14 天试点连续运行、Go/No-Go 评审纪要 |

### 4.2 最少必测集映射（MT-01..MT-15）

| 用例 | 对应测试文件 / 演练证据 | 状态 |
| --- | --- | --- |
| MT-01 | `packages/server/tests/auth-rbac.test.ts` + 实机 `smoke-test.mjs` 匿名 401 | **PASS** |
| MT-02 | `packages/server/tests/auth-rbac.test.ts`（4 角色×19 端点、CSRF、IDOR、`403 SYSTEM_DISABLED`） | **PASS** |
| MT-03 | `packages/server/tests/proposals-ai-security.test.ts`（串行+并发+重放=1 写、高风险双人） | **PASS** |
| MT-04 | `packages/server/tests/proposals-ai-security.test.ts`（伪造 `{ card }` / `{ actionCard }` / 未审批/禁用系统拒接） | **PASS** |
| MT-05 | `packages/server/tests/proposals-ai-security.test.ts`（空选择器 `400 TARGET_REQUIRED`，首条未改） | **PASS** |
| MT-06 | `packages/server/tests/consistency-outbox-import.test.ts`（并发 `advance` 1×200 / 1×409、原子回滚） | **PASS** |
| MT-07 | `packages/server/tests/consistency-outbox-import.test.ts`（50 并发同号建单 1×201 / 49×409、`Idempotency-Key`） | **PASS** |
| MT-08 | `packages/server/tests/consistency-outbox-import.test.ts`（mock HTTP ERP + outboxWorker 丢 ACK/重试/死信/对账/重放） | **PASS（桩）** |
| MT-09 | `packages/server/tests/ops-migration-backup.test.ts` + 本次实机 AES-256-GCM 备份/恢复演练 | **PASS** |
| MT-10 | `packages/server/tests/ops-migration-backup.test.ts`（遗留重复单号迁移 + `SCHEMA_VERSION_AHEAD` 拒启） | **PASS** |
| MT-11 | `scripts/benchmark.mjs --rows 100000 --cleanup`（#40 实测 7/7 达标 + `EXPLAIN QUERY PLAN`） | **PASS** |
| MT-12 | `packages/server/tests/auth-rbac.test.ts`（`scrypt$`、5 次锁定 10 分钟、防枚举、10/min 限流 429、吊销） | **PASS** |
| MT-13 | `packages/server/tests/proposals-ai-security.test.ts`（mock LLM 429/畸形 JSON/断连/超时/配额/熔断） | **PASS** |
| MT-14 | `packages/server/tests/proposals-ai-security.test.ts`（40 题评测、22 条注入、空库/定制库 0 编造、脱敏） | **PASS** |
| MT-15 | `packages/server/tests/ops-migration-backup.test.ts` + 本次实机 `APP_MODE=production` 核查（0 演示/BYOK 关） | **PASS** |

---

## 5. 待客户/现场环境确认项（Pending Customer / Site Environment）

以下事项超出本地仓库与自动化测试边界，必须在正式上线生产切换前于客户现场完成并留证：

1. **真实 ERP/WMS 生产及测试凭据与联调**（MT-08 / G5）：使用客户真实接口完成 1 入站只读 + 1 出站过账验收及双方签字。
2. **独立外部渗透测试与复测**（G8）：在客户准生产网络完成 1 轮第三方/独立渗透测试并关闭全部 S1/S2 发现。
3. **14 天连续稳定运行与 24h 长稳**（G7 / G10）：在目标主机规格与真实网络条件下完成连续运行观察。
4. **4 类关键用户 UAT 签认与交底培训**（G10）：管理员 / 计划员 / 班组长 / 只读角色独立操作率 100% 书面签认。
5. **异地/离线备份介质与告警渠道**（G9）：挂载独立备份存储并实测 P1/P2 告警通知触达值班人。

---

## 6. 非阻断工程改进建议

1. `package.json` 的 `"lint": "eslint packages/*/src"` 在 Windows `cmd.exe` 下不展开通配符（ESLint 10 退出码 2）；建议改为显式目录 `eslint packages/shared/src packages/server/src packages/web/src` 以兼容全平台。
2. `npm.cmd run format:check` 报告 47 个文件格式差异，可在后续独立纯格式化 PR 中统一运行 `prettier --write`（避免混入功能改动）。
3. （引自 #40）`packages/web/src/api/client.ts` 中 `executeProposal` 当前通过 JSON body 传递 `idempotencyKey`；服务端已按提案状态机保证幂等，后续可顺便同步到 `Idempotency-Key` HTTP 请求头。
